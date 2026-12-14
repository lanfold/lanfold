import { ApiFailure, deleteJson, postJson, putJson } from "@/api/client.ts";
import { usersQuery } from "@/api/queries.ts";
import type { NewUserBody, Permission, Role, UserSummary, UsersView } from "@/api/types.ts";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { useI18n, type MessageKey } from "@/i18n/index.tsx";
import { formatDateTime } from "@/lib/format.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, KeyRound, Minus, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const ROLES: Role[] = ["admin", "operator", "viewer"];
const PERMISSIONS: Permission[] = ["view", "firewall_write", "network_write", "users_manage"];
const MIN_PASSWORD = 8;

const roleKey = (r: Role): MessageKey => `users.role.${r}`;
const permKey = (p: Permission): MessageKey => `users.perm.${p}`;

export function UsersPage() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(usersQuery);
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<UserSummary | null>(null);
  const [removing, setRemoving] = useState<UserSummary | null>(null);
  const { tDynamic } = useI18n();

  const fail = (e: unknown) => {
    if (e instanceof ApiFailure && e.body) {
      toast.error(tDynamic(e.body.message_key, e.body.params), e.body.detail ? { description: e.body.detail } : {});
    } else {
      toast.error(t("error.network"));
    }
  };
  const done = (view: UsersView, message: MessageKey) => {
    qc.setQueryData(usersQuery.queryKey, view);
    toast.success(t(message));
  };

  const setRole = useMutation({
    mutationFn: (a: { name: string; role: Role }) => putJson<UsersView>(`/users/${encodeURIComponent(a.name)}`, { role: a.role }),
    onSuccess: (v) => done(v, "users.changed"),
    onError: fail,
  });

  return (
    <>
      <PageHeader
        title={t("nav.users")}
        subtitle={t("users.subtitle")}
        actions={
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus />
            {t("users.addUser")}
          </Button>
        }
      />
      <QueryState query={query}>
        {(view) => (
          <div className="flex flex-col gap-4">
            <Section title={t("users.usersTable")} flush>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("users.colUsername")}</TableHead>
                    <TableHead>{t("users.colRole")}</TableHead>
                    <TableHead>{t("users.colLastLogin")}</TableHead>
                    <TableHead className="text-right">
                      <span className="sr-only">{t("common.actions")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {view.users.map((u) => (
                    <TableRow key={u.name} data-testid={`user-${u.name}`}>
                      <TableCell className="font-medium">
                        {u.name}
                        {u.is_self ? (
                          <Badge variant="outline" className="ml-2">
                            {t("users.you")}
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Select value={u.role} disabled={u.is_self || setRole.isPending} onValueChange={(role) => setRole.mutate({ name: u.name, role: role as Role })}>
                          <SelectTrigger aria-label={`${t("users.colRole")} ${u.name}`} className="w-40">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {ROLES.map((r) => (
                              <SelectItem key={r} value={r}>
                                {t(roleKey(r))}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{u.last_login ? formatDateTime(u.last_login, lang) : t("users.never")}</TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex gap-1">
                          <Button type="button" variant="outline" size="icon-sm" aria-label={t("users.resetPasswordFor", { name: u.name })} onClick={() => setResetting(u)}>
                            <KeyRound />
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-sm"
                            disabled={u.is_self}
                            aria-label={t("users.removeUser", { name: u.name })}
                            onClick={() => setRemoving(u)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>

            <Section title={t("users.rolesMatrix")} desc={t("users.rolesNote")} flush>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("users.colPermission")}</TableHead>
                    {view.roles.map((r) => (
                      <TableHead key={r.role} className="text-center">
                        {t(roleKey(r.role))}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {PERMISSIONS.map((p) => (
                    <TableRow key={p}>
                      <TableCell>{t(permKey(p))}</TableCell>
                      {view.roles.map((r) => {
                        const allowed = r.permissions.includes(p);
                        return (
                          <TableCell key={r.role} className="text-center" data-testid={`perm-${r.role}-${p}`}>
                            {allowed ? <Check className="mx-auto size-4" aria-label={t("users.allowed")} /> : <Minus className="mx-auto size-4 text-muted-foreground" aria-label={t("users.notAllowed")} />}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
          </div>
        )}
      </QueryState>

      {adding ? <AddUserDialog onClose={() => setAdding(false)} onDone={(v) => done(v, "users.added")} onError={fail} /> : null}
      {resetting ? <ResetDialog user={resetting} onClose={() => setResetting(null)} onDone={(v) => done(v, "users.passwordReset")} onError={fail} /> : null}
      {removing ? <RemoveDialog user={removing} onClose={() => setRemoving(null)} onDone={(v) => done(v, "users.removed")} onError={fail} /> : null}
    </>
  );
}

interface DialogProps {
  onClose: () => void;
  onDone: (v: UsersView) => void;
  onError: (e: unknown) => void;
}

/** Password and repeat-password fields; `valid` says whether the pair can be submitted. */
function usePasswordPair() {
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  return { password, setPassword, repeat, setRepeat, valid: password.length >= MIN_PASSWORD && password === repeat, mismatch: repeat !== "" && password !== repeat };
}

function PasswordFields(props: { pair: ReturnType<typeof usePasswordPair>; idPrefix: string }) {
  const { t } = useI18n();
  const { pair } = props;
  return (
    <>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("users.password")}
        <Input id={`${props.idPrefix}-password`} type="password" autoComplete="new-password" value={pair.password} onChange={(e) => pair.setPassword(e.target.value)} aria-describedby={`${props.idPrefix}-hint`} />
        <span id={`${props.idPrefix}-hint`} className="text-xs font-normal text-muted-foreground">
          {t("users.passwordHint")}
        </span>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("users.passwordRepeat")}
        <Input id={`${props.idPrefix}-repeat`} type="password" autoComplete="new-password" value={pair.repeat} onChange={(e) => pair.setRepeat(e.target.value)} aria-invalid={pair.mismatch} />
        {pair.mismatch ? <span className="text-xs font-normal text-destructive">{t("users.passwordMismatch")}</span> : null}
      </label>
    </>
  );
}

function AddUserDialog(props: DialogProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const pair = usePasswordPair();
  const nameOk = /^[A-Za-z0-9._@-]{1,64}$/.test(name);
  const create = useMutation({
    mutationFn: (body: NewUserBody) => postJson<UsersView>("/users", body),
    onSuccess: (v) => {
      props.onDone(v);
      props.onClose();
    },
    onError: props.onError,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("users.addUser")}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("users.colUsername")}
            <Input id="new-user-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" aria-invalid={name !== "" && !nameOk} aria-describedby="new-user-name-hint" />
            <span id="new-user-name-hint" className="text-xs font-normal text-muted-foreground">
              {t("users.nameHint")}
            </span>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("users.colRole")}
            <Select value={role} onValueChange={(v) => setRole(v as Role)}>
              <SelectTrigger id="new-user-role" aria-label={t("users.colRole")} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {t(roleKey(r))}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <PasswordFields pair={pair} idPrefix="new-user" />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={!nameOk || !pair.valid || create.isPending} onClick={() => create.mutate({ name, role, password: pair.password })}>
            {t("users.addUser")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResetDialog(props: DialogProps & { user: UserSummary }) {
  const { t } = useI18n();
  const pair = usePasswordPair();
  const reset = useMutation({
    mutationFn: () => putJson<UsersView>(`/users/${encodeURIComponent(props.user.name)}`, { password: pair.password }),
    onSuccess: (v) => {
      props.onDone(v);
      props.onClose();
    },
    onError: props.onError,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("users.resetPasswordFor", { name: props.user.name })}</DialogTitle>
          <DialogDescription>{t("users.resetPasswordDesc", { name: props.user.name })}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <PasswordFields pair={pair} idPrefix="reset" />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={!pair.valid || reset.isPending} onClick={() => reset.mutate()}>
            {t("users.resetPassword")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog(props: DialogProps & { user: UserSummary }) {
  const { t } = useI18n();
  const remove = useMutation({
    mutationFn: () => deleteJson<UsersView>(`/users/${encodeURIComponent(props.user.name)}`),
    onSuccess: (v) => {
      props.onDone(v);
      props.onClose();
    },
    onError: props.onError,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("users.removeTitle", { name: props.user.name })}</DialogTitle>
          <DialogDescription>{t("users.removeDesc", { name: props.user.name })}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t("users.remove")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
