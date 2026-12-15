import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { connect, toolText, RPM_QE, PLAYWRIGHT_MCP, ROOT } from "../agents/mcp-client";

// MCP doctor: checks the usual reasons an MCP server "won't connect" and prints a fix for each failure.
// Run: npm run mcp:doctor   (--skip-browser skips the Playwright MCP browser launch)
const results: boolean[] = [];
const check = (name: string, ok: boolean, detail: string, fix = "") => {
  results.push(ok); console.log(`${ok ? "✔" : "✘"} ${name}: ${detail}${ok || !fix ? "" : `\n    fix: ${fix}`}`);
};

// A stdio server must write nothing to stdout except protocol messages: a stray console.log breaks clients.
const stdoutClean = () => new Promise<string>((resolve) => {
  const child = spawn(RPM_QE.command, RPM_QE.args, { cwd: ROOT, stdio: ["pipe", "pipe", "ignore"] });
  let out = ""; child.stdout.on("data", (d) => (out += d));
  setTimeout(() => { child.kill(); resolve(out); }, 2500);
});

async function main() {
  check("Node.js 20+", Number(process.versions.node.split(".")[0]) >= 20, process.version, "install Node.js 20 or newer");
  for (const dep of ["@modelcontextprotocol/sdk", "@playwright/test", "@playwright/mcp", "tsx"])
    check(`dependency ${dep}`, fs.existsSync(path.join(ROOT, "node_modules", dep)), "installed", "run npm ci");
  const stray = await stdoutClean();
  check("server stdout is clean", stray === "", stray ? `unexpected output ${JSON.stringify(stray.slice(0, 80))}` : "nothing before the handshake",
    "log to stderr only (console.error or createLogger), never console.log");
  try {
    const t0 = Date.now();
    const { client, close } = await connect(RPM_QE, 20_000);
    check("rpm-qe handshake", true, `${Date.now() - t0} ms`);
    const tools = (await client.listTools()).tools.map((t) => t.name);
    check("rpm-qe tools", tools.length >= 10, `${tools.length} tools: ${tools.join(", ")}`, "check registerTool calls in src/mcp/server.ts");
    const h = JSON.parse(toolText(await client.callTool({ name: "health_check", arguments: {} })));
    check("app under test", typeof h.app === "object" && h.app.status === "UP", typeof h.app === "object" ? `${h.app.url} UP` : String(h.app), "unset QE_BASE_URL or start the app (npm run app)");
    await close();
  } catch (e: any) { check("rpm-qe handshake", false, e.message.split("\n")[0], "run npx tsx src/mcp/server.ts by hand and read stderr; use absolute paths in client configs"); }
  if (!process.argv.includes("--skip-browser")) {
    try {
      const { client, close } = await connect(PLAYWRIGHT_MCP, 60_000);
      const r: any = await client.callTool({ name: "browser_navigate", arguments: { url: "about:blank" } });
      const text = toolText(r);
      check("Playwright MCP browser", !r.isError, r.isError ? text.split("\n")[1] ?? text : "browser launched",
        /sandbox/i.test(text) ? "running as root (container/CI): set PW_NO_SANDBOX=1" : "npx playwright install chromium, or set CHROME_PATH");
      await client.callTool({ name: "browser_close", arguments: {} }).catch(() => {});
      await close();
    } catch (e: any) { check("Playwright MCP handshake", false, e.message.split("\n")[0], "npm ci; see docs/mcp-troubleshooting.md"); }
  }
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(failed ? 1 : 0);
}
main();
