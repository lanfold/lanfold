import { expect, test } from "@playwright/test";
import { signIn } from "./auth.ts";

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test.describe("desktop @desktop", () => {

  test("overview shows live data in Thai with Buddhist-era dates", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/overview$/);
    await expect(page.getByRole("heading", { level: 1, name: "ภาพรวม" })).toBeVisible();
    await expect(page.getByText("Raspberry Pi 4 Model B Rev 1.5")).toBeVisible();
    await expect(page.getByRole("cell", { name: "ARMZI-PC" })).toBeVisible();
    // boot time: Thai locale renders the Buddhist year (2569 = 2026).
    await expect(page.getByText(/boot .*25\d\d/)).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "ยังไม่ apply 2 รายการ" })).toBeVisible();
  });

  test("sidebar navigates to Backends with real detect output", async ({ page }) => {
    await page.goto("/overview");
    await page.locator('[data-slot="sidebar"]').getByRole("link", { name: "Backends", exact: true }).click();
    await expect(page).toHaveURL(/\/system\/backends$/);
    await expect(page.getByText("Debian GNU/Linux 13 (trixie)", { exact: false })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Network config" })).toBeVisible();
    const sidebar = page.locator('[data-slot="sidebar"]');
    await expect(sidebar.getByRole("link", { name: "Backends", exact: true })).toHaveAttribute("data-active", "true");
  });

  // Every sidebar entry must render a page and never throw.
  const PAGES = ["/fleet","/overview","/graphs","/bandwidth","/routes","/logs","/processes","/interfaces","/wan","/devices","/wifi","/guest","/lan","/ipv6","/firewall","/sqm","/diagnostics","/tailscale","/containers","/alerts","/system/settings","/system/backends","/system/admin","/system/users","/system/language","/system/plugins","/system/startup","/system/terminal","/system/software","/system/audit","/system/backup"];
  for (const path of PAGES) {
    test(`page ${path} renders without errors`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForTimeout(400);
      expect(errors).toEqual([]);
    });
  }

  test("command palette opens with Ctrl/Cmd+K and jumps to a page", async ({ page }) => {
    await page.goto("/overview");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("combobox").fill("interfaces");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/interfaces$/);
    await expect(dialog).toBeHidden();
  });

  test("palette finds a device by IP", async ({ page }) => {
    await page.goto("/overview");
    await page.getByRole("button", { name: /ค้นหาหรือสั่งงาน/ }).click();
    await page.getByRole("dialog").getByRole("combobox").fill("10.0.0.57");
    await expect(page.getByRole("option", { name: /iPhone/ })).toBeVisible();
  });

  test("language and theme switch instantly", async ({ page }) => {
    await page.goto("/overview");
    await page.getByRole("button", { name: "ภาษา" }).click();
    await page.getByRole("menuitemradio", { name: "English" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");

    const html = page.locator("html");
    const wasDark = await html.evaluate((el) => el.classList.contains("dark"));
    await page.getByRole("button", { name: "Toggle dark/light theme" }).click();
    await expect(html).toHaveClass(wasDark ? /^(?!.*\bdark\b)/ : /\bdark\b/);
  });

  test("failed request shows an error with a working retry", async ({ page }) => {
    let down = true;
    await page.route("**/api/v1/interfaces", (route) =>
      down
        ? route.fulfill({ status: 503, json: { code: "agent_unavailable", message_key: "error.agent_unavailable" } })
        : route.continue(),
    );
    await page.goto("/interfaces");
    const alert = page.getByRole("alert").filter({ hasText: "ติดต่อ lanfold-agent ไม่ได้" });
    await expect(alert).toBeVisible({ timeout: 10_000 });
    down = false;
    await alert.getByRole("button", { name: "ลองใหม่" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "uplink" })).toBeVisible();
    await expect(alert).toBeHidden();
  });

  test("403 renders permission denied", async ({ page }) => {
    await page.route("**/api/v1/backends", (route) =>
      route.fulfill({ status: 403, json: { code: "forbidden", message_key: "error.forbidden" } }),
    );
    await page.goto("/system/backends");
    await expect(page.getByText("ไม่มีสิทธิ์เข้าหน้านี้")).toBeVisible();
  });

  test("unreachable backend replaces the page", async ({ page }) => {
    await page.route("**/api/v1/**", (route) => route.abort("connectionrefused"));
    await page.goto("/overview");
    await expect(page.getByText("ติดต่อ Lanfold ไม่ได้")).toBeVisible({ timeout: 15_000 });
  });
});

test.describe("phone (390px) @phone", () => {

  test("bottom tabs and the Menu tab opening the full sidebar", async ({ page }) => {
    await page.goto("/overview");
    const tabs = page.getByRole("navigation", { name: "แท็บหลัก" });
    await expect(tabs).toBeVisible();
    await expect(tabs.getByRole("link", { name: "ภาพรวม" })).toHaveAttribute("aria-current", "page");

    await tabs.getByRole("button", { name: "เมนู" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("link", { name: "Backends" })).toBeVisible();
    await sheet.getByRole("link", { name: "Backends" }).click();
    await expect(page).toHaveURL(/\/system\/backends$/);
    await expect(sheet).toBeHidden();
  });

  test("no horizontal overflow", async ({ page }) => {
    await page.goto("/overview");
    await expect(page.getByText("ARMZI-PC")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
