# Approval-gated texting MCP

This TypeScript MCP server lets an agent draft a text and request simulated delivery. A person reviews the exact recipient and text in a React inbox. SQLite stores drafts, review decisions, simulated deliveries, and an audit log. The project uses two synthetic contacts and runs independently of Markit AI.

An agent may draft a message from content it did not author. If that content asks the agent to send immediately, the server still requires a recorded human approval for that draft ID. Approving a draft permits a later send request. The button itself creates no delivery.

## Quick start

Use Node.js 24 or later. From the repository root:

```sh
npm ci
npm run build
npm start
```

Open the URL printed by `npm start`. Keep the full URL private. Its fragment grants access to the local inbox until the server restarts.

### Try a draft

With the inbox running, open a second terminal in the repository root:

```sh
npm run demo -- draft
npm run demo -- list
npm run demo -- send <draft-id>
```

Use the ID printed by the draft command in place of `<draft-id>`. The first send request should return `approval_required`. Click **Refresh**, review Casey’s draft, and click **Approve**. Repeat the send command. During Casey’s sending hours and below the rate limit it returns `sent`. Refresh again to see the delivery and audit entries. A further send returns `already_sent`.

To use an MCP host, configure its stdio command as `node` with the absolute path to `src/mcp.ts` as the sole argument. Use the same working directory as the inbox, or set `TEXTING_DB` to the same absolute path for both processes. The default is `data/texting.sqlite` relative to each process’s working directory.

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `draft_message` | `contactId`, `body` | Creates a pending draft for `casey` or `jules`. The body may contain 1–480 characters after trimming. |
| `list_pending` | None | Returns pending draft and contact IDs. |
| `send_approved` | `id` | Delivers once after approval if the contact’s policy permits it. |

Casey uses America/New_York and Jules uses America/Los_Angeles. Quiet hours run from 8 p.m. to 8 a.m. in each contact’s time zone. The rate limit is two deliveries per contact in a rolling hour. A blocked send keeps its approval for a future retry.

## Example output

The browser and MCP test printed this result:

```json
{"deliveriesBeforeApproval":0,"deliveriesAfterApprovalAndRetry":1,"mcpCallsLogged":7,"inboxDecisionsLogged":1}
```

## Tests

```sh
npm run check
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser test uses a temporary database and a fixed send-policy clock. On Linux, use `npx playwright install --with-deps chromium` if browser system libraries are missing. GitHub Actions runs the checks, unit tests, build, and browser test.

## Known limits

- The simulator writes to SQLite. It sends no SMS and has no provider integration or background scheduler.
- The inbox uses a bearer token on loopback for one local operator. Run the MCP agent without access to the inbox token, local shell, or database files if you need the approval boundary to hold.
- The audit log records tool requests that reach MCP’s `tools/call` handler, including invalid arguments and unknown tools, plus review decisions. It excludes protocol messages rejected before dispatch. SQLite failure can prevent an audit write. Anyone with database write access can change the log.
- The inbox shows up to 100 drafts with pending drafts first, 100 deliveries, and 100 audit events. SQLite retains older rows. There is no pagination or retention policy.

See [the design writeup](docs/WRITEUP.md) for the test scenario and design choices. Released under the [MIT license](LICENSE).
