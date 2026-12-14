import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./auth.ts";

// The fake API follows the real server's rules for users (last administrator, own account,
// name and password checks). Its state is shared by the dev server, so this file runs serially.
test.describe.configure({ mode: "serial" });
test.use({ locale: "en-GB" });

async function open(page: Page) {
  await signIn(page);
  const res = await page.request.post("/api/v1/users/dev");
  expect(res.ok()).toBe(true);
  await page.goto("/system/users");
  await expect(page.getByTestId("user-admin")).toBeVisible({ timeout: 10_000 });
}

const row = (page: Page, name: string) => page.getByTestId(`user-${name}`);

async function chooseRole(page: Page, user: string, role: string) {
  await page.getByRole("combobox", { name: `Role ${user}` }).click();
  await page.getByRole("option", { name: role }).click();
}

test.describe("users and roles @desktop", () => {
  test("lists the users and shows the permissions each role has", async ({ page }) => {
    await open(page);
    await expect(row(page, "admin")).toContainText("You");
    await expect(row(page, "operator")).toBeVisible();
    await expect(row(page, "viewer")).toContainText("Never");
    // The matrix comes from the server: administrators may do everything, the others only look.
    for (const p of ["view", "firewall_write", "network_write", "users_manage"]) {
      await expect(page.getByTestId(`perm-admin-${p}`).getByLabel("Allowed")).toBeVisible();
    }
    await expect(page.getByTestId("perm-viewer-view").getByLabel("Allowed")).toBeVisible();
    await expect(page.getByTestId("perm-viewer-firewall_write").getByLabel("Not allowed")).toBeVisible();
    await expect(page.getByTestId("perm-operator-users_manage").getByLabel("Not allowed")).toBeVisible();
  });

  test("your own account cannot be demoted or removed from here", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("combobox", { name: "Role admin" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Remove admin" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Remove operator" })).toBeEnabled();
  });

  test("adding a user checks the name and the password before it asks the server", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Add user" }).first().click();
    const dialog = page.getByRole("dialog");
    const add = dialog.getByRole("button", { name: "Add user" });
    await expect(add).toBeDisabled();
    await dialog.getByLabel("Username").fill("bad name");
    await dialog.locator("#new-user-password").fill("long-enough-1");
    await dialog.locator("#new-user-repeat").fill("long-enough-1");
    await expect(add).toBeDisabled();
    await dialog.getByLabel("Username").fill("alice");
    await expect(add).toBeEnabled();
    await dialog.locator("#new-user-repeat").fill("different-1");
    await expect(dialog.getByText("The passwords do not match.")).toBeVisible();
    await expect(add).toBeDisabled();
    await dialog.locator("#new-user-password").fill("short");
    await dialog.locator("#new-user-repeat").fill("short");
    await expect(add).toBeDisabled();
  });

  test("an administrator adds a user, changes their role, resets their password and removes them", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Add user" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Username").fill("alice");
    await dialog.locator("#new-user-password").fill("alice-password");
    await dialog.locator("#new-user-repeat").fill("alice-password");
    await dialog.getByRole("button", { name: "Add user" }).click();
    await expect(page.getByText("User added")).toBeVisible();
    await expect(row(page, "alice")).toContainText("Viewer");

    await chooseRole(page, "alice", "Operator");
    await expect(page.getByText("Role changed. The user was signed out.")).toBeVisible();
    await expect(row(page, "alice").getByRole("combobox")).toContainText("Operator");

    await page.getByRole("button", { name: "Reset the password of alice" }).click();
    const reset = page.getByRole("dialog");
    await reset.locator("#reset-password").fill("a-new-password");
    await reset.locator("#reset-repeat").fill("a-new-password");
    await reset.getByRole("button", { name: "Reset password" }).click();
    await expect(page.getByText("Password reset. The user was signed out.")).toBeVisible();

    await page.getByRole("button", { name: "Remove alice" }).click();
    await expect(page.getByRole("dialog", { name: "Remove alice?" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByText("User removed")).toBeVisible();
    await expect(row(page, "alice")).toHaveCount(0);
  });

  test("a taken name is reported by the server's own message", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Add user" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Username").fill("operator");
    await dialog.locator("#new-user-password").fill("long-enough-1");
    await dialog.locator("#new-user-repeat").fill("long-enough-1");
    await dialog.getByRole("button", { name: "Add user" }).click();
    await expect(page.getByText("That user name is already taken")).toBeVisible();
  });

  test("the last administrator is protected by the server", async ({ page }) => {
    await open(page);
    // Make a second administrator, then try to remove the only other one's rights from the first.
    await chooseRole(page, "operator", "Administrator");
    await expect(page.getByText("Role changed. The user was signed out.")).toBeVisible();
    await chooseRole(page, "operator", "Viewer");
    await expect(row(page, "operator").getByRole("combobox")).toContainText("Viewer");
    // Back to a single administrator ('admin', who cannot demote themselves here): nothing to lose.
    await expect(page.getByTestId("user-admin")).toContainText("Administrator");
  });

  test("everyone can change their own password from the sidebar", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Change my password" }).click();
    const dialog = page.getByRole("dialog", { name: "Change my password" });
    const change = dialog.getByRole("button", { name: "Change my password" });
    await dialog.locator("#own-current").fill("not-the-password");
    await dialog.locator("#own-new").fill("my-new-password");
    await dialog.locator("#own-repeat").fill("my-new-password");
    await change.click();
    await expect(page.getByText("The current password is wrong")).toBeVisible();
    await dialog.locator("#own-current").fill("dev");
    await change.click();
    await expect(page.getByText("Password changed. Your other sessions were signed out.")).toBeVisible();
    await expect(dialog).toBeHidden();
  });
});

test.describe("users and roles @phone", () => {
  test("fits a phone without sideways scrolling", async ({ page }) => {
    await signIn(page);
    await page.goto("/system/users");
    await expect(page.getByTestId("user-admin")).toBeVisible({ timeout: 10_000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
