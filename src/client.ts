import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export async function connectClient(env = process.env, nodeArgs: string[] = []) {
  const client = new Client({ name: "local-texting-client", version: "1.0.0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [...nodeArgs, resolve(import.meta.dirname, "mcp.ts")],
    env: Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
  }));
  return client;
}
