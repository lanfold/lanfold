import { postJson, putJson } from "@/api/client.ts";
import { adminQuery } from "@/api/queries.ts";
import type { AdminState } from "@/api/types.ts";
import { FormCheckbox, FormRow, Savebar, StringListInput } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Tab = "password" | "ssh" | "keys" | "panel" | "sessions";

export function AdminPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(adminQuery);
  const [tab, setTab] = useState<Tab>("password");
  const [draft, setDraft] = useState<AdminState | null>(null);
  const [dirty, setDirty] = useState(false);

  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [newKey, setNewKey] = useState("");

  const updateDraft = (fn: (prev: AdminState) => AdminState) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: AdminState) => putJson<AdminState>("/system/admin", state),
    onSuccess: (res) => {
      qc.setQueryData(adminQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: AdminState) => postJson<AdminState>("/system/admin/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(adminQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<AdminState>("/system/admin/reset"),
    onSuccess: (res) => {
      qc.setQueryData(adminQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  const showAll = tab === "password";

  return (
    <>
      <PageHeader title="Administration" subtitle={t("admin.subtitle")} />

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="password">Router password</TabsTrigger>
          <TabsTrigger value="ssh">SSH access</TabsTrigger>
          <TabsTrigger value="keys">SSH keys</TabsTrigger>
          <TabsTrigger value="panel">Panel access</TabsTrigger>
          <TabsTrigger value="sessions">Sessions</TabsTrigger>
        </TabsList>
      </Tabs>

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;

          return (
            <>
              {(showAll || tab === "ssh") && (
                <div className={showAll ? "grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4" : "flex flex-col gap-4"}>
                  {showAll && (
                    <Section title={t("admin.pw.title")}>
                      <FormRow label={t("admin.pw.old")} htmlFor="adm-old">
                        <Input
                          id="adm-old"
                          type="password"
                          value={oldPw}
                          onChange={(e) => setOldPw(e.target.value)}
                          className="w-80 max-w-full"
                        />
                      </FormRow>
                      <FormRow label={t("admin.pw.new")} htmlFor="adm-new" hint={t("admin.pw.min8")}>
                        <Input
                          id="adm-new"
                          type="password"
                          value={newPw}
                          onChange={(e) => setNewPw(e.target.value)}
                          className="w-80 max-w-full"
                        />
                      </FormRow>
                      <FormRow label={t("admin.pw.confirm")} htmlFor="adm-cf">
                        <Input
                          id="adm-cf"
                          type="password"
                          value={confirmPw}
                          onChange={(e) => setConfirmPw(e.target.value)}
                          className="w-80 max-w-full"
                        />
                      </FormRow>
                      <FormRow label="" hint={t("admin.pw.logout_hint")}>
                        <Button
                          type="button"
                          size="sm"
                          className="w-fit"
                          disabled={!oldPw || newPw.length < 8 || newPw !== confirmPw}
                          onClick={() => {
                            setOldPw("");
                            setNewPw("");
                            setConfirmPw("");
                            toast.success(t("admin.pw.changed"));
                          }}
                        >
                          {t("admin.pw.submit")}
                        </Button>
                      </FormRow>
                    </Section>
                  )}

                  <Section title="SSH access" desc="openssh-server">
                    <FormRow label={t("admin.ssh.enable")}>
                      <FormCheckbox
                        id="adm-ssh-en"
                        checked={s.ssh.enabled}
                        onChange={(v) => updateDraft((p) => ({ ...p, ssh: { ...p.ssh, enabled: v } }))}
                        label={t("common.enable")}
                      />
                    </FormRow>
                    <FormRow label="Port" htmlFor="adm-ssh-port">
                      <Input
                        id="adm-ssh-port"
                        type="number"
                        value={s.ssh.port}
                        onChange={(e) => updateDraft((p) => ({ ...p, ssh: { ...p.ssh, port: Number(e.target.value) || 22 } }))}
                        className="w-24 font-mono text-[13px]"
                      />
                    </FormRow>
                    <FormRow label={t("admin.ssh.ifaces")}>
                      <div className="flex flex-wrap gap-4 pt-1.5">
                        <FormCheckbox
                          id="adm-if-lan"
                          checked={s.ssh.ifaces.lan}
                          onChange={(v) =>
                            updateDraft((p) => ({ ...p, ssh: { ...p.ssh, ifaces: { ...p.ssh.ifaces, lan: v } } }))
                          }
                          label="lan"
                        />
                        <FormCheckbox
                          id="adm-if-ts"
                          checked={s.ssh.ifaces.tailscale}
                          onChange={(v) =>
                            updateDraft((p) => ({ ...p, ssh: { ...p.ssh, ifaces: { ...p.ssh.ifaces, tailscale: v } } }))
                          }
                          label="tailscale"
                        />
                        <FormCheckbox
                          id="adm-if-wan"
                          checked={s.ssh.ifaces.wan}
                          onChange={(v) =>
                            updateDraft((p) => ({ ...p, ssh: { ...p.ssh, ifaces: { ...p.ssh.ifaces, wan: v } } }))
                          }
                          label="uplink (WAN)"
                        />
                      </div>
                    </FormRow>
                    <FormRow label="Password authentication" hint={t("admin.ssh.key_only")}>
                      <FormCheckbox
                        id="adm-ssh-pw"
                        checked={s.ssh.password_auth}
                        onChange={(v) => updateDraft((p) => ({ ...p, ssh: { ...p.ssh, password_auth: v } }))}
                        label={t("common.enable")}
                      />
                    </FormRow>
                    <FormRow label="Root login">
                      <FormCheckbox
                        id="adm-ssh-root"
                        checked={s.ssh.root_login}
                        onChange={(v) => updateDraft((p) => ({ ...p, ssh: { ...p.ssh, root_login: v } }))}
                        label={t("common.enable")}
                      />
                    </FormRow>
                  </Section>
                </div>
              )}

              {(showAll || tab === "keys") && (
                <Section title="SSH keys" desc="~/.ssh/authorized_keys" flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[52%]">Key</TableHead>
                        <TableHead className="w-[24%]">{t("firewall.col.name")}</TableHead>
                        <TableHead className="w-[14%]">{t("admin.keys.added")}</TableHead>
                        <TableHead className="w-[10%] text-right">
                          <span className="sr-only">{t("common.actions")}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.ssh_keys.map((k) => (
                        <TableRow key={k.id}>
                          <TableCell className="font-mono text-xs text-muted-foreground">{k.key}</TableCell>
                          <TableCell>{k.name}</TableCell>
                          <TableCell>{k.added}</TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="outline"
                              size="icon-sm"
                              className="border-danger-border text-danger-foreground hover:bg-danger-background"
                              aria-label={t("common.delete")}
                              onClick={() =>
                                updateDraft((p) => ({
                                  ...p,
                                  ssh_keys: p.ssh_keys.filter((x) => x.id !== k.id),
                                }))
                              }
                            >
                              <Trash2 />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <div className="flex flex-col gap-2 border-t px-5 py-3.5">
                    <label htmlFor="adm-new-key" className="text-[13px] font-medium">
                      {t("admin.keys.add_label")}
                    </label>
                    <Textarea
                      id="adm-new-key"
                      value={newKey}
                      onChange={(e) => setNewKey(e.target.value)}
                      placeholder="ssh-ed25519 AAAA… comment"
                      rows={2}
                      className="font-mono text-[13px]"
                    />
                    <div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!newKey.trim()}
                        onClick={() => {
                          const parts = newKey.trim().split(/\s+/);
                          const name = parts[2] ?? "custom-key";
                          const preview = `${parts[0] ?? "ssh"} ${(parts[1] ?? "").slice(0, 24)}…`;
                          updateDraft((p) => ({
                            ...p,
                            ssh_keys: [...p.ssh_keys, { id: `sk-${Date.now()}`, key: preview, name, added: "Today" }],
                          }));
                          setNewKey("");
                        }}
                      >
                        <Plus />
                        {t("admin.keys.add_btn")}
                      </Button>
                    </div>
                  </div>
                </Section>
              )}

              {(showAll || tab === "panel") && (
                <Section title="Panel access" desc={t("admin.panel.desc")}>
                  <FormRow label={t("admin.panel.cidrs")} hint={t("admin.panel.cidrs_hint")}>
                    <StringListInput
                      values={s.panel_access.cidrs}
                      onChange={(v) => updateDraft((p) => ({ ...p, panel_access: { ...p.panel_access, cidrs: v } }))}
                      label={t("admin.panel.cidrs")}
                      placeholder={t("common.add_ellipsis")}
                      removeLabel={(item) => t("common.remove_item", { item })}
                      addLabel={t("common.add")}
                    />
                  </FormRow>
                  <FormRow label={t("admin.panel.port")} htmlFor="adm-p-port">
                    <Input
                      id="adm-p-port"
                      type="number"
                      value={s.panel_access.port}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          panel_access: { ...p.panel_access, port: Number(e.target.value) || 8080 },
                        }))
                      }
                      className="w-24 font-mono text-[13px]"
                    />
                  </FormRow>
                  <FormRow label="HTTPS" htmlFor="adm-p-https">
                    <Select
                      value={s.panel_access.https}
                      onValueChange={(v) =>
                        updateDraft((p) => ({
                          ...p,
                          panel_access: { ...p.panel_access, https: v as AdminState["panel_access"]["https"] },
                        }))
                      }
                    >
                      <SelectTrigger id="adm-p-https" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">Off (HTTP via LAN / Tailscale)</SelectItem>
                        <SelectItem value="self_signed">Self-signed certificate</SelectItem>
                        <SelectItem value="tailscale">Tailscale cert</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label="Session timeout" htmlFor="adm-p-to">
                    <Select
                      value={s.panel_access.timeout}
                      onValueChange={(v) =>
                        updateDraft((p) => ({
                          ...p,
                          panel_access: { ...p.panel_access, timeout: v as AdminState["panel_access"]["timeout"] },
                        }))
                      }
                    >
                      <SelectTrigger id="adm-p-to" className="w-48">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="1h">1h</SelectItem>
                        <SelectItem value="12h">12h</SelectItem>
                        <SelectItem value="7d">7d</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label={t("admin.panel.lockout")} htmlFor="adm-p-lock">
                    <Input
                      id="adm-p-lock"
                      value={s.panel_access.lockout}
                      onChange={(e) =>
                        updateDraft((p) => ({ ...p, panel_access: { ...p.panel_access, lockout: e.target.value } }))
                      }
                      className="w-48"
                    />
                  </FormRow>
                </Section>
              )}

              {(showAll || tab === "sessions") && (
                <Section title={t("admin.sessions.title")} flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>IP</TableHead>
                        <TableHead>Browser</TableHead>
                        <TableHead>{t("admin.sessions.started")}</TableHead>
                        <TableHead>{t("admin.sessions.last")}</TableHead>
                        <TableHead className="text-right">
                          <span className="sr-only">{t("common.actions")}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.sessions.map((ses) => (
                        <TableRow key={ses.id}>
                          <TableCell>
                            <span className="font-mono text-[13px]">{ses.ip}</span>{" "}
                            {ses.current ? <Badge variant="outline">{t("admin.sessions.current")}</Badge> : null}
                          </TableCell>
                          <TableCell>{ses.browser}</TableCell>
                          <TableCell>{ses.started}</TableCell>
                          <TableCell>{ses.last_seen}</TableCell>
                          <TableCell className="text-right">
                            {!ses.current ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="border-danger-border text-danger-foreground hover:bg-danger-background"
                                onClick={() =>
                                  updateDraft((p) => ({
                                    ...p,
                                    sessions: p.sessions.filter((x) => x.id !== ses.id),
                                  }))
                                }
                              >
                                Logout
                              </Button>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>
              )}

              <Savebar
                unapplied={s.unapplied}
                dirty={dirty}
                saving={saveMut.isPending}
                applying={applyMut.isPending}
                onReset={() => resetMut.mutate()}
                onSave={() => saveMut.mutate(s)}
                onSaveAndApply={() => applyMut.mutate(s)}
              />
            </>
          );
        }}
      </QueryState>
    </>
  );
}
