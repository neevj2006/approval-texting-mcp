import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Message, ReviewDecision } from "./store.ts";
import "./ui.css";

type Inbox = {
  messages: Message[];
  contacts: { id: string; label: string; zone: string }[];
  deliveries: { id: string; contactId: string; sentAt: number; body: string | null }[];
  audit: { sequence: number; at: number; actor: string; action: string; messageId: string | null; outcome: string; decision: ReviewDecision | null }[];
};

const fragment = location.hash.slice(1);
if (fragment) {
  sessionStorage.setItem("inbox-token", fragment);
  history.replaceState(null, "", location.pathname);
}

async function request(path: string, body?: object) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${sessionStorage.getItem("inbox-token") ?? ""}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 401) throw new Error("Open the inbox URL printed by npm start.");
  if (response.status === 409) throw new Error("This draft is no longer eligible for that action. Refresh to see its status.");
  if (!response.ok) throw new Error(`Request failed (${response.status}).`);
  return response;
}

function App() {
  const [inbox, setInbox] = useState<Inbox>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setInbox(await (await request("/api/inbox")).json());
    setError("");
  }

  function report(error: unknown) {
    setError(error instanceof Error ? error.message : String(error));
  }

  useEffect(() => { void refresh().catch(report); }, []);

  async function review(id: string, decision: ReviewDecision) {
    setBusy(true);
    try {
      await request(`/api/messages/${id}/review`, { decision });
      await refresh();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  function contact(contactId: string) {
    return inbox?.contacts.find(item => item.id === contactId);
  }

  function deliveryTime(sentAt: number, contactId: string) {
    return new Date(sentAt).toLocaleString(undefined, {
      timeZone: contact(contactId)?.zone ?? "UTC",
      year: "numeric", month: "short", day: "numeric",
      hour: "numeric", minute: "2-digit", timeZoneName: "short",
    });
  }

  return <main>
    <header>
      <div><h1>Text approval inbox</h1><p>Local SMS simulator</p></div>
      <button onClick={() => void refresh().catch(report)} disabled={busy}>Refresh</button>
    </header>
    {error && <p role="alert">{error}</p>}
    {inbox && <>
      <section aria-labelledby="drafts">
        <h2 id="drafts">Drafts</h2>
        <p>Approval allows the agent to send this exact text within 24 hours. Review the recipient and message first.</p>
        {!inbox.messages.length && <p>No drafts yet.</p>}
        {inbox.messages.map(message => <article key={message.id}>
          <div className="row"><strong>{contact(message.contactId)?.label ?? message.contactId}</strong><span className="status">{message.status}</span></div>
          <p className="body">{message.body}</p>
          {message.status === "pending" && <div className="actions">
            <button className="primary" disabled={busy} onClick={() => void review(message.id, "approved")}>Approve</button>
            <button disabled={busy} onClick={() => void review(message.id, "rejected")}>Reject</button>
          </div>}
          {message.status === "approved" && <div className="actions">
            <button disabled={busy} onClick={() => void review(message.id, "withdrawn")}>Withdraw approval</button>
          </div>}
        </article>)}
      </section>
      <section aria-labelledby="deliveries">
        <h2 id="deliveries">Simulated deliveries</h2>
        {!inbox.deliveries.length && <p>No deliveries yet.</p>}
        {inbox.deliveries.length > 0 && <ul>{inbox.deliveries.map(item =>
          <li key={item.id}>
            {contact(item.contactId)?.label ?? item.contactId} · {deliveryTime(item.sentAt, item.contactId)}
            {item.body !== null && <p className="body">{item.body}</p>}
            <code>{item.id}</code>
          </li>
        )}</ul>}
      </section>
      <section aria-labelledby="audit">
        <h2 id="audit">Audit log</h2>
        {!inbox.audit.length && <p>No activity yet.</p>}
        {inbox.audit.length > 0 && <div className="table"><table>
          <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Decision</th><th>Outcome</th><th>Draft ID</th></tr></thead>
          <tbody>{inbox.audit.map(event => <tr key={event.sequence}>
            <td>{new Date(event.at).toLocaleTimeString()}</td><td>{event.actor}</td>
            <td>{event.action}</td><td>{event.decision ?? "—"}</td><td>{event.outcome}</td><td><code>{event.messageId ?? "—"}</code></td>
          </tr>)}</tbody>
        </table></div>}
      </section>
    </>}
  </main>;
}

createRoot(document.getElementById("root")!).render(<App />);
