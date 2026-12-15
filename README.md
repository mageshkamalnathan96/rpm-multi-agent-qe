# Multi-Agent AI Quality Engineering: Playwright + MCP

A Playwright test framework for a **remote patient monitoring (RPM)** app, run by a **team of AI agents** that share one **MCP server**.
An orchestrator decides which agent works next; a person approves anything that leaves the system.

> **VitalWatch** is a fictional demo app included in this repo. All patients and readings are synthetic, the alert thresholds are made up for testing practice and are not clinical guidance, and it is not affiliated with any real product.

## Architecture

```mermaid
flowchart TB
    H([QA engineer<br/>approves defects and generated tests]) -.-> O
    O[Orchestrator<br/>LLM picks the next agent] --> D[Test designer] & DA[Test data] & E[Executor] & T[Triage] & R[Reporter]
    D & DA & E & T & R -->|MCP tool calls| S[[rpm-qe MCP server<br/>10 QA tools]]
    C([Claude Desktop / VS Code]) -->|same tools| S
    C -->|browser tools| PW[[Playwright MCP]]
    S --> F[Playwright framework<br/>API · UI with POM · generated tests]
    F --> APP[(VitalWatch RPM app)]
    PW --> APP
    S --> DEF[(Defect tracker)]
```

| Agent | Job | MCP tools it may use |
|---|---|---|
| **Test designer** | Turns a user story into a Playwright spec, one test per acceptance criterion | `save_test_spec` |
| **Test data** | Designs boundary and invalid vital-sign readings | `save_test_data` |
| **Executor** | Checks the environment, runs the suite | `health_check`, `run_tests` |
| **Triage** | Groups failures into root causes: product defect, test maintenance, environment or flaky | `triage_failures`, `validate_api` |
| **Reporter** | Drafts defect reports and asks to file them | `draft_defect`, `file_defect`, `get_defect`, `list_defects` |

Each agent's tool list is **enforced in code**, not just requested in the prompt. If the orchestrator's LLM picks an agent that isn't allowed at that point, it falls back to the standard plan.

## Guardrails and human oversight

| AI output | Automatic check | Human step |
|---|---|---|
| Generated test spec | No `.only`, no sleeps, no secrets, no external calls, every acceptance criterion covered, **type-checked** against the real helpers | `npm run approve`: only approved specs run in CI |
| Generated test data | Every expected result is re-computed by the app's own alert rules (the oracle); wrong or duplicate cases are rejected | — |
| Defect draft | Schema check, duplicate check; evidence (failing tests, traces) is attached by the server, not written by the model | A person types their name to file it; in CI nothing is filed |

In the sample run, the test-data agent proposed 13 cases. The oracle rejected 2 of them: one wrong threshold (it said a heart rate of 120 is HIGH, but the rules say it is normal) and one duplicate.

## Results

| Suite | Tests |
|---|---|
| API: readings, alert lifecycle, auth, data-driven boundaries | 41 |
| AI-generated test data (accepted by the oracle) | 11 |
| AI-generated specs (approved): stories RPM-201, RPM-214 | 9 |
| UI: Page Object Model, Chromium / Firefox / WebKit | 7 per browser |
| Unit + MCP integration (`node:test`) | 14 |

The demo bugs (`BUGS=spo2,resolve`) make 6 tests fail. The agents group those 6 failures into **2 root causes** and write **2 defect drafts**, one per real bug. With all five demo bugs on, triage finds **5 root causes**: 3 product defects, 1 test-maintenance issue (a renamed button) and 1 flaky dependency. Only the 3 product defects become defect drafts. See [docs/sample-agent-run.md](docs/sample-agent-run.md) and [docs/sample-defect-draft.md](docs/sample-defect-draft.md).

## Quick start

```bash
npm ci
npx playwright install            # browsers
npm test                          # Playwright: API + generated + UI (3 browsers)
npm run test:unit                 # rules, guardrails, triage, MCP server
npm run agents:demo               # agents run, triage and draft defects (demo bugs on)
npm run agents                    # full run: design → data → execute → triage → report
npm run mcp:doctor                # MCP connectivity diagnostics
```

`LLM_PROVIDER=mock` (the default) needs no API key and gives the same result every time, which is what CI uses. To run the agents on a real model, set `LLM_PROVIDER=anthropic` with `ANTHROPIC_API_KEY`, or `LLM_PROVIDER=openai` with `OPENAI_API_KEY` (see `.env.example`). Every prompt and response is written to `logs/ai-audit.jsonl`.

**Use the MCP servers from an IDE:**
- **VS Code (Copilot agent mode):** open the folder; `.vscode/mcp.json` registers `rpm-qe` and Microsoft's `playwright` MCP server.
- **Claude Code:** `.mcp.json` does the same.
- **Any client:** `npm run mcp:inspect` opens the MCP Inspector for this server.

**Demo bugs:** `spo2` (wrong oxygen threshold), `resolve` (nurses can close alerts), `dedupe` (duplicate alerts), `relabel` (a button is renamed, which is a test-maintenance failure), `flaky` (intermittent 503 errors).

## What this shows

- **Playwright:** UI, API, end-to-end and regression tests across browsers. Page Object Model, fixtures, data-driven tests from JSON, parallel runs with one isolated synthetic patient per test, network mocking, JSON Schema contract checks, cross-layer checks (send a reading through the API, check it in the UI, then check the back end).
- **Generative AI in QA:** test generation from user stories, test data generation, failure analysis and defect reporting, all with validation and human review.
- **MCP:** a custom stdio server (`src/mcp/server.ts`) with typed, validated tools. Microsoft's Playwright MCP is configured for agents. `mcp:doctor` covers troubleshooting.
- **AI agents:** a provider-neutral tool-calling loop (`src/shared/llm.ts`: Anthropic, OpenAI or mock), multi-agent orchestration, tool allow-lists, and approval gates.
- **CI/CD:** GitHub Actions (`.github/workflows/qe.yml`) and Azure DevOps (`azure-pipelines.yml`) with HTML, JUnit and JSON reports, traces on failure, and structured JSON logs.

## Project structure

```
app/                  VitalWatch demo app (Express API + accessible UI); rules.js holds the alert rules
tests/api, tests/ui   Playwright specs; tests/ui/pages = page objects; tests/support = fixtures, API client, schemas
tests/data            data-driven cases (+ AI-generated readings)
tests/generated       AI-generated specs: pending/ (not run) → approved/ (run in CI)
stories/              user stories the test designer works from
src/mcp               MCP server + doctor
src/agents            orchestrator, agent loop, the five specialists
src/qe                triage, defect store, guardrails
src/shared            LLM client, Playwright runner, report reader, logger
test/                 unit + MCP integration tests
docs/                 MCP troubleshooting, sample agent run, sample defect
```

## Author

**Magesh Kamalanathan** · [LinkedIn](https://www.linkedin.com/in/magesh-kamalanathan) · [GitHub](https://github.com/mageshkamalnathan96)
