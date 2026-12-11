import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { openStore, toolDefinitions } from "./store.ts";

const store = openStore();
const server = new Server({ name: "approval-texting-mcp", version: "1.0.0" }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: toolDefinitions }));
server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
  const result = store.call(params.name, params.arguments ?? {});
  return {
    content: [{ type: "text", text: JSON.stringify(result) }],
    structuredContent: result,
    isError: !result.ok,
  };
});

await server.connect(new StdioServerTransport());
