import { postJson, putJson } from "@/api/client.ts";
import { firewallQuery, firewallRulesetQuery } from "@/api/queries.ts";
import type {
  FirewallPolicy,
  FirewallPortForward,
  FirewallState,
  FirewallTrafficRule,
} from "@/api/types.ts";
import { FormCheckbox, FormRow, FormSwitch, Savebar } from "@/components/form.tsx";
import { KeyValues, PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge, ZoneBadge } from "@/components/status.tsx";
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
import { FileText, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Tab = "general" | "port_forwards" | "traffic_rules" | "nat_rules" | "custom_rules";

const POLICIES: FirewallPolicy[] = ["accept", "reject", "drop"];

function PolicySelect(props: {
  id?: string;
  ariaLabel?: string;
  value: FirewallPolicy;
  onChange: (v: FirewallPolicy) => void;
  className?: string;
}) {
  return (
    <Select value={props.value} onValueChange={(v) => props.onChange(v as FirewallPolicy)}>
      <SelectTrigger id={props.id} aria-label={props.ariaLabel} className={props.className ?? "w-28"}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {POLICIES.map((p) => (
          <SelectItem key={p} value={p}>
            {p}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function FirewallPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(firewallQuery);
  const rulesetQuery = useQuery(firewallRulesetQuery);

  const [tab, setTab] = useState<Tab>("general");
  const [draft, setDraft] = useState<FirewallState | null>(null);
  const [dirty, setDirty] = useState(false);
  const [rulesetOpen, setRulesetOpen] = useState(false);

  const [ruleEdit, setRuleEdit] = useState<FirewallTrafficRule | null>(null);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [fwdEdit, setFwdEdit] = useState<FirewallPortForward | null>(null);
  const [fwdOpen, setFwdOpen] = useState(false);

  const updateDraft = (fn: (prev: FirewallState) => FirewallState) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: FirewallState) => putJson<FirewallState>("/firewall", state),
    onSuccess: (res) => {
      qc.setQueryData(firewallQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: FirewallState) => postJson<FirewallState>("/firewall/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(firewallQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<FirewallState>("/firewall/reset"),
    onSuccess: (res) => {
      qc.setQueryData(firewallQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  return (
    <>
      <PageHeader
        title={t("firewall.title")}
        subtitle={t("firewall.subtitle")}
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setRulesetOpen(true);
              void rulesetQuery.refetch();
            }}
          >
            <FileText />
            {t("firewall.view_ruleset")}
          </Button>
        }
      />

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;

          return (
            <>
              <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
                <TabsList className="h-auto flex-wrap justify-start">
                  <TabsTrigger value="general">{t("firewall.tab.general")}</TabsTrigger>
                  <TabsTrigger value="port_forwards">{t("firewall.tab.port_forwards")}</TabsTrigger>
                  <TabsTrigger value="traffic_rules">{t("firewall.tab.traffic_rules")}</TabsTrigger>
                  <TabsTrigger value="nat_rules">{t("firewall.tab.nat_rules")}</TabsTrigger>
                  <TabsTrigger value="custom_rules">{t("firewall.tab.custom_rules")}</TabsTrigger>
                </TabsList>
              </Tabs>

              {tab === "general" && (
                <>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(440px,100%),1fr))] gap-4">
                    <Section title={t("firewall.defaults.title")}>
                      <FormRow label={t("firewall.defaults.syn_flood")}>
                        <FormCheckbox
                          id="fw-syn-flood"
                          checked={s.defaults.syn_flood}
                          onChange={(v) => updateDraft((p) => ({ ...p, defaults: { ...p.defaults, syn_flood: v } }))}
                          label={t("common.enable")}
                        />
                      </FormRow>
                      <FormRow label={t("firewall.defaults.drop_invalid")}>
                        <FormCheckbox
                          id="fw-drop-invalid"
                          checked={s.defaults.drop_invalid}
                          onChange={(v) => updateDraft((p) => ({ ...p, defaults: { ...p.defaults, drop_invalid: v } }))}
                          label={t("common.enable")}
                        />
                      </FormRow>
                      <FormRow label={t("firewall.col.input")} htmlFor="fw-def-input">
                        <PolicySelect
                          id="fw-def-input"
                          value={s.defaults.input}
                          onChange={(v) => updateDraft((p) => ({ ...p, defaults: { ...p.defaults, input: v } }))}
                          className="w-40"
                        />
                      </FormRow>
                      <FormRow label={t("firewall.col.output")} htmlFor="fw-def-output">
                        <PolicySelect
                          id="fw-def-output"
                          value={s.defaults.output}
                          onChange={(v) => updateDraft((p) => ({ ...p, defaults: { ...p.defaults, output: v } }))}
                          className="w-40"
                        />
                      </FormRow>
                      <FormRow label={t("firewall.col.forward")} htmlFor="fw-def-forward">
                        <PolicySelect
                          id="fw-def-forward"
                          value={s.defaults.forward}
                          onChange={(v) => updateDraft((p) => ({ ...p, defaults: { ...p.defaults, forward: v } }))}
                          className="w-40"
                        />
                      </FormRow>
                      <FormRow
                        label={t("firewall.defaults.backend")}
                        htmlFor="fw-def-backend"
                        hint={t("firewall.defaults.backend_hint")}
                      >
                        <Select
                          value={s.defaults.backend}
                          onValueChange={(v) => updateDraft((p) => ({ ...p, defaults: { ...p.defaults, backend: v } }))}
                        >
                          <SelectTrigger id="fw-def-backend" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="nftables (table inet lanfold)">nftables (table inet lanfold)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FormRow>
                    </Section>

                    <Section title={t("firewall.status.title")}>
                      <KeyValues
                        rows={[
                          [
                            "nftables",
                            <StatusBadge health={s.status.nftables_active ? "ok" : "bad"}>
                              {s.status.nftables_active ? "active" : "inactive"}
                            </StatusBadge>,
                          ],
                          [t("firewall.status.total_rules"), String(s.status.total_rules)],
                          [t("firewall.status.dropped_today"), s.status.dropped_today.toLocaleString()],
                          [t("firewall.status.conntrack"), `${s.status.conntrack_used} / ${s.status.conntrack_max}`],
                          [
                            t("firewall.status.docker_forward"),
                            <StatusBadge health="warn">{s.status.docker_forward_policy}</StatusBadge>,
                          ],
                        ]}
                      />
                    </Section>
                  </div>

                  <Section title={t("firewall.zones.title")} desc={t("firewall.zones.desc")} flush>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-[22%]">{t("firewall.zones.col_zone")}</TableHead>
                          <TableHead className="w-[12%]">{t("firewall.col.input")}</TableHead>
                          <TableHead className="w-[12%]">{t("firewall.col.output")}</TableHead>
                          <TableHead className="w-[12%]">{t("firewall.col.forward")}</TableHead>
                          <TableHead className="w-[8%]">{t("firewall.zones.col_masq")}</TableHead>
                          <TableHead className="w-[8%]">{t("firewall.zones.col_mss")}</TableHead>
                          <TableHead className="w-[16%]">{t("firewall.zones.col_covered")}</TableHead>
                          <TableHead className="w-[10%] text-right">
                            <span className="sr-only">{t("common.actions")}</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {s.zones.map((z) => (
                          <TableRow key={z.id}>
                            <TableCell>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <ZoneBadge zone={z.name} />
                                <span className="text-muted-foreground">⇒</span>
                                {z.forwardings.map((f) =>
                                  f === "REJECT" ? (
                                    <Badge key={f} variant="outline">
                                      REJECT
                                    </Badge>
                                  ) : (
                                    <ZoneBadge key={f} zone={f} />
                                  ),
                                )}
                              </div>
                            </TableCell>
                            <TableCell>
                              <PolicySelect
                                ariaLabel={`${z.name} input`}
                                value={z.input}
                                onChange={(v) =>
                                  updateDraft((p) => ({
                                    ...p,
                                    zones: p.zones.map((x) => (x.id === z.id ? { ...x, input: v } : x)),
                                  }))
                                }
                              />
                            </TableCell>
                            <TableCell>
                              <PolicySelect
                                ariaLabel={`${z.name} output`}
                                value={z.output}
                                onChange={(v) =>
                                  updateDraft((p) => ({
                                    ...p,
                                    zones: p.zones.map((x) => (x.id === z.id ? { ...x, output: v } : x)),
                                  }))
                                }
                              />
                            </TableCell>
                            <TableCell>
                              <PolicySelect
                                ariaLabel={`${z.name} forward`}
                                value={z.forward}
                                onChange={(v) =>
                                  updateDraft((p) => ({
                                    ...p,
                                    zones: p.zones.map((x) => (x.id === z.id ? { ...x, forward: v } : x)),
                                  }))
                                }
                              />
                            </TableCell>
                            <TableCell>
                              <FormCheckbox
                                id={`masq-${z.id}`}
                                checked={z.masquerading}
                                onChange={(v) =>
                                  updateDraft((p) => ({
                                    ...p,
                                    zones: p.zones.map((x) => (x.id === z.id ? { ...x, masquerading: v } : x)),
                                  }))
                                }
                                label="masquerading"
                                srOnlyLabel
                              />
                            </TableCell>
                            <TableCell>
                              <FormCheckbox
                                id={`mss-${z.id}`}
                                checked={z.mss_clamping}
                                onChange={(v) =>
                                  updateDraft((p) => ({
                                    ...p,
                                    zones: p.zones.map((x) => (x.id === z.id ? { ...x, mss_clamping: v } : x)),
                                  }))
                                }
                                label="MSS clamping"
                                srOnlyLabel
                              />
                            </TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">{z.covered}</TableCell>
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
                                    zones: p.zones.filter((x) => x.id !== z.id),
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
                  </Section>
                </>
              )}

              {(tab === "general" || tab === "traffic_rules") && (
                <Section
                  title={t("firewall.tab.traffic_rules")}
                  flush
                  actions={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setRuleEdit(null);
                        setRuleOpen(true);
                      }}
                    >
                      <Plus />
                      {t("firewall.add_rule")}
                    </Button>
                  }
                >
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[22%]">{t("firewall.col.name")}</TableHead>
                        <TableHead className="w-[40%]">{t("firewall.col.match")}</TableHead>
                        <TableHead className="w-[12%]">{t("firewall.col.action")}</TableHead>
                        <TableHead className="w-[8%]">{t("firewall.col.enabled")}</TableHead>
                        <TableHead className="w-[18%] text-right">
                          <span className="sr-only">{t("common.actions")}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.traffic_rules.map((r) => (
                        <TableRow key={r.id}>
                          <TableCell className="font-medium">{r.name}</TableCell>
                          <TableCell className="text-[13px]">{r.match}</TableCell>
                          <TableCell>
                            <StatusBadge health={r.action === "accept" ? "ok" : "bad"}>{r.action}</StatusBadge>
                          </TableCell>
                          <TableCell>
                            <FormSwitch
                              checked={r.enabled}
                              label={r.name}
                              onChange={(v) =>
                                updateDraft((p) => ({
                                  ...p,
                                  traffic_rules: p.traffic_rules.map((x) => (x.id === r.id ? { ...x, enabled: v } : x)),
                                }))
                              }
                            />
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                aria-label={t("common.edit")}
                                onClick={() => {
                                  setRuleEdit(r);
                                  setRuleOpen(true);
                                }}
                              >
                                <Pencil />
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                className="border-danger-border text-danger-foreground hover:bg-danger-background"
                                aria-label={t("common.delete")}
                                onClick={() =>
                                  updateDraft((p) => ({
                                    ...p,
                                    traffic_rules: p.traffic_rules.filter((x) => x.id !== r.id),
                                  }))
                                }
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
              )}

              {(tab === "general" || tab === "port_forwards") && (
                <Section
                  title={t("firewall.tab.port_forwards")}
                  flush
                  actions={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setFwdEdit(null);
                        setFwdOpen(true);
                      }}
                    >
                      <Plus />
                      {t("common.add")}
                    </Button>
                  }
                >
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[20%]">{t("firewall.col.name")}</TableHead>
                        <TableHead className="w-[34%]">{t("firewall.col.match")}</TableHead>
                        <TableHead className="w-[26%]">{t("firewall.col.forward_to")}</TableHead>
                        <TableHead className="w-[8%]">{t("firewall.col.enabled")}</TableHead>
                        <TableHead className="w-[12%] text-right">
                          <span className="sr-only">{t("common.actions")}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.port_forwards.map((pf) => (
                        <TableRow key={pf.id}>
                          <TableCell className="font-medium">{pf.name}</TableCell>
                          <TableCell className="text-[13px]">{pf.match}</TableCell>
                          <TableCell className="font-mono text-[13px]">{pf.target}</TableCell>
                          <TableCell>
                            <FormSwitch
                              checked={pf.enabled}
                              label={pf.name}
                              onChange={(v) =>
                                updateDraft((p) => ({
                                  ...p,
                                  port_forwards: p.port_forwards.map((x) => (x.id === pf.id ? { ...x, enabled: v } : x)),
                                }))
                              }
                            />
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                aria-label={t("common.edit")}
                                onClick={() => {
                                  setFwdEdit(pf);
                                  setFwdOpen(true);
                                }}
                              >
                                <Pencil />
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                className="border-danger-border text-danger-foreground hover:bg-danger-background"
                                aria-label={t("common.delete")}
                                onClick={() =>
                                  updateDraft((p) => ({
                                    ...p,
                                    port_forwards: p.port_forwards.filter((x) => x.id !== pf.id),
                                  }))
                                }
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
              )}

              {tab === "nat_rules" && (
                <Section title={t("firewall.tab.nat_rules")} flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("firewall.col.name")}</TableHead>
                        <TableHead>{t("firewall.col.outbound_zone")}</TableHead>
                        <TableHead>{t("firewall.col.source")}</TableHead>
                        <TableHead>{t("firewall.col.target")}</TableHead>
                        <TableHead>{t("firewall.col.enabled")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.nat_rules.map((nr) => (
                        <TableRow key={nr.id}>
                          <TableCell className="font-medium">{nr.name}</TableCell>
                          <TableCell>
                            <Badge variant="outline">{nr.outbound_zone}</Badge>
                          </TableCell>
                          <TableCell className="font-mono text-[13px]">{nr.source}</TableCell>
                          <TableCell className="font-mono text-[13px]">{nr.target}</TableCell>
                          <TableCell>
                            <FormSwitch
                              checked={nr.enabled}
                              label={nr.name}
                              onChange={(v) =>
                                updateDraft((p) => ({
                                  ...p,
                                  nat_rules: p.nat_rules.map((x) => (x.id === nr.id ? { ...x, enabled: v } : x)),
                                }))
                              }
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>
              )}

              {tab === "custom_rules" && (
                <Section title={t("firewall.tab.custom_rules")} desc={t("firewall.custom.desc")}>
                  <div className="py-2">
                    <Textarea
                      value={s.custom_rules}
                      onChange={(e) => updateDraft((p) => ({ ...p, custom_rules: e.target.value }))}
                      rows={10}
                      className="font-mono text-[13px]"
                    />
                  </div>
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

              <Dialog open={rulesetOpen} onOpenChange={setRulesetOpen}>
                <DialogContent className="max-w-2xl">
                  <DialogHeader>
                    <DialogTitle>{t("firewall.ruleset_title")}</DialogTitle>
                  </DialogHeader>
                  <pre className="max-h-[60vh] overflow-auto rounded-lg border bg-muted/40 p-4 font-mono text-xs leading-relaxed">
                    {rulesetQuery.data?.ruleset ?? t("state.loading")}
                  </pre>
                </DialogContent>
              </Dialog>

              <TrafficRuleDialog
                open={ruleOpen}
                onOpenChange={setRuleOpen}
                initial={ruleEdit}
                onSave={(item) => {
                  updateDraft((p) => {
                    const exists = p.traffic_rules.some((x) => x.id === item.id);
                    return {
                      ...p,
                      traffic_rules: exists
                        ? p.traffic_rules.map((x) => (x.id === item.id ? item : x))
                        : [...p.traffic_rules, item],
                    };
                  });
                }}
              />

              <PortForwardDialog
                open={fwdOpen}
                onOpenChange={setFwdOpen}
                initial={fwdEdit}
                onSave={(item) => {
                  updateDraft((p) => {
                    const exists = p.port_forwards.some((x) => x.id === item.id);
                    return {
                      ...p,
                      port_forwards: exists
                        ? p.port_forwards.map((x) => (x.id === item.id ? item : x))
                        : [...p.port_forwards, item],
                    };
                  });
                }}
              />
            </>
          );
        }}
      </QueryState>
    </>
  );
}

function TrafficRuleDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: FirewallTrafficRule | null;
  onSave: (item: FirewallTrafficRule) => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? (
        <TrafficRuleDialogBody
          key={props.initial?.id ?? "new"}
          onOpenChange={props.onOpenChange}
          initial={props.initial}
          onSave={props.onSave}
        />
      ) : null}
    </Dialog>
  );
}

function TrafficRuleDialogBody(props: {
  onOpenChange: (open: boolean) => void;
  initial: FirewallTrafficRule | null;
  onSave: (item: FirewallTrafficRule) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(props.initial?.name ?? "");
  const [match, setMatch] = useState(props.initial?.match ?? "");
  const [action, setAction] = useState<FirewallPolicy>(props.initial?.action ?? "accept");

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{props.initial ? t("firewall.rule.edit_title") : t("firewall.rule.add_title")}</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("firewall.col.name")}
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Allow-WireGuard" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("firewall.col.match")}
          <Input value={match} onChange={(e) => setMatch(e.target.value)} placeholder="UDP wan → Pi:51820" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("firewall.col.action")}
          <PolicySelect value={action} onChange={setAction} className="w-full" />
        </label>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          disabled={!name.trim() || !match.trim()}
          onClick={() => {
            props.onSave({
              id: props.initial?.id ?? `tr-${Date.now()}`,
              name: name.trim(),
              match: match.trim(),
              action,
              enabled: props.initial?.enabled ?? true,
            });
            props.onOpenChange(false);
          }}
        >
          {t("savebar.save")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function PortForwardDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: FirewallPortForward | null;
  onSave: (item: FirewallPortForward) => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? (
        <PortForwardDialogBody
          key={props.initial?.id ?? "new"}
          onOpenChange={props.onOpenChange}
          initial={props.initial}
          onSave={props.onSave}
        />
      ) : null}
    </Dialog>
  );
}

function PortForwardDialogBody(props: {
  onOpenChange: (open: boolean) => void;
  initial: FirewallPortForward | null;
  onSave: (item: FirewallPortForward) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(props.initial?.name ?? "");
  const [match, setMatch] = useState(props.initial?.match ?? "");
  const [target, setTarget] = useState(props.initial?.target ?? "");

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{props.initial ? t("firewall.forward.edit_title") : t("firewall.forward.add_title")}</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("firewall.col.name")}
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="nas-web" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("firewall.col.match")}
          <Input value={match} onChange={(e) => setMatch(e.target.value)} placeholder="TCP tailscale:8443" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("firewall.col.forward_to")}
          <Input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="10.0.0.20:443" className="font-mono" />
        </label>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          disabled={!name.trim() || !match.trim() || !target.trim()}
          onClick={() => {
            props.onSave({
              id: props.initial?.id ?? `pf-${Date.now()}`,
              name: name.trim(),
              match: match.trim(),
              target: target.trim(),
              enabled: props.initial?.enabled ?? true,
            });
            props.onOpenChange(false);
          }}
        >
          {t("savebar.save")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
