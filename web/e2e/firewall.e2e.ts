import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./auth.ts";

// The fake API follows the real apply engine (pending, plan, confirmation window,
// rollback by timer), so these tests exercise the same flow as the real server.
// The fake's state is shared by the dev server, so this file runs serially.
test.describe.configure({ mode: "serial" });
test.use({ locale: "en-GB" });

async function reset(page: Page, windowS?: number) {
  const res = await page.request.post("/api/v1/firewall/dev", { data: { reset: true, ...(windowS ? { windowS } : {}) } });
  expect(res.ok()).toBe(true);
}

async function open(page: Page, windowS?: number) {
  await signIn(page);
  await reset(page, windowS);
  await page.goto("/firewall");
  await expect(page.getByRole("heading", { level: 2, name: "Zones" })).toBeVisible({ timeout: 10_000 });
}

const tab = (page: Page, name: string) => page.getByRole("tab", { name });

async function addRule(page: Page, name: string, ports: string) {
  await tab(page, "Traffic Rules").click();
  await page.getByRole("button", { name: "Add rule" }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Protocol", { exact: true }).click();
  await page.getByRole("option", { name: "udp" }).click();
  await page.getByLabel("Ports", { exact: true }).fill(ports);
  await page.getByRole("button", { name: "Save", exact: true }).click();
}

test.describe("firewall @desktop", () => {
  test("shows the applied configuration: defaults and zones", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("heading", { level: 2, name: "Defaults" })).toBeVisible();
    await expect(page.getByTestId("zone-z-lan")).toBeVisible();
    await expect(page.getByTestId("zone-z-wan")).toBeVisible();
    await expect(page.getByText("No changes")).toBeVisible();
  });

  test("a saved change is pending, survives a reload, and can be discarded", async ({ page }) => {
    await open(page);
    await addRule(page, "Allow-WG", "51820");
    await expect(page.getByRole("row", { name: /Allow-WG/ })).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("1 unapplied changes")).toBeVisible();
    await page.reload();
    await tab(page, "Traffic Rules").click();
    await expect(page.getByRole("row", { name: /Allow-WG/ })).toBeVisible();
    await expect(page.getByText("1 unapplied changes")).toBeVisible();
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(page.getByText("No changes")).toBeVisible();
    await tab(page, "Traffic Rules").click();
    await expect(page.getByRole("row", { name: /Allow-WG/ })).toHaveCount(0);
  });

  test("the rule dialog refuses what the server would refuse", async ({ page }) => {
    await open(page);
    await tab(page, "Traffic Rules").click();
    await page.getByRole("button", { name: "Add rule" }).click();
    const save = page.getByRole("button", { name: "Save", exact: true });
    await page.getByLabel("Name", { exact: true }).fill('bad"name');
    await expect(save).toBeDisabled();
    await page.getByLabel("Name", { exact: true }).fill("ok-name");
    await expect(save).toBeEnabled();
    await page.getByLabel("Protocol", { exact: true }).click();
    await page.getByRole("option", { name: "tcp" }).click();
    await page.getByLabel("Ports", { exact: true }).fill("90-80");
    await expect(save).toBeDisabled();
    await page.getByLabel("Ports", { exact: true }).fill("22, 8000-8100");
    await expect(save).toBeEnabled();
    await page.getByLabel("Source address").fill("not an address");
    await expect(save).toBeDisabled();
  });

  test("apply shows the plan, then confirming keeps the change", async ({ page }) => {
    await open(page);
    await addRule(page, "Allow-WG", "51820");
    await page.getByRole("button", { name: "Save & Apply" }).click();
    const dialog = page.getByRole("dialog", { name: "Apply these changes?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("add rule Allow-WG")).toBeVisible();
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();
    const banner = page.getByRole("alert").filter({ hasText: "Confirm the change" });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(/within \d+ seconds/);
    // While a change waits, the form is read-only: it is the applied state being judged.
    await expect(page.getByRole("button", { name: /Applying/ })).toBeDisabled();
    await banner.getByRole("button", { name: "Keep this change" }).click();
    await expect(banner).toBeHidden();
    await expect(page.getByText("No changes")).toBeVisible();
    await page.reload();
    await tab(page, "Traffic Rules").click();
    await expect(page.getByRole("row", { name: /Allow-WG/ })).toBeVisible();
    await expect(page.getByText("No changes")).toBeVisible();
  });

  test("rolling back by hand undoes the apply and keeps the edit", async ({ page }) => {
    await open(page);
    await addRule(page, "Allow-WG", "51820");
    await page.getByRole("button", { name: "Save & Apply" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Apply", exact: true }).click();
    const banner = page.getByRole("alert").filter({ hasText: "Confirm the change" });
    await banner.getByRole("button", { name: "Roll back now" }).click();
    await expect(banner).toBeHidden();
    await expect(page.getByText("The firewall was rolled back")).toBeVisible();
    await expect(page.getByText("1 unapplied changes")).toBeVisible();
  });

  test("not confirming in time rolls back by itself", async ({ page }) => {
    // The window starts when the apply returns. It is long enough for a slow machine to show the
    // countdown before it ends, and short enough to wait for.
    await open(page, 8);
    await addRule(page, "Allow-WG", "51820");
    await page.getByRole("button", { name: "Save & Apply" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Apply", exact: true }).click();
    const banner = page.getByRole("alert").filter({ hasText: "Confirm the change" });
    await expect(banner).toBeVisible();
    await expect(banner).toBeHidden({ timeout: 20_000 });
    await expect(page.getByText("It was not confirmed in time, so the firewall was rolled back.")).toBeVisible();
    await expect(page.getByText("1 unapplied changes")).toBeVisible();
  });

  test("a ruleset the system refuses is reported with its reason and nothing waits", async ({ page }) => {
    await open(page);
    await tab(page, "Custom rules").click();
    await page.getByRole("textbox", { name: "Custom rules" }).fill("add rule inet lanfold input nft-refuses");
    await page.getByRole("button", { name: "Save & Apply" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByText("The change did not work and was rolled back")).toBeVisible();
    await expect(page.getByText("nft rejected the ruleset")).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Confirm the change" })).toHaveCount(0);
  });

  test("the server's validation message is shown when saving fails", async ({ page }) => {
    await open(page);
    await tab(page, "Custom rules").click();
    await page.getByRole("textbox", { name: "Custom rules" }).fill("flush ruleset");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("The configuration is not valid")).toBeVisible();
    await expect(page.getByText("only statements for `inet lanfold` are allowed")).toBeVisible();
  });

  test("zone mistakes are caught before a round trip, and renames follow their references", async ({ page }) => {
    await open(page);
    const wanName = page.getByTestId("zone-z-wan").getByLabel("Name", { exact: true });
    await wanName.fill("WAN!");
    await expect(page.getByText(/Zone names are lowercase letters/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await wanName.fill("uplink");
    await expect(page.getByText(/Zone names are lowercase letters/)).toHaveCount(0);
    // The lan zone still forwards to it, and the rules that named wan now name uplink.
    await expect(page.getByTestId("zone-z-lan").getByLabel("uplink")).toBeChecked();
    await tab(page, "Traffic Rules").click();
    await expect(page.getByRole("row", { name: /Allow-SSH/ })).toContainText("uplink");
  });

  test("zones can be added and removed", async ({ page }) => {
    await open(page);
    const zones = page.locator('[data-testid^="zone-"]');
    await expect(zones).toHaveCount(2);
    await page.getByRole("button", { name: "Add zone" }).click();
    await expect(zones).toHaveCount(3);
    await page.getByRole("button", { name: "Remove zone zone3" }).click();
    await expect(zones).toHaveCount(2);
  });
});

test.describe("firewall @phone", () => {
  // The desktop tests above change the fake firewall's shared state while this one runs in another
  // worker, so this test only looks: it must not reset anything.
  test("every tab fits a phone without sideways scrolling", async ({ page }) => {
    await signIn(page);
    await page.goto("/firewall");
    await expect(page.getByRole("heading", { level: 2, name: "Zones" })).toBeVisible({ timeout: 10_000 });
    for (const name of ["General Settings", "Traffic Rules", "Port Forwards", "NAT Rules", "Custom rules"]) {
      await tab(page, name).click();
      // The page itself must not scroll sideways; on failure, name what sticks out.
      const wide = await page.evaluate(() => {
        const limit = document.documentElement.clientWidth;
        if (document.documentElement.scrollWidth <= limit) return [];
        return [...document.body.querySelectorAll("*")]
          .filter((e) => e.getBoundingClientRect().right > limit + 1 && getComputedStyle(e).position !== "fixed")
          .slice(0, 6)
          .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ").slice(0, 4).join(".")} right=${Math.round(e.getBoundingClientRect().right)}`);
      });
      expect(wide, `${name} overflows the 390px screen`).toEqual([]);
    }
  });
});
