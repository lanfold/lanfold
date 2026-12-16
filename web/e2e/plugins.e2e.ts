import { expect, test } from "@playwright/test";
import { signIn } from "./auth.ts";

test.use({ locale: "en-GB" });

test.describe("plugins @desktop", () => {
  test("lists what is installed, what it asks for, and what failed to start", async ({ page }) => {
    await signIn(page);
    await page.goto("/system/plugins");
    await expect(page.getByText("Captive portal auto-login")).toBeVisible();
    await expect(page.getByText("Running", { exact: true })).toBeVisible();
    await expect(page.getByText("Stopped", { exact: true })).toBeVisible();
    await expect(page.getByText("network: connectivitycheck.gstatic.com")).toBeVisible();
    await expect(page.getByText("broken: manifest.toml")).toBeVisible();
  });
});

test.describe("a plugin's own page, drawn from its schema @desktop", () => {
  test.describe.configure({ mode: "serial" });

  test("shows its status and settings, keeps a stored password hidden, and saves a change", async ({ page }) => {
    await signIn(page);
    expect((await page.request.post("/api/v1/plugins/dev", { data: {} })).ok()).toBe(true);
    await page.goto("/system/plugins");
    await page.getByRole("link", { name: "Captive portal auto-login" }).click();
    await expect(page.getByText("Online", { exact: true })).toBeVisible();
    await expect(page.getByText("Sign in automatically").first()).toBeVisible();
    // The stored password is not in the page; only that one is stored.
    await expect(page.locator("input[type=password]")).toHaveAttribute("placeholder", "••••••••");
    expect(await page.content()).not.toContain("hunter22x");

    await page.getByLabel("Check every (s)").fill("60");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Check every (s)")).toHaveValue("60");
    expect(await page.content()).not.toContain("hunter22x");
  });

  test("the plugin's own refusal is shown, and the action button runs", async ({ page }) => {
    await signIn(page);
    await page.goto("/system/plugins/captive-portal");
    await page.getByLabel("Check every (s)").fill("1");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("interval_s must be 5 to 3600")).toBeVisible();
    await page.getByRole("button", { name: "Check and sign in now" }).click();
    await expect(page.getByText("Signed in", { exact: true })).toBeVisible();
  });

  test("a list item can be added", async ({ page }) => {
    await signIn(page);
    await page.goto("/system/plugins/captive-portal");
    await page.getByRole("button", { name: "Add portal" }).click();
    await expect(page.getByText("#2")).toBeVisible();
  });
});
