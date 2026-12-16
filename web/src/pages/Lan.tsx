import { dhcpLeasesQuery, sessionQuery } from "@/api/queries.ts";
import type { DhcpConfig, DhcpScope, DnsSettings } from "@/api/types.ts";
import { FormCheckbox, FormRow } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatDuration } from "@/lib/format.ts";
import { useQuery } from "@tanstack/react-query";
import { Info, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useChanges } from "./changes.tsx";

type Tab = "scopes" | "static" | "dns" | "resolv" | "advanced" | "active";

const words = (s: string) => s.split(/[\s,]+/).filter(Boolean);
const EMPTY: DhcpConfig = { scopes: [], static_leases: [], records: [], dns: { forwarders: [], domain_needed: true, rebind_protection: true } };

/** One row of inputs followed by an Add button; the parent decides what a filled row means. */
function AddRow(props: { fields: { id: string; label: string; value: string; set: (v: string) => void; className?: string }[]; ok: boolean; busy: boolean; onAdd: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-end gap-2 px-5 py-4">
      {props.fields.map((f) => (
        <div key={f.id} className="flex flex-col gap-1">
          <label htmlFor={f.id} className="text-xs text-muted-foreground">
            {f.label}
          </label>
          <Input id={f.id} className={f.className ?? "w-40 font-mono"} value={f.value} onChange={(e) => f.set(e.target.value)} />
        </div>
      ))}
      <Button type="button" size="sm" disabled={!props.ok || props.busy} onClick={props.onAdd}>
        {t("common.add")}
      </Button>
    </div>
  );
}

function Remove(props: { label: string; disabled: boolean; onClick: () => void }) {
  const { t } = useI18n();
  return (
    <Button type="button" size="icon" variant="ghost" disabled={props.disabled} aria-label={t("common.remove_item", { item: props.label })} onClick={props.onClick}>
      <Trash2 />
    </Button>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="px-5 py-6 text-sm text-muted-foreground">{children}</p>;

export function LanPage() {
  const { t, lang } = useI18n();
  const session = useQuery(sessionQuery);
  const flow = useChanges<DhcpConfig>("dhcp", session.data?.user.role === "admin");
  const leases = useQuery(dhcpLeasesQuery);
  const [tab, setTab] = useState<Tab>("scopes");

  const cfg: DhcpConfig = (flow.view?.pending ?? flow.view?.current) ?? EMPTY;
  const edit = flow.canEdit;
  // The failure is already shown as a toast; the caller only needs to know whether to clear its inputs.
  const put = (next: Partial<DhcpConfig>) => flow.save({ ...cfg, ...next }).then(() => true, () => false);

  // New scope
  const [sc, setSc] = useState({ interface: "", start: "", end: "", minutes: "720", router: "", dns: "" });
  // New static lease, new record
  const [sl, setSl] = useState({ mac: "", ip: "", hostname: "" });
  const [rec, setRec] = useState({ name: "", ip: "" });
  // DNS settings
  const [fw, setFw] = useState<string | null>(null);
  const [domain, setDomain] = useState<string | null>(null);
  // Resolv & hosts files, advanced numbers: null while untouched.
  const [resolv, setResolv] = useState<string | null>(null);
  const [hosts, setHosts] = useState<string | null>(null);
  const [maxLeases, setMaxLeases] = useState<string | null>(null);
  const [cache, setCache] = useState<string | null>(null);

  const dns: DnsSettings = cfg.dns;
  const saveDns = (patch: Partial<DnsSettings>) => put({ dns: { ...dns, ...patch } });

  return (
    <>
      <PageHeader title={t("lan.title")} subtitle={t("lan.subtitle")} />
      {flow.bar}
      {flow.available ? null : (
        <Alert>
          <Info />
          <AlertDescription>{t("lan.unavailable")}</AlertDescription>
        </Alert>
      )}
      {flow.available && !flow.canEdit ? (
        <Alert>
          <Info />
          <AlertDescription>{t("lan.read_only")}</AlertDescription>
        </Alert>
      ) : null}
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="scopes">{t("lan.tab.scopes")}</TabsTrigger>
          <TabsTrigger value="static">{t("lan.tab.static")}</TabsTrigger>
          <TabsTrigger value="dns">{t("lan.tab.dns")}</TabsTrigger>
          <TabsTrigger value="resolv">{t("lan.tab.resolv")}</TabsTrigger>
          <TabsTrigger value="advanced">{t("lan.tab.advanced")}</TabsTrigger>
          <TabsTrigger value="active">{t("lan.tab.active")}</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "scopes" && (
        <Section title={t("lan.scope.title")} desc={t("lan.scope.desc")} flush>
          {cfg.scopes.length === 0 ? (
            <Empty>{t("lan.scope.empty")}</Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("lan.scope.interface")}</TableHead>
                  <TableHead>{t("lan.scope.range")}</TableHead>
                  <TableHead>{t("lan.col.lease_time")}</TableHead>
                  <TableHead>{t("lan.scope.router")}</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {cfg.scopes.map((s) => (
                  <TableRow key={s.interface}>
                    <TableCell className="font-mono">{s.interface}</TableCell>
                    <TableCell className="font-mono">
                      {s.start} – {s.end}
                    </TableCell>
                    <TableCell>{formatDuration(s.lease_secs, lang)}</TableCell>
                    <TableCell className="font-mono">{s.router ?? "—"}</TableCell>
                    <TableCell>{edit ? <Remove label={s.interface} disabled={flow.saving} onClick={() => void put({ scopes: cfg.scopes.filter((x) => x.interface !== s.interface) })} /> : null}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {edit ? (
            <AddRow
              busy={flow.saving}
              ok={Boolean(sc.interface && sc.start && sc.end && Number(sc.minutes) > 0) && !cfg.scopes.some((x) => x.interface === sc.interface)}
              fields={[
                { id: "sc-if", label: t("lan.scope.interface"), value: sc.interface, set: (v) => setSc({ ...sc, interface: v }), className: "w-28 font-mono" },
                { id: "sc-start", label: t("lan.scope.start"), value: sc.start, set: (v) => setSc({ ...sc, start: v }) },
                { id: "sc-end", label: t("lan.scope.end"), value: sc.end, set: (v) => setSc({ ...sc, end: v }) },
                { id: "sc-min", label: t("lan.scope.minutes"), value: sc.minutes, set: (v) => setSc({ ...sc, minutes: v }), className: "w-24 font-mono" },
                { id: "sc-router", label: t("lan.scope.router"), value: sc.router, set: (v) => setSc({ ...sc, router: v }) },
              ]}
              onAdd={() => {
                const s: DhcpScope = {
                  interface: sc.interface.trim(),
                  start: sc.start.trim(),
                  end: sc.end.trim(),
                  lease_secs: Math.round(Number(sc.minutes) * 60),
                  ...(sc.router.trim() ? { router: sc.router.trim() } : {}),
                  dns: words(sc.dns),
                };
                void put({ scopes: [...cfg.scopes, s] }).then((ok) => ok && setSc({ ...sc, interface: "", start: "", end: "", router: "" }));
              }}
            />
          ) : null}
        </Section>
      )}

      {tab === "static" && (
        <Section title={t("lan.static.title")} desc={t("lan.static.desc")} flush>
          {cfg.static_leases.length === 0 ? (
            <Empty>{t("lan.static.empty")}</Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("lan.col.mac")}</TableHead>
                  <TableHead>{t("lan.col.ip_address")}</TableHead>
                  <TableHead>{t("lan.col.hostname")}</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {cfg.static_leases.map((l) => (
                  <TableRow key={l.mac}>
                    <TableCell className="font-mono">{l.mac}</TableCell>
                    <TableCell className="font-mono">{l.ip}</TableCell>
                    <TableCell>{l.hostname ?? "—"}</TableCell>
                    <TableCell>{edit ? <Remove label={l.mac} disabled={flow.saving} onClick={() => void put({ static_leases: cfg.static_leases.filter((x) => x.mac !== l.mac) })} /> : null}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {edit ? (
            <AddRow
              busy={flow.saving}
              ok={Boolean(sl.mac && sl.ip) && !cfg.static_leases.some((x) => x.mac === sl.mac.trim().toLowerCase())}
              fields={[
                { id: "sl-mac", label: t("lan.col.mac"), value: sl.mac, set: (v) => setSl({ ...sl, mac: v }), className: "w-48 font-mono" },
                { id: "sl-ip", label: t("lan.col.ip_address"), value: sl.ip, set: (v) => setSl({ ...sl, ip: v }) },
                { id: "sl-host", label: t("lan.col.hostname"), value: sl.hostname, set: (v) => setSl({ ...sl, hostname: v }), className: "w-40" },
              ]}
              onAdd={() =>
                void put({
                  static_leases: [...cfg.static_leases, { mac: sl.mac.trim().toLowerCase(), ip: sl.ip.trim(), ...(sl.hostname.trim() ? { hostname: sl.hostname.trim() } : {}) }],
                }).then((ok) => ok && setSl({ mac: "", ip: "", hostname: "" }))
              }
            />
          ) : null}
        </Section>
      )}

      {tab === "dns" && (
        <div className="flex flex-col gap-4">
          <Section title={t("lan.records.title")} desc={t("lan.records.desc")} flush>
            {cfg.records.length === 0 ? (
              <Empty>{t("lan.records.empty")}</Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("lan.records.name")}</TableHead>
                    <TableHead>{t("lan.col.ip_address")}</TableHead>
                    <TableHead className="w-12" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cfg.records.map((r) => (
                    <TableRow key={r.name}>
                      <TableCell className="font-mono">{r.name}</TableCell>
                      <TableCell className="font-mono">{r.ip}</TableCell>
                      <TableCell>{edit ? <Remove label={r.name} disabled={flow.saving} onClick={() => void put({ records: cfg.records.filter((x) => x.name !== r.name) })} /> : null}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {edit ? (
              <AddRow
                busy={flow.saving}
                ok={Boolean(rec.name && rec.ip) && !cfg.records.some((x) => x.name === rec.name.trim())}
                fields={[
                  { id: "rec-name", label: t("lan.records.name"), value: rec.name, set: (v) => setRec({ ...rec, name: v }), className: "w-56 font-mono" },
                  { id: "rec-ip", label: t("lan.col.ip_address"), value: rec.ip, set: (v) => setRec({ ...rec, ip: v }) },
                ]}
                onAdd={() => void put({ records: [...cfg.records, { name: rec.name.trim(), ip: rec.ip.trim() }] }).then((ok) => ok && setRec({ name: "", ip: "" }))}
              />
            ) : null}
          </Section>
          <Section title={t("lan.dns.title")} desc={t("lan.dns.desc")}>
            <FormRow label={t("lan.dns.forwarders")} htmlFor="dns-fw" hint={t("lan.dns.forwarders_hint")}>
              <Input id="dns-fw" className="font-mono" disabled={!edit} value={fw ?? dns.forwarders.join(", ")} onChange={(e) => setFw(e.target.value)} />
            </FormRow>
            <FormRow label={t("lan.dns.domain")} htmlFor="dns-domain" hint={t("lan.dns.domain_hint")}>
              <Input id="dns-domain" className="font-mono" disabled={!edit} value={domain ?? dns.domain ?? ""} onChange={(e) => setDomain(e.target.value)} />
            </FormRow>
            <FormRow label={t("lan.dns.domain_needed")} hint={t("lan.dns.domain_needed_hint")}>
              <FormCheckbox id="dns-needed" label={t("lan.dns.domain_needed")} checked={dns.domain_needed} disabled={!edit} onChange={(v) => void saveDns({ domain_needed: v })} />
            </FormRow>
            <FormRow label={t("lan.dns.rebind")} hint={t("lan.dns.rebind_hint")}>
              <FormCheckbox id="dns-rebind" label={t("lan.dns.rebind")} checked={dns.rebind_protection} disabled={!edit} onChange={(v) => void saveDns({ rebind_protection: v })} />
            </FormRow>
            {edit ? (
              <div className="py-3">
                <Button
                  type="button"
                  size="sm"
                  disabled={flow.saving || (fw === null && domain === null)}
                  onClick={() => {
                    const d = (domain ?? dns.domain ?? "").trim();
                    const next: DnsSettings = { ...dns, forwarders: words(fw ?? dns.forwarders.join(" ")) };
                    if (d) next.domain = d;
                    else delete next.domain;
                    void put({ dns: next }).then((ok) => {
                      if (!ok) return;
                      setFw(null);
                      setDomain(null);
                    });
                  }}
                >
                  {t("savebar.save")}
                </Button>
              </div>
            ) : null}
          </Section>
        </div>
      )}

      {tab === "resolv" && (
        <Section title={t("lan.resolv.title")} desc={t("lan.resolv.desc")}>
          <FormRow label={t("lan.resolv.file")} htmlFor="resolv-file" hint={t("lan.resolv.file_hint")}>
            <Input id="resolv-file" className="font-mono" disabled={!edit} value={resolv ?? dns.resolv_file ?? ""} onChange={(e) => setResolv(e.target.value)} />
          </FormRow>
          <FormRow label={t("lan.resolv.hosts")} htmlFor="hosts-files" hint={t("lan.resolv.hosts_hint")}>
            <Input id="hosts-files" className="font-mono" disabled={!edit} value={hosts ?? (dns.hosts_files ?? []).join(", ")} onChange={(e) => setHosts(e.target.value)} />
          </FormRow>
          {edit ? (
            <div className="py-3">
              <Button
                type="button"
                size="sm"
                disabled={flow.saving || (resolv === null && hosts === null)}
                onClick={() => {
                  const next: DnsSettings = { ...dns };
                  const file = (resolv ?? dns.resolv_file ?? "").trim();
                  if (file) next.resolv_file = file;
                  else delete next.resolv_file;
                  const list = words(hosts ?? (dns.hosts_files ?? []).join(" "));
                  if (list.length > 0) next.hosts_files = list;
                  else delete next.hosts_files;
                  void put({ dns: next }).then((ok) => {
                    if (!ok) return;
                    setResolv(null);
                    setHosts(null);
                  });
                }}
              >
                {t("savebar.save")}
              </Button>
            </div>
          ) : null}
        </Section>
      )}

      {tab === "advanced" && (
        <Section title={t("lan.advanced.title")} desc={t("lan.advanced.desc")}>
          <FormRow label={t("lan.advanced.log_queries")} hint={t("lan.advanced.log_queries_hint")}>
            <FormCheckbox id="adv-log" label={t("lan.advanced.log_queries")} checked={dns.log_queries ?? false} disabled={!edit} onChange={(v) => void saveDns({ log_queries: v })} />
          </FormRow>
          <FormRow label={t("lan.advanced.sequential_ip")} hint={t("lan.advanced.sequential_ip_hint")}>
            <FormCheckbox id="adv-seq" label={t("lan.advanced.sequential_ip")} checked={dns.sequential_ip ?? false} disabled={!edit} onChange={(v) => void saveDns({ sequential_ip: v })} />
          </FormRow>
          <FormRow label={t("lan.advanced.max_leases")} htmlFor="adv-max" hint={t("lan.advanced.max_leases_hint")}>
            <Input id="adv-max" inputMode="numeric" className="w-32 font-mono" disabled={!edit} value={maxLeases ?? String(dns.max_leases ?? "")} onChange={(e) => setMaxLeases(e.target.value)} />
          </FormRow>
          <FormRow label={t("lan.advanced.cache_size")} htmlFor="adv-cache" hint={t("lan.advanced.cache_size_hint")}>
            <Input id="adv-cache" inputMode="numeric" className="w-32 font-mono" disabled={!edit} value={cache ?? String(dns.cache_size ?? "")} onChange={(e) => setCache(e.target.value)} />
          </FormRow>
          {edit ? (
            <div className="py-3">
              <Button
                type="button"
                size="sm"
                disabled={flow.saving || (maxLeases === null && cache === null)}
                onClick={() => {
                  const next: DnsSettings = { ...dns };
                  const max = (maxLeases ?? String(dns.max_leases ?? "")).trim();
                  if (max) next.max_leases = Number(max);
                  else delete next.max_leases;
                  const size = (cache ?? String(dns.cache_size ?? "")).trim();
                  if (size) next.cache_size = Number(size);
                  else delete next.cache_size;
                  void put({ dns: next }).then((ok) => {
                    if (!ok) return;
                    setMaxLeases(null);
                    setCache(null);
                  });
                }}
              >
                {t("savebar.save")}
              </Button>
            </div>
          ) : null}
        </Section>
      )}

      {tab === "active" && (
        <Section title={t("lan.active.title")} desc={t("lan.active.desc")} flush>
          <QueryState query={leases} skeleton={160}>
            {(list) =>
              list.length === 0 ? (
                <Empty>{t("lan.active.empty")}</Empty>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("lan.col.hostname")}</TableHead>
                      <TableHead>{t("lan.col.mac")}</TableHead>
                      <TableHead>{t("lan.col.ip_address")}</TableHead>
                      <TableHead>{t("lan.col.expires_in")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {list.map((l) => (
                      <TableRow key={l.mac}>
                        <TableCell>{l.hostname ?? "—"}</TableCell>
                        <TableCell className="font-mono">{l.mac}</TableCell>
                        <TableCell className="font-mono">{l.ip}</TableCell>
                        <TableCell>{l.expires === 0 ? t("lan.active.never") : formatDuration(Math.max(0, l.expires - Date.now() / 1000), lang, true)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )
            }
          </QueryState>
        </Section>
      )}
    </>
  );
}
