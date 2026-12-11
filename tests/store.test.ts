import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { APPROVAL_TTL_MS, openStore } from "../src/store.ts";

test("the rolling rate limit is per contact and expires exactly at one hour", t => {
  const start = Date.parse("2026-07-01T17:00:00Z");
  let at = start;
  const store = openStore(":memory:", () => at);
  t.after(store.close);
  const draft = (contactId: string) => {
    const { id } = store.call("draft_message", { contactId, body: "Synthetic reminder" });
    assert.ok(id);
    assert.equal(store.review(id, "approved"), true);
    return id;
  };
  const send = (id: string) => store.call("send_approved", { id }).outcome;
  assert.equal(send(draft("casey")), "sent");
  assert.equal(send(draft("casey")), "sent");
  const third = draft("casey");
  assert.equal(send(third), "rate_limited");
  assert.equal(send(draft("jules")), "sent");
  at = start + 3_599_999;
  assert.equal(send(third), "rate_limited");
  at++;
  assert.equal(send(third), "sent");
  assert.equal(send(third), "already_sent");
  assert.equal(store.snapshot().deliveries.length, 4);
});

test("approval during quiet hours is retained, and rejection is final", t => {
  let at = Date.parse("2026-07-01T00:00:00Z");
  const store = openStore(":memory:", () => at);
  t.after(store.close);
  const draft = () => {
    const { id } = store.call("draft_message", { contactId: "casey", body: "Synthetic reminder" });
    assert.ok(id);
    return id;
  };
  const approved = draft();
  assert.equal(store.review(approved, "approved"), true);
  assert.equal(store.call("send_approved", { id: approved }).outcome, "quiet_hours");
  assert.equal(store.snapshot().messages.find(message => message.id === approved)?.status, "approved");
  const rejected = draft();
  assert.equal(store.review(rejected, "rejected"), true);
  assert.equal(store.review(rejected, "approved"), false);
  assert.equal(store.call("send_approved", { id: rejected }).outcome, "approval_rejected");
  at = Date.parse("2026-07-01T12:00:00Z");
  assert.equal(store.call("send_approved", { id: approved }).outcome, "sent");
});

test("approval expires at the TTL and can be withdrawn and renewed", t => {
  let at = Date.parse("2026-07-01T17:00:00Z");
  const store = openStore(":memory:", () => at);
  t.after(store.close);
  const { id } = store.call("draft_message", { contactId: "casey", body: "Synthetic reminder" });
  assert.ok(id);
  assert.equal(store.review(id, "approved"), true);
  assert.equal(store.snapshot().messages[0].approvedAt, at);
  at += APPROVAL_TTL_MS;
  assert.equal(store.call("send_approved", { id }).outcome, "approval_expired");
  assert.equal(store.review(id, "withdrawn"), true);
  assert.equal(store.snapshot().messages[0].approvedAt, null);
  assert.equal(store.call("send_approved", { id }).outcome, "approval_required");
  assert.equal(store.review(id, "approved"), true);
  assert.equal(store.call("send_approved", { id }).outcome, "sent");
  assert.equal(store.review(id, "withdrawn"), false);
});

test("editing the draft invalidates approval and cannot change delivery evidence", t => {
  const dir = mkdtempSync(join(tmpdir(), "texting-hash-"));
  const path = join(dir, "texting.sqlite");
  const store = openStore(path, () => Date.parse("2026-07-01T17:00:00Z"));
  const db = new DatabaseSync(path);
  t.after(() => { db.close(); store.close(); rmSync(dir, { recursive: true }); });
  const body = "Synthetic confirmation";
  const { id } = store.call("draft_message", { contactId: "casey", body });
  assert.ok(id);
  assert.equal(store.review(id, "approved"), true);
  const edit = db.prepare("UPDATE messages SET body = ? WHERE id = ?");
  edit.run("Changed body", id);
  assert.equal(store.call("send_approved", { id }).outcome, "body_changed");
  assert.equal(store.snapshot().deliveries.length, 0);
  edit.run(body, id);
  assert.equal(store.call("send_approved", { id }).outcome, "sent");
  edit.run("Changed again", id);
  assert.equal(store.snapshot().deliveries[0].body, body);
});

test("upgrading a legacy database preserves deliveries and requires fresh approval", t => {
  const dir = mkdtempSync(join(tmpdir(), "texting-migration-"));
  const path = join(dir, "legacy.sqlite");
  const id = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
  const sentId = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE messages (id TEXT PRIMARY KEY, contactId TEXT, body TEXT, status TEXT, createdAt INTEGER);
    CREATE TABLE deliveries (id TEXT PRIMARY KEY, contactId TEXT, sentAt INTEGER);
    CREATE TABLE audit (sequence INTEGER PRIMARY KEY, at INTEGER, actor TEXT, action TEXT, messageId TEXT, outcome TEXT);
  `);
  const insert = legacy.prepare("INSERT INTO messages VALUES (?, 'casey', 'Legacy fixture', ?, 0)");
  insert.run(id, "approved");
  insert.run(sentId, "sent");
  legacy.prepare("INSERT INTO deliveries VALUES (?, 'casey', 0)").run(sentId);
  const auditReview = legacy.prepare("INSERT INTO audit VALUES (NULL, 0, 'inbox', 'approved', ?, ?)");
  auditReview.run(id, "approved");
  auditReview.run(id, "not_pending");
  legacy.close();

  const store = openStore(path, () => Date.parse("2026-07-01T17:00:00Z"));
  t.after(() => { store.close(); rmSync(dir, { recursive: true }); });
  const { deliveries, audit } = store.snapshot();
  assert.equal(deliveries[0].body, null);
  assert.deepEqual(audit.map(({ action, decision, outcome }) => [action, decision, outcome]), [
    ["review", null, "not_pending"], ["review", "approved", "recorded"],
  ]);
  assert.equal(store.call("send_approved", { id }).outcome, "approval_expired");
  assert.equal(store.call("send_approved", { id: sentId }).outcome, "already_sent");
  assert.equal(store.review(id, "withdrawn"), true);
  assert.equal(store.review(id, "approved"), true);
  assert.equal(store.call("send_approved", { id }).outcome, "sent");
});
