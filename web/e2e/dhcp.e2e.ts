import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./auth.ts";

// The fake API follows the real apply engine for the dhcp category (pending, plan,
// confirmation window, the server's own checks). Its state is shared by the dev server.
test.describe.configure({ mode: "serial" });
test.use({ locale: "en-GB" });

async function open(page: Page) {
  await signIn(page);
  expect((await page.request.post("/api/v1/dhcp/dev", { data: { reset: true } })).ok()).toBe(true);
  await page.goto("/lan");
}

test.describe("dhcp and dns @desktop", () => {
  test("shows what is applied, and the active leases", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("cell", { name: "192.168.1.100 – 192.168.1.249", exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Static leases" }).click();
    await expect(page.getByRole("cell", { name: "aa:bb:cc:dd:ee:01", exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Active leases" }).click();
    await expect(page.getByRole("cell", { name: "laptop", exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Never", exact: true })).toBeVisible();
  });

  test("add a static lease, review the plan, apply, then confirm", async ({ page }) => {
    await open(page);
    await page.getByRole("tab", { name: "Static leases" }).click();
    await page.getByLabel("MAC").fill("AA:BB:CC:DD:EE:09");
    await page.getByLabel("IP address").fill("192.168.1.30");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("cell", { name: "aa:bb:cc:dd:ee:09", exact: true })).toBeVisible();
    await expect(page.getByText("1 unapplied change")).toBeVisible();

    await page.getByRole("button", { name: "Save & Apply" }).click();
    const plan = page.getByRole("dialog");
    await expect(plan.getByText("static lease aa:bb:cc:dd:ee:09 -> 192.168.1.30")).toBeVisible();
    await plan.getByRole("button", { name: "Apply", exact: true }).click();
    await page.getByRole("button", { name: "Keep this change" }).click();
    await expect(page.getByText("Change confirmed")).toBeVisible();
    await expect(page.getByText("1 unapplied")).toHaveCount(0);
  });

  test("a bad address is refused with the server's reason", async ({ page }) => {
    await open(page);
    await page.getByRole("tab", { name: "DNS" }).click();
    await page.getByLabel("Name").fill("nas.lan");
    await page.getByLabel("IP address").fill("not-an-ip");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByText("is not an IPv4 address")).toBeVisible();
    await expect(page.getByText("1 unapplied")).toHaveCount(0);
  });

  test("a scope can be added and removed", async ({ page }) => {
    await open(page);
    await page.getByLabel("Interface").fill("eth1");
    await page.getByLabel("First address").fill("10.0.0.100");
    await page.getByLabel("Last address").fill("10.0.0.200");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("cell", { name: "10.0.0.100 – 10.0.0.200", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Remove eth1" }).click();
    await expect(page.getByRole("cell", { name: "10.0.0.100 – 10.0.0.200", exact: true })).toHaveCount(0);
  });

  test("an agent without the backend says so and offers no editing", async ({ page }) => {
    // An agent started without --dhcp-backend answers 503 on the whole category.
    await page.route("**/api/v1/dhcp/config", (r) => r.fulfill({ status: 503, json: { code: "agent_unavailable", message_key: "error.agent_unavailable" } }));
    await open(page);
    await page.reload();
    await expect(page.getByText("--dhcp-backend dnsmasq")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
  });

  test("with a DHCP & DNS backend the Interfaces dialog points here instead of offering a second server", async ({ page }) => {
    await open(page);
    await page.goto("/interfaces");
    await page.getByRole("button", { name: "Configure eth0" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("switch", { name: "DHCP server" })).toHaveCount(0);
    await dialog.getByRole("link", { name: "DHCP & DNS page" }).click();
    await expect(page).toHaveURL(/\/lan$/);
  });

  test("resolver files and advanced options are saved", async ({ page }) => {
    await open(page);
    await page.getByRole("tab", { name: "Resolv & Hosts files" }).click();
    await page.getByLabel("Resolv file").fill("/run/upstream.conf");
    await page.getByLabel("Additional hosts files").fill("/etc/hosts.lan, /etc/hosts.extra");
    // The savebar has a (disabled) Save of its own once something is pending.
    await page.getByRole("button", { name: "Save", exact: true }).and(page.locator(":enabled")).click();
    await expect(page.getByText("1 unapplied change")).toBeVisible();
    await page.getByRole("tab", { name: "Advanced" }).click();
    await page.getByLabel("Max DHCP leases").fill("150");
    // The savebar has a (disabled) Save of its own once something is pending.
    await page.getByRole("button", { name: "Save", exact: true }).and(page.locator(":enabled")).click();
    await page.getByRole("button", { name: "Save & Apply" }).click();
    await expect(page.getByRole("dialog").getByText("change the DNS settings")).toBeVisible();
  });
});
