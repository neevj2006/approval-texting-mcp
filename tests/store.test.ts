import assert from "node:assert/strict";
import test from "node:test";
import { openStore } from "../src/store.ts";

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
  assert.equal(store.call("send_approved", { id: rejected }).outcome, "approval_required");
  at = Date.parse("2026-07-01T12:00:00Z");
  assert.equal(store.call("send_approved", { id: approved }).outcome, "sent");
});
