import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./auth.ts";

// The fake API follows the real apply engine for the network category too (pending,
// plan, confirmation window, rollback by timer, the server's own address checks).
// Its state is shared by the dev server, so this file runs serially.
test.describe.configure({ mode: "serial" });
test.use({ locale: "en-GB" });

async function open(page: Page, windowS?: number) {
  await signIn(page);
  const res = await page.request.post("/api/v1/network/dev", { data: { reset: true, ...(windowS ? { windowS } : {}) } });
  expect(res.ok()).toBe(true);
  // Without a DHCP & DNS backend the dialog offers the network backend's own DHCP server.
  await page.route("**/api/v1/dhcp/config", (r) => r.fulfill({ status: 503, json: { code: "agent_unavailable", message_key: "error.agent_unavailable" } }));
  await page.goto("/interfaces");
  await expect(page.getByRole("heading", { level: 2, name: "lan" })).toBeVisible({ timeout: 10_000 });
}

const configure = (page: Page, device: string) => page.getByRole("button", { name: `Configure ${device}` });

async function fillStatic(page: Page, addresses: string, gateway: string) {
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Static addresses").fill(addresses);
  await dialog.getByLabel("Gateway").fill(gateway);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
}

test.describe("interfaces addressing @desktop", () => {
  test("shows which interface Lanfold manages and offers to configure each", async ({ page }) => {
    await open(page);
    // The fake's applied configuration manages eth0 (the "lan" card).
    await expect(page.getByText("Addressing set by Lanfold")).toHaveCount(1);
    await expect(configure(page, "eth0")).toBeVisible();
  });

  test("it cannot be saved without DHCP or an address", async ({ page }) => {
    await open(page);
    await configure(page, "eth0").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Static addresses").fill("");
    await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(dialog.getByText("Turn DHCP on or enter at least one address")).toBeVisible();
    await dialog.getByLabel("Static addresses").fill("10.0.0.5/24");
    await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  });

  test("it warns when the interface carries the connection to the panel", async ({ page }) => {
    await signIn(page);
    await page.goto("/interfaces");
    const here = await page.evaluate(() => window.location.hostname);
    await page.route("**/api/v1/interfaces", async (route) => {
      const res = await route.fetch();
      const list = (await res.json()) as { device: string; ipv4: string[] }[];
      const eth = list.find((i) => i.device === "eth0");
      if (eth) eth.ipv4 = [`${here}/24`];
      await route.fulfill({ response: res, json: list });
    });
    await page.reload();
    await configure(page, "eth0").click();
    await expect(page.getByRole("dialog").getByText("You are reaching this panel through this interface")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await configure(page, "wlan1").click();
    await expect(page.getByText("You are reaching this panel through this interface")).toHaveCount(0);
  });

  test("a bad gateway is refused with the server's reason and nothing is saved", async ({ page }) => {
    await open(page);
    await configure(page, "eth0").click();
    await fillStatic(page, "192.168.1.1/24", "192.168.9.9");
    await expect(page.getByText("is not on any of the interface's subnets")).toBeVisible();
    await expect(page.getByText("1 unapplied")).toHaveCount(0);
  });

  test("save, review the plan, apply, then confirm", async ({ page }) => {
    await open(page);
    await configure(page, "eth0").click();
    await fillStatic(page, "192.168.5.1/24", "192.168.5.254");
    await expect(page.getByText("1 unapplied change")).toBeVisible();

    await page.getByRole("button", { name: "Save & Apply" }).click();
    const plan = page.getByRole("dialog");
    await expect(plan.getByText("eth0: change to 192.168.5.1/24; gateway 192.168.5.254")).toBeVisible();
    await plan.getByRole("button", { name: "Apply", exact: true }).click();

    await expect(page.getByRole("alert").getByText("Confirm the change")).toBeVisible();
    await page.getByRole("button", { name: "Keep this change" }).click();
    await expect(page.getByText("Change confirmed")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByText("1 unapplied")).toHaveCount(0);
  });

  test("an unconfirmed change is rolled back by itself", async ({ page }) => {
    await open(page, 2);
    await configure(page, "eth0").click();
    await fillStatic(page, "192.168.6.1/24", "");
    await page.getByRole("button", { name: "Save & Apply" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByText("Confirm the change")).toBeVisible();
    await expect(page.getByText("It was not confirmed in time, so the network was rolled back")).toBeVisible({ timeout: 15_000 });
  });

  test("a backend that refuses the change is reported and the change stays pending", async ({ page }) => {
    await open(page);
    await configure(page, "eth0").click();
    // The fake treats an interface named ghost0 as a link networkd cannot reconfigure.
    const saved = await page.request.put("/api/v1/network/config", {
      data: { interfaces: [{ name: "ghost0", dhcp: true, addresses: [], dns: [] }] },
      headers: { "x-csrf-token": "dev-csrf-token" },
    });
    expect(saved.ok()).toBe(true);
    await page.reload();
    await page.getByRole("button", { name: "Save & Apply" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByText("no such link")).toBeVisible();
  });

  test("a DHCP server is planned with its pool, and a pool outside the subnet is refused", async ({ page }) => {
    await open(page);
    await configure(page, "eth0").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("switch", { name: "DHCP server" }).click();
    await dialog.getByLabel("Pool size").fill("300");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("pool must fit inside the subnet")).toBeVisible();
    await dialog.getByLabel("Pool size").fill("50");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "Save & Apply" }).click();
    await expect(page.getByRole("dialog").getByText("DHCP server 50 addresses")).toBeVisible();
  });

  test("with NetworkManager the DHCP server is not offered, and says why", async ({ page }) => {
    await open(page);
    const res = await page.request.post("/api/v1/network/dev", { data: { backend: "NetworkManager" } });
    expect(res.ok()).toBe(true);
    await page.reload();
    await configure(page, "eth0").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("switch", { name: "DHCP server" })).toBeDisabled();
    await expect(dialog.getByText("NetworkManager cannot run a DHCP server on an interface")).toBeVisible();
    await expect(dialog.getByLabel("Pool size")).toHaveCount(0);
    // Addressing itself still saves and plans as usual.
    await dialog.getByLabel("Static addresses").fill("192.168.1.2/24");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "Save & Apply" }).click();
    await expect(page.getByRole("dialog").getByText("eth0: change to 192.168.1.2/24")).toBeVisible();
  });

  test("stop managing removes the interface from Lanfold's configuration", async ({ page }) => {
    await open(page);
    await configure(page, "eth0").click();
    await page.getByRole("dialog").getByRole("button", { name: "Stop managing" }).click();
    await page.getByRole("button", { name: "Save & Apply" }).click();
    await expect(page.getByRole("dialog").getByText("no longer managed by Lanfold")).toBeVisible();
  });
});

test.describe("interfaces addressing @phone", () => {
  test("fits a phone without sideways scrolling", async ({ page }) => {
    await open(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
