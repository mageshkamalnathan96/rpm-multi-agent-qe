import fs from "node:fs";
import { createLogger } from "./logger";

// One small interface over LLM providers, so features do not care which model runs them.
//   LLM_PROVIDER=mock       deterministic offline mode (default): runs everywhere, CI included, no API key
//   LLM_PROVIDER=anthropic  needs ANTHROPIC_API_KEY (model: LLM_MODEL, default claude-sonnet-5-5)
//   LLM_PROVIDER=openai     needs OPENAI_API_KEY    (model: LLM_MODEL, default gpt-4o-mini)
// Every prompt and response is written to logs/ai-audit.jsonl so AI output can be reviewed later.

const log = createLogger("llm");

export interface ToolSpec { name: string; description: string; inputSchema: Record<string, unknown> }
export interface ToolCall { id: string; name: string; input: Record<string, unknown> }
export type Message =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export interface ChatRequest { task: string; system: string; messages: Message[]; tools?: ToolSpec[]; maxTokens?: number; temperature?: number }
export interface ChatResponse { text: string; toolCalls: ToolCall[]; provider: string; model: string }

// In mock mode each feature supplies its own deterministic answer.
export type MockResponder = (req: ChatRequest) => { text?: string; toolCalls?: ToolCall[] };

export function providerName(): string { return (process.env.LLM_PROVIDER || "mock").toLowerCase(); }

function audit(req: ChatRequest, res: ChatResponse, ms: number) {
  try {
    fs.mkdirSync("logs", { recursive: true });
    fs.appendFileSync("logs/ai-audit.jsonl", JSON.stringify({ ts: new Date().toISOString(), task: req.task, provider: res.provider, model: res.model, ms,
      prompt: req.messages.at(-1), response: { text: res.text.slice(0, 4000), toolCalls: res.toolCalls } }) + "\n");
  } catch { /* ignore */ }
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, attempts = 3): Promise<any> {
  let last: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
      if (res.status === 429 || res.status >= 500) throw new Error(`LLM API ${res.status}: ${await res.text()}`);
      if (!res.ok) throw Object.assign(new Error(`LLM API ${res.status}: ${await res.text()}`), { fatal: true });
      return await res.json();
    } catch (e: any) {
      last = e;
      if (e?.fatal || i === attempts) break;
      const wait = 500 * 2 ** i;
      log.warn("LLM call failed, retrying", { attempt: i, wait, error: String(e?.message || e) });
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw last;
}

async function anthropic(req: ChatRequest): Promise<ChatResponse> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY is not set (or use LLM_PROVIDER=mock).");
  const model = process.env.LLM_MODEL || "claude-sonnet-5-5";
  const messages: any[] = [];
  for (const m of req.messages) {
    if (m.role === "user") messages.push({ role: "user", content: m.content });
    else if (m.role === "assistant") messages.push({ role: "assistant", content: [
      ...(m.content ? [{ type: "text", text: m.content }] : []),
      ...(m.toolCalls || []).map((t) => ({ type: "tool_use", id: t.id, name: t.name, input: t.input }))] });
    else {
      const block = { type: "tool_result", tool_use_id: m.toolCallId, content: m.content };
      const prev = messages.at(-1);
      if (prev?.role === "user" && Array.isArray(prev.content)) prev.content.push(block); else messages.push({ role: "user", content: [block] });
    }
  }
  const body = await postJson("https://api.anthropic.com/v1/messages", { "x-api-key": key, "anthropic-version": "2023-06-01" }, {
    model, system: req.system, max_tokens: req.maxTokens ?? 2000, temperature: req.temperature ?? 0, messages,
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })) } : {}),
  });
  return {
    provider: "anthropic", model,
    text: body.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n"),
    toolCalls: body.content.filter((c: any) => c.type === "tool_use").map((c: any) => ({ id: c.id, name: c.name, input: c.input })),
  };
}

async function openai(req: ChatRequest): Promise<ChatResponse> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY is not set (or use LLM_PROVIDER=mock).");
  const model = process.env.LLM_MODEL || "gpt-4o-mini";
  const messages: any[] = [{ role: "system", content: req.system }];
  for (const m of req.messages) {
    if (m.role === "user") messages.push({ role: "user", content: m.content });
    else if (m.role === "assistant") messages.push({ role: "assistant", content: m.content || null,
      ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((t) => ({ id: t.id, type: "function", function: { name: t.name, arguments: JSON.stringify(t.input) } })) } : {}) });
    else messages.push({ role: "tool", tool_call_id: m.toolCallId, content: m.content });
  }
  const body = await postJson("https://api.openai.com/v1/chat/completions", { authorization: `Bearer ${key}` }, {
    model, messages, temperature: req.temperature ?? 0, max_tokens: req.maxTokens ?? 2000,
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })) } : {}),
  });
  const msg = body.choices[0].message;
  return {
    provider: "openai", model, text: msg.content || "",
    toolCalls: (msg.tool_calls || []).map((t: any) => ({ id: t.id, name: t.function.name, input: JSON.parse(t.function.arguments || "{}") })),
  };
}

export async function chat(req: ChatRequest, mock: MockResponder): Promise<ChatResponse> {
  const started = Date.now();
  const p = providerName();
  let res: ChatResponse;
  if (p === "anthropic") res = await anthropic(req);
  else if (p === "openai") res = await openai(req);
  else {
    const m = mock(req);
    res = { provider: "mock", model: "deterministic-rules", text: m.text || "", toolCalls: m.toolCalls || [] };
  }
  audit(req, res, Date.now() - started);
  log.debug("llm call", { task: req.task, provider: res.provider, ms: Date.now() - started, toolCalls: res.toolCalls.length });
  return res;
}

// Pull the first JSON value out of a model reply (models often wrap JSON in prose or code fences).
export function extractJson<T = unknown>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1] : text;
  const start = raw.search(/[\[{]/);
  if (start < 0) throw new Error("No JSON found in model response.");
  const open = raw[start], close = open === "[" ? "]" : "}";
  const end = raw.lastIndexOf(close);
  return JSON.parse(raw.slice(start, end + 1)) as T;
}

export function extractCode(text: string): string {
  const m = text.match(/```(?:ts|typescript)?\s*([\s\S]*?)```/);
  return (m ? m[1] : text).trim() + "\n";
}
