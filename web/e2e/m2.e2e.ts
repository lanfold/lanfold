import { expect, test } from "@playwright/test";
import { signIn } from "./auth.ts";

test.describe("login @desktop", () => {
  test("unauthenticated visit redirects to /login", async ({ page }) => {
    await page.goto("/overview");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { level: 1, name: "เข้าสู่ระบบ" })).toBeVisible();
    await expect(page.getByText("เข้าได้เฉพาะจาก LAN และ Tailscale")).toBeVisible();
  });

  test("wrong password shows an error and clears the field", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("ชื่อผู้ใช้").fill("admin");
    await page.getByLabel("รหัสผ่าน").fill("wrong");
    await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง");
    await expect(page.getByLabel("รหัสผ่าน")).toHaveValue("");
  });

  test("sign in, then sign out from the sidebar", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("ชื่อผู้ใช้").fill("admin");
    await page.getByLabel("รหัสผ่าน").fill("dev");
    await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
    await expect(page).toHaveURL(/\/overview$/);
    await page.getByRole("button", { name: "ออกจากระบบ" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto("/overview");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("tailscale sign-in when the caller is recognised", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: /เข้าด้วย Tailscale/ }).click();
    await expect(page).toHaveURL(/\/overview$/);
    await expect(page.getByText("ผ่าน Tailscale").first()).toBeVisible();
  });
});

test.describe("m2 pages @desktop", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("system log filters by level and shows the empty state", async ({ page }) => {
    await page.goto("/logs");
    await expect(page.getByText("already online, skip").first()).toBeVisible();
    await page.getByRole("combobox", { name: "ระดับ" }).click();
    await page.getByRole("option", { name: "error" }).click();
    await expect(page.getByText("Error: DATABASE_URL is not set")).toBeHidden({ timeout: 5000 }); // outside 15 min
    await expect(page.getByText("ไม่มี log ตามตัวกรองนี้")).toBeVisible();
    await page.getByRole("button", { name: "ขยายเป็น 1 ชั่วโมง" }).click();
    await expect(page.getByText("Error: DATABASE_URL is not set")).toBeVisible();
  });

  test("processes: Kill asks for confirmation, Term does not", async ({ page }) => {
    await page.goto("/processes");
    const row = page.getByRole("row", { name: /3015/ });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "Kill" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("SIGKILL");
    await dialog.getByRole("button", { name: "ยกเลิก" }).click();
    await expect(row).toBeVisible();

    await page.getByRole("row", { name: /2211/ }).getByRole("button", { name: "Term" }).click();
    await expect(page.getByText("ส่ง TERM ไปที่ PID 2211 แล้ว")).toBeVisible();
  });

  test("processes: protected PID 1 shows a persistent error", async ({ page }) => {
    await page.goto("/processes");
    await page.getByRole("row", { name: /\/sbin\/init/ }).getByRole("button", { name: "HUP" }).click();
    await expect(page.getByText("ไม่อนุญาตให้ส่ง signal")).toBeVisible();
  });

  test("realtime graphs stream, pause and switch range", async ({ page }) => {
    await page.goto("/graphs");
    await expect(page.getByRole("heading", { level: 2, name: "Traffic" })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("row", { name: /^Inbound/ })).toBeVisible();
    await page.getByRole("button", { name: "หยุดชั่วคราว" }).click();
    await expect(page.getByRole("button", { name: "เล่นต่อ" })).toBeVisible();
    await page.getByRole("radio", { name: "1 ชั่วโมง" }).click();
    await expect(page.getByText("ช่วงเวลานี้เป็นข้อมูลย้อนหลัง")).toBeVisible();
    await page.getByRole("tab", { name: "Load" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Traffic" })).toBeHidden();
  });
});
