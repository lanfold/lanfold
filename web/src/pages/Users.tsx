import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, KeyRound, Plus, Trash2, UserPlus } from "lucide-react";
import { deleteJson, postJson, putJson } from "@/api/client.ts";
import { usersQuery } from "@/api/queries.ts";
import type { UsersState } from "@/api/types.ts";
import { QueryState } from "@/components/QueryState.tsx";
import { FormRow, FormSwitch, Savebar } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table.tsx";
import { useI18n } from "@/i18n/index.tsx";

const ROLE_MATRIX = [
  { perm: "View status & graphs", admin: true, operator: true, viewer: true },
  { perm: "Edit LAN / Wi-Fi / Firewall", admin: true, operator: true, viewer: false },
  { perm: "Run diagnostics & Terminal", admin: true, operator: true, viewer: false },
  { perm: "Manage users, tokens & Fleet", admin: true, operator: false, viewer: false },
];

export function UsersPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const q = useQuery(usersQuery);

  const [draft, setDraft] = useState<UsersState | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteUser, setInviteUser] = useState("");
  const [inviteRole, setInviteRole] = useState<"Admin" | "Operator" | "Viewer">("Operator");

  const [tokenOpen, setTokenOpen] = useState(false);
  const [tokenName, setTokenName] = useState("");
  const [tokenScope, setTokenScope] = useState("read:status");

  const s = draft ?? q.data;
  const dirty = draft !== null;

  const updateDraft = (fn: (cur: UsersState) => UsersState) => {
    setDraft((prev) => {
      const base = prev ?? q.data;
      return base ? fn(base) : prev;
    });
  };

  const saveMut = useMutation({
    mutationFn: (body: UsersState) => putJson<UsersState>("/users", body),
    onSuccess: (next) => {
      qc.setQueryData(usersQuery.queryKey, next);
      setDraft(null);
    },
  });

  const inviteMut = useMutation({
    mutationFn: (body: { username: string; role: "Admin" | "Operator" | "Viewer" }) =>
      postJson<UsersState>("/users/invite", body),
    onSuccess: (next) => {
      qc.setQueryData(usersQuery.queryKey, next);
      setInviteOpen(false);
      setInviteUser("");
    },
  });

  const deleteUserMut = useMutation({
    mutationFn: (id: string) => deleteJson<UsersState>(`/users/item/${id}`),
    onSuccess: (next) => qc.setQueryData(usersQuery.queryKey, next),
  });

  const createTokenMut = useMutation({
    mutationFn: (body: { name: string; scope: string }) =>
      postJson<UsersState>("/users/tokens", body),
    onSuccess: (next) => {
      qc.setQueryData(usersQuery.queryKey, next);
      setTokenOpen(false);
      setTokenName("");
    },
  });

  const revokeTokenMut = useMutation({
    mutationFn: (id: string) => deleteJson<UsersState>(`/users/tokens/${id}`),
    onSuccess: (next) => qc.setQueryData(usersQuery.queryKey, next),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("nav.users")}
        subtitle={t("users.subtitle")}
        actions={
          <Button size="sm" onClick={() => setInviteOpen(true)}>
            <UserPlus className="mr-1.5 h-3.5 w-3.5" />
            {t("users.inviteUser")}
          </Button>
        }
      />

      <QueryState query={q} skeleton={420}>
        {() =>
          s ? (
            <>
              <Section title={t("users.usersTable")} flush>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("users.colUsername")}</TableHead>
                      <TableHead>{t("users.colRole")}</TableHead>
                      <TableHead>{t("users.col2fa")}</TableHead>
                      <TableHead>{t("users.colLastLogin")}</TableHead>
                      <TableHead className="text-right">{t("common.actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {s.users.map((u) => (
                      <TableRow key={u.id}>
                        <TableCell className="font-mono text-sm font-medium">{u.username}</TableCell>
                        <TableCell>
                          <Badge variant={u.role === "Admin" ? "default" : "secondary"}>{u.role}</Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{u.two_factor}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{u.last_login}</TableCell>
                        <TableCell className="text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={deleteUserMut.isPending || u.username === "krisana"}
                            onClick={() => deleteUserMut.mutate(u.id)}
                            aria-label={t("common.delete")}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>

              <div className="grid gap-6 lg:grid-cols-2">
                <Section title={t("users.rolesMatrix")} flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("users.colPermission")}</TableHead>
                        <TableHead className="text-center">Admin</TableHead>
                        <TableHead className="text-center">Operator</TableHead>
                        <TableHead className="text-center">Viewer</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {ROLE_MATRIX.map((r) => (
                        <TableRow key={r.perm}>
                          <TableCell className="text-xs">{r.perm}</TableCell>
                          <TableCell className="text-center">
                            {r.admin ? <Check className="mx-auto h-3.5 w-3.5 text-emerald-500" /> : "—"}
                          </TableCell>
                          <TableCell className="text-center">
                            {r.operator ? <Check className="mx-auto h-3.5 w-3.5 text-emerald-500" /> : "—"}
                          </TableCell>
                          <TableCell className="text-center">
                            {r.viewer ? <Check className="mx-auto h-3.5 w-3.5 text-emerald-500" /> : "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>

                <Section title={t("users.loginMethods")}>
                  <div className="py-1">
                    <FormRow label={t("users.tailscaleIdentity")} hint={t("users.tailscaleIdentityHint")}>
                      <FormSwitch
                        label={t("users.tailscaleIdentity")}
                        checked={s.tailscale_identity}
                        onChange={(v) => updateDraft((cur) => ({ ...cur, tailscale_identity: v }))}
                      />
                    </FormRow>
                    <FormRow label={t("users.force2faAdmin")}>
                      <FormSwitch
                        label={t("users.force2faAdmin")}
                        checked={s.force_2fa_admin}
                        onChange={(v) => updateDraft((cur) => ({ ...cur, force_2fa_admin: v }))}
                      />
                    </FormRow>
                    <FormRow label={t("users.sessionTimeout")} htmlFor="users-session-timeout">
                      <select
                        id="users-session-timeout"
                        value={s.session_timeout}
                        onChange={(e) =>
                          updateDraft((cur) => ({ ...cur, session_timeout: e.target.value }))
                        }
                        className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                      >
                        <option value="1h">1 hour</option>
                        <option value="8h">8 hours</option>
                        <option value="24h">24 hours</option>
                        <option value="7d">7 days</option>
                      </select>
                    </FormRow>
                  </div>
                </Section>
              </div>

              <Section
                title={t("users.apiTokens")}
                flush
                actions={
                  <Button variant="outline" size="sm" onClick={() => setTokenOpen(true)}>
                    <Plus className="mr-1.5 h-3.5 w-3.5" />
                    {t("users.createToken")}
                  </Button>
                }
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("users.tokenName")}</TableHead>
                      <TableHead>{t("users.tokenScope")}</TableHead>
                      <TableHead>{t("users.tokenCreated")}</TableHead>
                      <TableHead>{t("users.tokenLastUsed")}</TableHead>
                      <TableHead className="text-right">{t("common.actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {s.tokens.map((tok) => (
                      <TableRow key={tok.id}>
                        <TableCell className="flex items-center gap-2 font-mono text-xs font-medium">
                          <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                          {tok.name}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {tok.scope}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{tok.created}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{tok.last_used}</TableCell>
                        <TableCell className="text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={revokeTokenMut.isPending}
                            onClick={() => revokeTokenMut.mutate(tok.id)}
                          >
                            {t("users.revoke")}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>

              <Savebar
                unapplied={0}
                dirty={dirty}
                saving={saveMut.isPending}
                applying={false}
                onSave={() => saveMut.mutate(s)}
                onSaveAndApply={() => saveMut.mutate(s)}
                onReset={() => setDraft(null)}
              />
            </>
          ) : null
        }
      </QueryState>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("users.inviteUser")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <FormRow label={t("users.colUsername")} htmlFor="invite-username">
              <Input
                id="invite-username"
                value={inviteUser}
                onChange={(e) => setInviteUser(e.target.value)}
                placeholder="ops-tech"
              />
            </FormRow>
            <FormRow label={t("users.colRole")} htmlFor="invite-role">
              <select
                id="invite-role"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as "Admin" | "Operator" | "Viewer")}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="Admin">Admin</option>
                <option value="Operator">Operator</option>
                <option value="Viewer">Viewer</option>
              </select>
            </FormRow>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInviteOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={!inviteUser.trim() || inviteMut.isPending}
              onClick={() => inviteMut.mutate({ username: inviteUser, role: inviteRole })}
            >
              {t("users.inviteUser")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={tokenOpen} onOpenChange={setTokenOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("users.createToken")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <FormRow label={t("users.tokenName")} htmlFor="token-name">
              <Input
                id="token-name"
                value={tokenName}
                onChange={(e) => setTokenName(e.target.value)}
                placeholder="prometheus-exporter"
              />
            </FormRow>
            <FormRow label={t("users.tokenScope")} htmlFor="token-scope">
              <Input
                id="token-scope"
                value={tokenScope}
                onChange={(e) => setTokenScope(e.target.value)}
              />
            </FormRow>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTokenOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={!tokenName.trim() || createTokenMut.isPending}
              onClick={() => createTokenMut.mutate({ name: tokenName, scope: tokenScope })}
            >
              {t("users.createToken")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
