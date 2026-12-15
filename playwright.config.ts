import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PORT || 3310);
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
// Where browsers cannot be downloaded, point CHROME_PATH at an installed Chrome (runs Chromium only).
const localChrome = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : undefined;
const browsers = localChrome
  ? [{ name: "chromium", use: { ...devices["Desktop Chrome"], launchOptions: localChrome } }]
  : [{ name: "chromium", use: devices["Desktop Chrome"] }, { name: "firefox", use: devices["Desktop Firefox"] }, { name: "webkit", use: devices["Desktop Safari"] }];

export default defineConfig({
  testDir: "tests",
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1, // a test that only passes on retry is reported as flaky, not hidden
  workers: process.env.CI ? 4 : undefined,
  reporter: [["list"], ["html", { open: "never", outputFolder: "reports/html" }], ["junit", { outputFile: "reports/junit.xml" }],
    ["json", { outputFile: "reports/playwright-results.json" }]], // JSON feeds the triage agent
  use: { baseURL: BASE_URL, trace: "retain-on-failure", screenshot: "only-on-failure", video: localChrome ? "off" : "retain-on-failure" },
  globalSetup: "./tests/support/global-setup.ts",
  projects: [
    { name: "api", testMatch: /api\/.*\.spec\.ts/ },
    { name: "generated", testMatch: /generated\/approved\/.*\.spec\.ts/ },
    ...browsers.map((b) => ({ ...b, name: `ui-${b.name}`, testMatch: /ui\/.*\.spec\.ts/ })),
  ],
  webServer: process.env.BASE_URL ? undefined : {
    command: "node app/server.js", url: `${BASE_URL}/api/health`, reuseExistingServer: false, timeout: 30_000,
    env: { TEST_MODE: "1", PORT: String(PORT), BUGS: process.env.BUGS || "" },
  },
});
