import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { chat, type ChatRequest, type Message, type ToolCall, type ToolSpec } from "../shared/llm";
import { createLogger } from "../shared/logger";
import { toolText } from "./mcp-client";

// A specialist agent = a role prompt + an allow-list of MCP tools + a tool-calling loop.
// The allow-list is enforced here, not just requested in the prompt: an agent cannot call a tool outside its job.

const log = createLogger("agent");

export type MockPlanner = (req: ChatRequest, done: ToolResult[]) => { text?: string; toolCalls?: ToolCall[] };
export interface ToolResult { name: string; input: Record<string, unknown>; output: string; isError: boolean }
export interface AgentSpec { name: string; role: string; tools: string[]; maxSteps?: number; mock: MockPlanner }
export interface AgentRun { agent: string; output: string; results: ToolResult[]; steps: number }

// Tools that change the outside world need a person's approval at call time.
export type ApprovalGate = (agent: string, call: ToolCall, client: Client) => Promise<{ approved: boolean; input?: Record<string, unknown>; reason: string }>;
const NEEDS_APPROVAL = new Set(["file_defect"]);

export async function runAgent(spec: AgentSpec, task: string, client: Client, allTools: ToolSpec[], gate: ApprovalGate): Promise<AgentRun> {
  const tools = allTools.filter((t) => spec.tools.includes(t.name));
  const messages: Message[] = [{ role: "user", content: task }];
  const results: ToolResult[] = [];
  const max = spec.maxSteps ?? 8;

  for (let step = 1; step <= max; step++) {
    const res = await chat({ task: `agent:${spec.name}`, system: spec.role, messages, tools, maxTokens: 3000 }, (req) => spec.mock(req, results));
    messages.push({ role: "assistant", content: res.text, toolCalls: res.toolCalls });
    if (res.toolCalls.length === 0) return { agent: spec.name, output: res.text, results, steps: step };

    for (const call of res.toolCalls) {
      let output: string, isError = false, input = call.input;
      if (!spec.tools.includes(call.name)) {
        output = `Tool ${call.name} is not allowed for the ${spec.name} agent.`; isError = true;
        log.warn("blocked tool call outside allow-list", { agent: spec.name, tool: call.name });
      } else if (NEEDS_APPROVAL.has(call.name)) {
        const decision = await gate(spec.name, call, client);
        if (decision.approved) { input = decision.input ?? input; const r: any = await client.callTool({ name: call.name, arguments: input }); output = toolText(r); isError = !!r.isError; }
        else { output = `NOT DONE: ${decision.reason}`; }
      } else {
        const r: any = await client.callTool({ name: call.name, arguments: input });
        output = toolText(r); isError = !!r.isError;
      }
      results.push({ name: call.name, input, output, isError });
      messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: output });
      log.info("tool call", { agent: spec.name, tool: call.name, isError });
    }
  }
  return { agent: spec.name, output: `Stopped after ${max} steps without finishing.`, results, steps: max };
}
