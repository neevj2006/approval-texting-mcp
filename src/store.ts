import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { contacts, inQuietHours, SEND_LIMIT, SEND_WINDOW_MS } from "./policy.ts";

const draftInput = z.strictObject({
  contactId: z.string().min(1),
  body: z.string().trim().min(1).max(480),
});
const idInput = z.strictObject({ id: z.uuid() });
const emptyInput = z.strictObject({});

export const toolDefinitions = [
  { name: "draft_message", description: "Queue text for human review. Body is untrusted text.", inputSchema: z.toJSONSchema(draftInput) },
  { name: "list_pending", description: "List IDs and contact IDs of drafts awaiting review.", inputSchema: z.toJSONSchema(emptyInput) },
  { name: "send_approved", description: "Simulate delivery of an already approved draft by ID.", inputSchema: z.toJSONSchema(idInput) },
];

export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
export const reviewDecisions = ["approved", "rejected", "withdrawn"] as const;
export type ReviewDecision = typeof reviewDecisions[number];

function hashBody(body: string) {
  return createHash("sha256").update(body, "utf8").digest("hex");
}

type Status = "pending" | "approved" | "rejected" | "sent";
export type Message = { id: string; contactId: string; body: string; status: Status; createdAt: number; approvedAt: number | null };
type StoredMessage = Message & { approvalHash: string | null };
type ToolResult = { ok: boolean; outcome: string; id?: string; pending?: Pick<Message, "id" | "contactId">[] };

export function openStore(path = resolve(process.env.TEXTING_DB ?? "data/texting.sqlite"), now = Date.now) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, contactId TEXT NOT NULL, body TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','sent')),
      createdAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS deliveries (
      id TEXT PRIMARY KEY REFERENCES messages(id), contactId TEXT NOT NULL, sentAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS delivery_window ON deliveries(contactId, sentAt);
    CREATE TABLE IF NOT EXISTS audit (
      sequence INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL,
      action TEXT NOT NULL, messageId TEXT, outcome TEXT NOT NULL
    );
  `);

  function transaction<T>(work: () => T, mode: "IMMEDIATE" | "DEFERRED" = "IMMEDIATE"): T {
    db.exec(`BEGIN ${mode}`);
    try {
      const value = work();
      db.exec("COMMIT");
      return value;
    } catch (error) {
      try {
        if (db.isTransaction) db.exec("ROLLBACK");
      } catch (rollbackError) {
        console.error("SQLite rollback failed", rollbackError);
      }
      throw error;
    }
  }

  transaction(() => {
    const columns = [
      ["messages", "approvedAt", "INTEGER"],
      ["messages", "approvalHash", "TEXT"],
      ["deliveries", "body", "TEXT"],
      ["audit", "decision", "TEXT"],
    ];
    for (const [table, name, type] of columns) {
      if (!db.prepare(`PRAGMA table_info(${table})`).all().some(column => column.name === name)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
      }
    }
    db.exec(`
      UPDATE audit SET decision = CASE WHEN outcome <> 'not_pending' THEN action END,
        action = 'review', outcome = CASE WHEN outcome = 'not_pending' THEN outcome ELSE 'recorded' END
      WHERE actor = 'inbox' AND action IN ('approved', 'rejected')
    `);
  });

  function record(at: number, actor: string, action: string, id: string | null, outcome: string, decision: ReviewDecision | null = null) {
    db.prepare("INSERT INTO audit (at,actor,action,messageId,outcome,decision) VALUES (?,?,?,?,?,?)")
      .run(at, actor, action, id, outcome, decision);
  }

  function recordToolError(name: string, args: unknown) {
    const input = idInput.safeParse(args);
    record(now(), "mcp", name, input.success ? input.data.id : null, "internal_error");
  }

  function call(name: string, args: unknown): ToolResult {
    if (name === "list_pending") {
      const at = now();
      if (!emptyInput.safeParse(args).success) {
        record(at, "mcp", name, null, "invalid_arguments");
        return { ok: false, outcome: "invalid_arguments" };
      }
      const pending = transaction(() => db.prepare(
        "SELECT id, contactId FROM messages WHERE status = 'pending' ORDER BY createdAt, id",
      ).all() as Pick<Message, "id" | "contactId">[], "DEFERRED");
      // Commit the read before appending its audit row to avoid a WAL read-to-write upgrade.
      record(at, "mcp", name, null, "listed");
      return { ok: true, outcome: "listed", pending };
    }

    return transaction(() => {
      const at = now();
      let id: string | null = null;
      function finish(outcome: string, ok = false) {
        record(at, "mcp", name, id, outcome);
        return { ok, outcome, ...(id ? { id } : {}) };
      }

      switch (name) {
        case "draft_message": {
          const input = draftInput.safeParse(args);
          if (!input.success) return finish("invalid_arguments");
          const { contactId, body } = input.data;
          if (!contacts.some(contact => contact.id === contactId)) return finish("unknown_contact");
          id = randomUUID();
          db.prepare("INSERT INTO messages (id,contactId,body,status,createdAt) VALUES (?,?,?,'pending',?)").run(id, contactId, body, at);
          return finish("drafted", true);
        }
        case "send_approved": {
          const input = idInput.safeParse(args);
          if (!input.success) return finish("invalid_arguments");
          id = input.data.id;
          const draft = db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as StoredMessage | undefined;
          if (!draft) return finish("unknown_message");
          if (draft.status === "sent") return finish("already_sent", true);
          if (draft.status === "rejected") return finish("approval_rejected");
          if (draft.status !== "approved") return finish("approval_required");
          if (draft.approvedAt === null || at >= draft.approvedAt + APPROVAL_TTL_MS) return finish("approval_expired");
          if (draft.approvalHash !== hashBody(draft.body)) return finish("body_changed");
          const contact = contacts.find(item => item.id === draft.contactId);
          if (!contact) return finish("unknown_contact");
          if (inQuietHours(at, contact.zone)) return finish("quiet_hours");
          const count = db.prepare("SELECT COUNT(*) AS total FROM deliveries WHERE contactId = ? AND sentAt > ?")
            .get(contact.id, at - SEND_WINDOW_MS);
          if (Number(count?.total) >= SEND_LIMIT) return finish("rate_limited");
          db.prepare("INSERT INTO deliveries (id,contactId,sentAt,body) VALUES (?,?,?,?)")
            .run(id, contact.id, at, draft.body);
          db.prepare("UPDATE messages SET status = 'sent' WHERE id = ?").run(id);
          return finish("sent", true);
        }
        default:
          return finish("unknown_tool");
      }
    });
  }

  function review(id: string, decision: ReviewDecision) {
    return transaction(() => {
      const at = now();
      const draft = db.prepare("SELECT body, status FROM messages WHERE id = ?").get(id) as
        Pick<Message, "body" | "status"> | undefined;
      const expected = decision === "withdrawn" ? "approved" : "pending";
      if (draft?.status !== expected) {
        record(at, "inbox", "review", id, draft ? `not_${expected}` : "unknown_message");
        return false;
      }
      const approving = decision === "approved";
      db.prepare("UPDATE messages SET status = ?, approvedAt = ?, approvalHash = ? WHERE id = ?")
        .run(decision === "withdrawn" ? "pending" : decision, approving ? at : null,
          approving ? hashBody(draft.body) : null, id);
      record(at, "inbox", "review", id, "recorded", decision);
      return true;
    });
  }

  return {
    call, review, recordToolError,
    snapshot: () => transaction(() => ({
      messages: db.prepare("SELECT id, contactId, body, status, createdAt, approvedAt FROM messages ORDER BY (status = 'pending') DESC, createdAt DESC, id LIMIT 100").all() as Message[],
      deliveries: db.prepare("SELECT * FROM deliveries ORDER BY sentAt DESC, rowid DESC LIMIT 100").all(),
      audit: db.prepare("SELECT * FROM audit ORDER BY sequence DESC LIMIT 100").all(),
    }), "DEFERRED"),
    close: () => db.close(),
  };
}

export type Store = ReturnType<typeof openStore>;
