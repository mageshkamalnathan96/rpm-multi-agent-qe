# MCP troubleshooting

Run `npm run mcp:doctor` first. It checks each item below and prints a fix for anything that fails.

| Symptom | Likely cause | Fix |
|---|---|---|
| Client shows the server as "failed" or hangs on start | The server printed to **stdout** (for example a stray `console.log`). For stdio servers, stdout is the protocol channel. | Log to stderr only. This project's `createLogger` does that. The doctor's "server stdout is clean" check catches this. |
| `spawn npx ENOENT` or "command not found" in the client | The client starts servers without your shell's PATH | Use the full path to `node`/`npx` in the client config, or start Claude/VS Code from a terminal |
| Server starts, but tools fail with "file not found" | The client started the server from another folder | The server switches to the project root itself (`process.chdir` in `server.ts`). In client configs, use absolute paths or `${workspaceFolder}`. |
| `health_check` says the app is UNREACHABLE | `QE_BASE_URL` points to an app that is not running | Unset it (the server then starts the app in-process), or start the app with `npm run app` |
| Playwright MCP: "Chromium sandboxing failed" | Running as root in Docker or a CI agent | Set `PW_NO_SANDBOX=1` (this adds `--no-sandbox`), or run as a non-root user |
| Playwright MCP: "Executable doesn't exist" | Browsers not installed | `npx playwright install chromium`, or set `CHROME_PATH` to an installed Chrome |
| Handshake timeout | The server crashed during start-up (bad import, syntax error) | Run `npx tsx src/mcp/server.ts` directly and read the error on stderr |
| A tool returns "Invalid arguments" | The model sent input that the tool's schema rejects (for example a shell command in `grep`) | This is expected: the schemas block unsafe input. The agent gets the error and can retry with valid input. |

Use `npm run mcp:inspect` to call each tool by hand in the MCP Inspector.
