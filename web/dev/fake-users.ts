// Dev-only stand-in for /api/v1/users. It follows the real server's rules: only the
// last administrator is protected, nobody removes their own account, names and
// passwords are checked, and the role table is the one the server enforces.

import type { Permission, UsersView } from "../src/api/types.ts";
import type { FakeError } from "./fake-firewall.ts";

type Role = "admin" | "operator" | "viewer";

interface Rec {
  name: string;
  role: Role;
  password: string;
  last_login: string | null;
}

const ROLES: { role: Role; permissions: Permission[] }[] = [
  { role: "admin", permissions: ["view", "firewall_write", "users_manage", "network_write"] },
  { role: "operator", permissions: ["view"] },
  { role: "viewer", permissions: ["view"] },
];

const initial = (): Rec[] => [
  { name: "admin", role: "admin", password: "dev", last_login: "2026-12-14T09:12:40Z" },
  { name: "operator", role: "operator", password: "dev", last_login: "2026-12-13T17:03:11Z" },
  { name: "viewer", role: "viewer", password: "dev", last_login: null },
];

let users = initial();
/** The fake API has one signed-in identity. */
const ME = "admin";

const err = (status: number, code: string, key: string, detail: string): FakeError => ({
  status,
  body: { code, message_key: key, detail },
});

export function resetFakeUsers(): void {
  users = initial();
}

export function getUsersView(): UsersView {
  return {
    users: users.map((u) => ({ name: u.name, role: u.role, last_login: u.last_login, is_self: u.name === ME })),
    roles: ROLES,
  };
}

const validName = (n: string) => /^[A-Za-z0-9._@-]{1,64}$/.test(n);
const validPassword = (p: unknown): p is string => typeof p === "string" && p.length >= 8 && p.length <= 1024;
const adminCount = () => users.filter((u) => u.role === "admin").length;
const isRole = (r: unknown): r is Role => r === "admin" || r === "operator" || r === "viewer";

export function createUser(body: unknown): UsersView | FakeError {
  const b = body as { name?: unknown; role?: unknown; password?: unknown } | null;
  if (typeof b?.name !== "string" || !validName(b.name)) return err(422, "invalid", "error.invalid_username", "bad user name");
  if (!validPassword(b.password)) return err(422, "invalid", "error.weak_password", "bad password");
  if (!isRole(b.role)) return err(422, "invalid", "error.invalid_config", "bad role");
  if (users.some((u) => u.name === b.name)) return err(409, "user_exists", "error.user_exists", "taken");
  users.push({ name: b.name, role: b.role, password: b.password, last_login: null });
  return getUsersView();
}

export function changeUser(name: string, body: unknown): UsersView | FakeError {
  const b = body as { role?: unknown; password?: unknown } | null;
  const u = users.find((x) => x.name === name);
  if (!u) return err(404, "not_found", "error.not_found", "no such user");
  if (b?.role === undefined && b?.password === undefined) return err(422, "invalid", "error.invalid_config", "nothing to change");
  if (b?.password !== undefined && !validPassword(b.password)) return err(422, "invalid", "error.weak_password", "bad password");
  if (b?.role !== undefined) {
    if (!isRole(b.role)) return err(422, "invalid", "error.invalid_config", "bad role");
    if (u.role === "admin" && b.role !== "admin" && adminCount() === 1) {
      return err(409, "last_admin", "error.last_admin", "there must always be at least one administrator");
    }
    u.role = b.role;
  }
  if (typeof b?.password === "string") u.password = b.password;
  return getUsersView();
}

export function removeUser(name: string): UsersView | FakeError {
  if (name === ME) return err(409, "self_delete", "error.self_delete", "you cannot remove your own account");
  const u = users.find((x) => x.name === name);
  if (!u) return err(404, "not_found", "error.not_found", "no such user");
  if (u.role === "admin" && adminCount() === 1) return err(409, "last_admin", "error.last_admin", "last administrator");
  users = users.filter((x) => x.name !== name);
  return getUsersView();
}

export function changeOwnPassword(body: unknown): { ok: true } | FakeError {
  const b = body as { current?: unknown; new?: unknown } | null;
  const me = users.find((u) => u.name === ME);
  if (!me) return err(404, "not_found", "error.not_found", "no such user");
  if (!validPassword(b?.new)) return err(422, "invalid", "error.weak_password", "bad password");
  if (b?.current !== me.password) return err(422, "wrong_password", "error.wrong_password", "the current password is wrong");
  me.password = b.new;
  return { ok: true };
}
