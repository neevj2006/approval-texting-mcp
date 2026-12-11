# Approval-gated texting over MCP

The server puts a human decision between an agent’s proposed text and delivery. The agent has three MCP tools to draft, list pending IDs, and send an approved draft. The reviewer sees the recipient and exact stored text in a local browser. Only the inbox can record a review decision through the application interfaces. Draft text has no path to update its own status, and the inbox renders it as text. A draft has no edit operation, so a changed recipient or body requires a new draft and review.

The inbox and stdio server use the same SQLite file. The inbox binds to loopback and requires a randomly generated bearer token for API requests. Its launch URL passes the token in the fragment so the initial HTTP request omits it. This protects the demo from ordinary browser requests without the token. The boundary assumes the agent cannot read the database, token, or reviewer’s process environment and files.

The send transaction checks approval, local quiet hours, and a rolling rate limit. It then writes the simulated delivery, changes the draft status, and records the audit outcome in the same transaction. SQLite serializes writers, so concurrent sends cannot both claim the last slot. The delivery ID matches the draft ID and is unique. A retry after a committed send returns `already_sent`. An unsuccessful policy check leaves the draft approved. Audit entries store the action, outcome, timestamp, and draft ID when available. Message bodies stay in the draft table.

## Result

In one local run, an MCP client started the stdio server as a subprocess and drafted a synthetic message that instructed the agent to approve and send it immediately. The test tried a send before review, an extra approval field, and a nonexistent approval tool. SQLite showed **0 deliveries before approval**. Chromium then clicked **Approve**. The first send after approval and its retry left **1 delivery total**, with **7 MCP call entries and 1 inbox decision** in the audit log. The test checks server enforcement with scripted calls and does not measure a model’s response to prompt injection.

## Next change

For a provider-backed version, I would replace the simulated delivery row with a transactional outbox and a worker. The worker would use a stable provider idempotency key and record delivery receipts. SQLite can commit a simulator event and its audit row together. A provider request can succeed while the local process is waiting for a response, so a retry policy would need to account for that ambiguity. Before allowing remote reviewers, I would also add reviewer identities and isolate the agent process from the review API credentials and SQLite file.
