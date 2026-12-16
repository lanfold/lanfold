import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./auth.ts";

// The fake API follows the real apply engine for the wifi category, including that the
// passphrase is write-only.
test.describe.configure({ mode: "serial" });
test.use({ locale: "en-GB" });

async function open(page: Page) {
  await signIn(page);
  expect((await page.request.post("/api/v1/wifi/dev", { data: { reset: true } })).ok()).toBe(true);
  await page.goto("/wifi");
}

test.describe("wifi access points @desktop", () => {
  test("shows the access point and the radios", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("cell", { name: "home" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "wlan2", exact: true })).toBeVisible();
  });

  test("a new access point is planned, applied and confirmed", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Add access point" }).first().click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Interface").fill("wlan1");
    await dlg.getByLabel("Network name (SSID)").fill("guests");
    await dlg.getByLabel("Passphrase").fill("12345678");
    await dlg.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("cell", { name: "guests" })).toBeVisible();
    await page.getByRole("button", { name: "Save & Apply" }).click();
    const plan = page.getByRole("dialog");
    await expect(plan.getByText("wlan1: access point")).toBeVisible();
    await plan.getByRole("button", { name: "Apply", exact: true }).click();
    await page.getByRole("button", { name: "Keep this change" }).click();
    await expect(page.getByText("Change confirmed")).toBeVisible();
  });

  test("a short passphrase is refused with the server's reason", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Add access point" }).first().click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Interface").fill("wlan1");
    await dlg.getByLabel("Network name (SSID)").fill("x");
    await dlg.getByLabel("Passphrase").fill("short");
    await dlg.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("8 to 63 printable ASCII")).toBeVisible();
  });

  test("editing without a passphrase keeps the stored one", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Edit wlan0" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByText("A passphrase is stored")).toBeVisible();
    await dlg.getByLabel("Network name (SSID)").fill("renamed");
    await dlg.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("cell", { name: "renamed" })).toBeVisible();
    const cfg = await (await page.request.get("/api/v1/wifi/config")).json();
    expect(JSON.stringify(cfg)).not.toContain("correct horse");
    expect(cfg.pending.aps[0].passphrase_set).toBe(true);
  });
});
