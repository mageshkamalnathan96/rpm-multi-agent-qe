import fs from "node:fs";
import path from "node:path";

// Structured JSON-lines logging. Always writes to stderr (stdout is reserved for the MCP stdio protocol).
const LOG_DIR = process.env.QE_LOG_DIR || "logs";
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;
const threshold = LEVELS[(process.env.LOG_LEVEL as Level) || "info"] ?? 20;

export function createLogger(component: string) {
  const file = path.join(LOG_DIR, "qe.log");
  const write = (level: Level, msg: string, data?: Record<string, unknown>) => {
    if (LEVELS[level] < threshold) return;
    const line = JSON.stringify({ ts: new Date().toISOString(), level, component, msg, ...data });
    process.stderr.write(line + "\n");
    try { fs.mkdirSync(LOG_DIR, { recursive: true }); fs.appendFileSync(file, line + "\n"); } catch { /* logging must never break a run */ }
  };
  return {
    debug: (m: string, d?: Record<string, unknown>) => write("debug", m, d),
    info: (m: string, d?: Record<string, unknown>) => write("info", m, d),
    warn: (m: string, d?: Record<string, unknown>) => write("warn", m, d),
    error: (m: string, d?: Record<string, unknown>) => write("error", m, d),
  };
}
