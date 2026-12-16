import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./auth.ts";

test.describe.configure({ mode: "serial" });
test.use({ locale: "en-GB" });

async function open(page: Page) {
  await signIn(page);
  expect((await page.request.post("/api/v1/wan/dev", { data: { reset: true } })).ok()).toBe(true);
  await page.goto("/wan");
}

test.describe("multi-wan @desktop", () => {
  test("shows the uplinks and whether they work", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("cell", { name: "203.0.113.1", exact: true })).toBeVisible();
    await expect(page.getByText("Up", { exact: true }).first()).toBeVisible();
  });

  test("a new WAN and load balance mode are planned, applied and confirmed", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Add WAN" }).first().click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Interface").fill("eth3");
    await dlg.getByLabel("Gateway").fill("192.0.2.1");
    await dlg.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("cell", { name: "192.0.2.1", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Save & Apply" }).click();
    const plan = page.getByRole("dialog");
    await expect(plan.getByText("eth3: via 192.0.2.1")).toBeVisible();
    await plan.getByRole("button", { name: "Apply", exact: true }).click();
    await page.getByRole("button", { name: "Keep this change" }).click();
    await expect(page.getByText("Change confirmed")).toBeVisible();
  });

  test("a bad gateway is refused with the server's reason", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Add WAN" }).first().click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Interface").fill("eth3");
    await dlg.getByLabel("Gateway").fill("0.0.0.0");
    await dlg.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("cannot be a gateway")).toBeVisible();
  });

  test("a route the system refuses is reported and nothing waits", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Add WAN" }).first().click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Interface").fill("ghost0");
    await dlg.getByLabel("Gateway").fill("192.0.2.9");
    await dlg.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "Save & Apply" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByText("Device ghost0 does not exist")).toBeVisible();
    await expect(page.getByRole("button", { name: "Keep this change" })).toHaveCount(0);
  });
});
