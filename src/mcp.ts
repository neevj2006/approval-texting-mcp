import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { openStore, toolDefinitions } from "./store.ts";

const store = openStore();
const server = new Server({ name: "approval-texting-mcp", version: "1.0.0" }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: toolDefinitions }));
server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
  const args = params.arguments ?? {};
  let result;
  try {
    result = store.call(params.name, args);
  } catch (error) {
    console.error("MCP tool failed", error);
    try {
      store.recordToolError(params.name, args);
    } catch (auditError) {
      console.error("MCP error audit write failed", auditError);
    }
    result = { ok: false, outcome: "internal_error" };
  }
  return {
    content: [{ type: "text", text: JSON.stringify(result) }],
    structuredContent: result,
    isError: !result.ok,
  };
});

await server.connect(new StdioServerTransport());
