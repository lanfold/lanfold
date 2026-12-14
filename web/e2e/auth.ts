import type { Page } from "@playwright/test";

/** Signs in through the API; the session cookie lands in the page's browser context. */
export async function signIn(page: Page): Promise<void> {
  const res = await page.request.post("/api/v1/session", { data: { username: "admin", password: "dev" } });
  if (!res.ok()) throw new Error(`sign-in failed: ${res.status()}`);
}
