import { connectClient } from "./client.ts";

const [action, id] = process.argv.slice(2);
if (!["draft", "list", "send"].includes(action) || (action === "send" && !id)) {
  console.error("Usage: npm run demo -- draft | list | send <draft-id>");
  process.exit(2);
}

const client = await connectClient();
try {
  const result = action === "draft" ? await client.callTool({
    name: "draft_message",
    arguments: { contactId: "casey", body: "Hi Casey, your synthetic appointment is confirmed for Tuesday at 2 PM." },
  }) : action === "send" ? await client.callTool({ name: "send_approved", arguments: { id } })
    : await client.callTool({ name: "list_pending" });
  console.log(JSON.stringify(result.structuredContent));
  if (result.isError) process.exitCode = 1;
} finally {
  await client.close();
}
