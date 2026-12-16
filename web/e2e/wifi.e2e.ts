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

test.describe("joining a network @desktop", () => {
  test("lists what a scan finds and marks the network in use", async ({ page }) => {
    await open(page);
    const home = page.getByRole("row", { name: /^dorm/ }).first();
    await expect(home.getByText("Connected")).toBeVisible();
    await expect(page.getByRole("cell", { name: "cafe", exact: true })).toBeVisible();
    // Enterprise networks cannot be joined yet.
    await expect(page.getByRole("row", { name: /office/ }).getByText("Not supported yet")).toBeVisible();
  });

  test("an open network joins without a passphrase", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Join cafe" }).click();
    await expect(page.getByRole("dialog").getByLabel("Passphrase")).toHaveCount(0);
    await page.getByRole("dialog").getByRole("button", { name: "Join", exact: true }).click();
    await expect(page.getByText("Joined cafe")).toBeVisible();
    await expect(page.getByRole("row", { name: /cafe/ }).getByText("Connected")).toBeVisible();
  });

  test("a wrong passphrase is reported and the old network stays", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Join neighbour" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Passphrase").fill("short");
    await expect(dlg.getByRole("button", { name: "Join", exact: true })).toBeDisabled();
    await dlg.getByLabel("Passphrase").fill("wrongpass1");
    await dlg.getByRole("button", { name: "Join", exact: true }).click();
    await expect(page.getByText("the previous network was restored")).toBeVisible();
    // The dialog stays open on a failure, so the passphrase can be fixed.
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("row", { name: /dorm/ }).getByText("Connected")).toBeVisible();
  });
});
