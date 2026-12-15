import { request, type FullConfig } from "@playwright/test";

export default async function globalSetup(config: FullConfig) {
  const ctx = await request.newContext({ baseURL: config.projects[0].use.baseURL as string });
  const res = await ctx.post("/api/test/reset");
  if (!res.ok()) throw new Error(`Reset failed: ${res.status()}`);
  await ctx.dispose();
}
