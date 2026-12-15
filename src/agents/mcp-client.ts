import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ToolSpec } from "../shared/llm";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export interface ServerSpec { name: string; command: string; args: string[] }

// Started exactly as .vscode/mcp.json / Claude Desktop start it, so agents and IDEs share one server definition.
export const RPM_QE: ServerSpec = { name: "rpm-qe", command: process.execPath, args: [path.join(ROOT, "node_modules/tsx/dist/cli.mjs"), path.join(ROOT, "src/mcp/server.ts")] };

// Microsoft's Playwright MCP server: browser tools for agents. Chrome cannot sandbox as root (containers, some CI).
export const PLAYWRIGHT_MCP: ServerSpec = {
  name: "playwright", command: process.execPath,
  args: [path.join(ROOT, "node_modules/@playwright/mcp/cli.js"), "--headless", "--isolated",
    ...(process.getuid?.() === 0 || process.env.PW_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
    ...(process.env.CHROME_PATH ? ["--executable-path", process.env.CHROME_PATH] : [])],
};

export async function connect(spec: ServerSpec, timeoutMs = 30_000) {
  const client = new Client({ name: "rpm-orchestrator", version: "1.0.0" });
  const transport = new StdioClientTransport({ command: spec.command, args: spec.args, cwd: ROOT, stderr: "pipe",
    env: { ...(process.env as Record<string, string>), LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" } });
  let stderr = "";
  transport.stderr?.on("data", (d) => { stderr = (stderr + d).slice(-4000); });
  const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`no MCP handshake within ${timeoutMs} ms`)), timeoutMs));
  try { await Promise.race([client.connect(transport), timeout]); }
  catch (e: any) { await transport.close().catch(() => {}); throw new Error(`Cannot connect to MCP server "${spec.name}": ${e.message}\n${stderr.slice(-800)}`); }
  return { client, close: () => transport.close() };
}

export async function toolSpecs(client: Client): Promise<ToolSpec[]> {
  return (await client.listTools()).tools.map((t) => ({ name: t.name, description: t.description ?? t.name, inputSchema: t.inputSchema as Record<string, unknown> }));
}
export const toolText = (r: any): string => (r?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
