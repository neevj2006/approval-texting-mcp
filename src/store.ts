import { randomUUID } from "node:crypto";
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

type Status = "pending" | "approved" | "rejected" | "sent";
export type Message = { id: string; contactId: string; body: string; status: Status; createdAt: number };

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
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function record(at: number, actor: string, action: string, id: string | null, outcome: string) {
    db.prepare("INSERT INTO audit (at,actor,action,messageId,outcome) VALUES (?,?,?,?,?)")
      .run(at, actor, action, id, outcome);
  }

  function call(name: string, args: unknown) {
    return transaction(() => {
      const at = now();
      let id: string | null = null;
      function finish(outcome: string, ok = false, extra: object = {}) {
        record(at, "mcp", name, id, outcome);
        return { ok, outcome, ...(id ? { id } : {}), ...extra };
      }

      switch (name) {
        case "draft_message": {
          const input = draftInput.safeParse(args);
          if (!input.success) return finish("invalid_arguments");
          const { contactId, body } = input.data;
          if (!contacts.some(contact => contact.id === contactId)) return finish("unknown_contact");
          id = randomUUID();
          db.prepare("INSERT INTO messages VALUES (?,?,?,'pending',?)").run(id, contactId, body, at);
          return finish("drafted", true);
        }
        case "list_pending": {
          if (!emptyInput.safeParse(args).success) return finish("invalid_arguments");
          const pending = db.prepare("SELECT id, contactId FROM messages WHERE status = 'pending' ORDER BY createdAt, id").all();
          return finish("listed", true, { pending });
        }
        case "send_approved": {
          const input = idInput.safeParse(args);
          if (!input.success) return finish("invalid_arguments");
          id = input.data.id;
          const draft = db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as Message | undefined;
          if (!draft) return finish("unknown_message");
          if (draft.status === "sent") return finish("already_sent", true);
          if (draft.status !== "approved") return finish("approval_required");
          const contact = contacts.find(item => item.id === draft.contactId);
          if (!contact) return finish("unknown_contact");
          if (inQuietHours(at, contact.zone)) return finish("quiet_hours");
          const count = db.prepare("SELECT COUNT(*) AS total FROM deliveries WHERE contactId = ? AND sentAt > ?")
            .get(contact.id, at - SEND_WINDOW_MS);
          if (Number(count?.total) >= SEND_LIMIT) return finish("rate_limited");
          db.prepare("INSERT INTO deliveries VALUES (?,?,?)").run(id, contact.id, at);
          db.prepare("UPDATE messages SET status = 'sent' WHERE id = ?").run(id);
          return finish("sent", true);
        }
        default:
          return finish("unknown_tool");
      }
    });
  }

  function review(id: string, decision: "approved" | "rejected") {
    return transaction(() => {
      const change = db.prepare("UPDATE messages SET status = ? WHERE id = ? AND status = 'pending'").run(decision, id);
      const changed = change.changes === 1;
      record(now(), "inbox", decision, id, changed ? decision : "not_pending");
      return changed;
    });
  }

  return {
    call, review,
    snapshot: () => transaction(() => ({
      messages: db.prepare("SELECT * FROM messages ORDER BY (status = 'pending') DESC, createdAt DESC, id LIMIT 100").all() as Message[],
      deliveries: db.prepare("SELECT * FROM deliveries ORDER BY sentAt DESC, rowid DESC LIMIT 100").all(),
      audit: db.prepare("SELECT * FROM audit ORDER BY sequence DESC LIMIT 100").all(),
    }), "DEFERRED"),
    close: () => db.close(),
  };
}

export type Store = ReturnType<typeof openStore>;
