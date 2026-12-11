# Approval-gated texting MCP
A small TypeScript MCP server for one idea: an agent can draft a text, but a person has to approve that exact draft before anything is delivered. Delivery is simulated. A React inbox shows the recipient and the text, and SQLite holds the drafts, review decisions, simulated deliveries and the audit log. Two synthetic contacts. Nothing here touches Markit AI.

The agent can draft from content it didn't write. If that content tells it to send immediately, the server still requires a recorded human approval for that draft ID. Approving a draft allows a later send request. The button itself creates no delivery.

## Quick start
Node.js 24 or later. From the repository root:
```sh
npm ci
npm run build
npm start
```
Open the URL printed by `npm start` and keep it private. The fragment in it grants access to the local inbox until the server restarts.

### Try a draft
Leave the inbox running and open a second terminal in the repository root:
```sh
npm run demo -- draft
npm run demo -- list
npm run demo -- send <draft-id>
```
Use the ID the draft command printed in place of `<draft-id>`. The first send request should return `approval_required`. Click **Refresh**, look at Casey's draft, click **Approve**, then run the send again. Inside Casey's sending hours and under the rate limit it returns `sent`. Refresh once more to see the delivery and the audit entries. A further send returns `already_sent`.

To use an MCP host, set its stdio command to `node` with the absolute path to `src/mcp.ts` as the only argument. Run it from the same working directory as the inbox, or point both processes at the same absolute path in `TEXTING_DB`. The default is `data/texting.sqlite`, relative to each process's working directory.

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `draft_message` | `contactId`, `body` | Creates a pending draft for `casey` or `jules`. The body can be 1–480 characters after trimming. |
| `list_pending` | None | Returns pending draft and contact IDs. |
| `send_approved` | `id` | Delivers once after approval, if the contact's policy permits it. |

Casey is on America/New_York and Jules on America/Los_Angeles. Quiet hours run 8 p.m. to 8 a.m. in each contact's time zone, and each contact gets two deliveries in a rolling hour. A send that gets blocked keeps its approval for a later retry.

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

The browser test uses a temporary database and a fixed send-policy clock. On Linux, use `npx playwright install --with-deps chromium` if the browser system libraries are missing. GitHub Actions runs the checks, unit tests, build and browser test.

## Known limits
- The simulator only writes to SQLite. No SMS, no provider integration, no background scheduler.
- The inbox uses a bearer token on loopback and expects a single local operator. If the approval boundary has to hold, run the MCP agent without access to the inbox token, a local shell or the database files.
- The audit log records the tool requests that reach MCP's `tools/call` handler, including invalid arguments and unknown tools, plus review decisions. It leaves out protocol messages rejected before dispatch. A SQLite failure can stop an audit write, and anyone with write access to the database can change the log.
- The inbox shows up to 100 drafts with pending first, 100 deliveries and 100 audit events. Older rows stay in SQLite. There is no pagination and no retention policy.

See [the design writeup](docs/WRITEUP.md) for the test scenario and design choices. Released under the [MIT license](LICENSE).
