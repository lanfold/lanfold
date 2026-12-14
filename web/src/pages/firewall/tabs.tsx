import type { FirewallConfig, FwNatRule, FwPortForward, FwRule, FwZone } from "@/api/types.ts";
import { FormCheckbox, FormRow, FormSwitch, StringListInput } from "@/components/form.tsx";
import { Section } from "@/components/page.tsx";
import { StatusBadge, ZoneBadge } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Field, PolicySelect, RequiredZoneSelect, ZoneSelect } from "./controls.tsx";
import { formatPorts, isLabel, looksLikeAddress, newId, otherZones, parsePorts, removeZone, renameZone } from "./model.ts";

interface TabProps {
  cfg: FirewallConfig;
  onChange: (next: FirewallConfig) => void;
  disabled: boolean;
}

const known = (name: string): name is "lan" | "wan" | "vpn" | "docker" => ["lan", "wan", "vpn", "docker"].includes(name);

// ───────────────────────── general: defaults and zones ─────────────────────────

export function GeneralTab({ cfg, onChange, disabled }: TabProps) {
  const { t } = useI18n();
  const d = cfg.defaults;
  const setDefaults = (patch: Partial<FirewallConfig["defaults"]>) => onChange({ ...cfg, defaults: { ...d, ...patch } });
  const setZone = (id: string, patch: Partial<FwZone>) =>
    onChange({ ...cfg, zones: cfg.zones.map((z) => (z.id === id ? { ...z, ...patch } : z)) });
  const addZone = () =>
    onChange({
      ...cfg,
      zones: [
        ...cfg.zones,
        { id: newId("z"), name: `zone${cfg.zones.length + 1}`, interfaces: [], input: "reject", output: "accept", forward: "reject", forwardings: [], masquerade: false, mss_clamp: false },
      ],
    });

  return (
    <div className="flex flex-col gap-4">
      <Section title={t("firewall.defaults.title")}>
        <FormRow label={t("firewall.defaults.syn_flood")}>
          <FormSwitch checked={d.syn_flood} label={t("firewall.defaults.syn_flood")} onChange={(v) => !disabled && setDefaults({ syn_flood: v })} />
        </FormRow>
        <FormRow label={t("firewall.defaults.drop_invalid")}>
          <FormSwitch checked={d.drop_invalid} label={t("firewall.defaults.drop_invalid")} onChange={(v) => !disabled && setDefaults({ drop_invalid: v })} />
        </FormRow>
        {(["input", "output", "forward"] as const).map((k) => (
          <FormRow key={k} label={t(`firewall.col.${k}`)} htmlFor={`fw-default-${k}`}>
            <PolicySelect id={`fw-default-${k}`} ariaLabel={t(`firewall.col.${k}`)} value={d[k]} disabled={disabled} onChange={(v) => setDefaults({ [k]: v })} />
          </FormRow>
        ))}
      </Section>

      <Section
        title={t("firewall.zones.title")}
        desc={t("firewall.zones.desc")}
        actions={
          <Button type="button" size="sm" disabled={disabled} onClick={addZone}>
            <Plus />
            {t("firewall.zone.add")}
          </Button>
        }
      >
        <div className="flex flex-col gap-4 py-3">
          {cfg.zones.map((z) => (
            <div key={z.id} className="flex flex-col gap-3 rounded-lg border p-4" data-testid={`zone-${z.id}`}>
              <div className="flex flex-wrap items-center gap-2">
                {known(z.name) ? <ZoneBadge zone={z.name} /> : <Badge variant="outline">{z.name || "—"}</Badge>}
                <span className="flex-1" />
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  disabled={disabled}
                  aria-label={t("firewall.zone.remove", { name: z.name })}
                  onClick={() => onChange(removeZone(cfg, z.name))}
                >
                  <Trash2 />
                </Button>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <Field label={t("firewall.col.name")} htmlFor={`zone-name-${z.id}`}>
                  <Input
                    id={`zone-name-${z.id}`}
                    value={z.name}
                    disabled={disabled}
                    className="font-mono"
                    onChange={(e) => onChange(renameZone(cfg, z.name, e.target.value.toLowerCase()))}
                  />
                </Field>
                <Field label={t("firewall.zone.interfaces")} hint={t("firewall.zone.interfaces_hint")}>
                  <StringListInput
                    values={z.interfaces}
                    onChange={(v) => !disabled && setZone(z.id, { interfaces: v })}
                    label={t("firewall.zone.interfaces")}
                    placeholder="eth0"
                    removeLabel={(i) => t("common.remove_item", { item: i })}
                    addLabel={t("common.add")}
                  />
                </Field>
              </div>
              <div className="flex flex-wrap items-end gap-4">
                {(["input", "output", "forward"] as const).map((k) => (
                  <Field key={k} label={t(`firewall.col.${k}`)} htmlFor={`zone-${k}-${z.id}`}>
                    <PolicySelect id={`zone-${k}-${z.id}`} ariaLabel={`${z.name} ${t(`firewall.col.${k}`)}`} value={z[k]} disabled={disabled} onChange={(v) => setZone(z.id, { [k]: v })} />
                  </Field>
                ))}
                <div className="flex items-center gap-2 text-sm">
                  <FormSwitch checked={z.masquerade} label={`${z.name} ${t("firewall.zones.col_masq")}`} onChange={(v) => !disabled && setZone(z.id, { masquerade: v })} />
                  {t("firewall.zones.col_masq")}
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <FormSwitch checked={z.mss_clamp} label={`${z.name} ${t("firewall.zones.col_mss")}`} onChange={(v) => !disabled && setZone(z.id, { mss_clamp: v })} />
                  {t("firewall.zones.col_mss")}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <span className="font-medium">{t("firewall.col.forward_to")}</span>
                {otherZones(cfg.zones, z.name).length === 0 ? <span className="text-muted-foreground">—</span> : null}
                {otherZones(cfg.zones, z.name).map((other) => (
                  <FormCheckbox
                    key={other}
                    id={`zone-fwd-${z.id}-${other}`}
                    label={other}
                    checked={z.forwardings.includes(other)}
                    onChange={(v) =>
                      !disabled &&
                      setZone(z.id, { forwardings: v ? [...z.forwardings, other] : z.forwardings.filter((f) => f !== other) })
                    }
                  />
                ))}
              </div>
            </div>
          ))}
          {cfg.zones.length === 0 ? <p className="text-sm text-muted-foreground">{t("firewall.zones.empty")}</p> : null}
        </div>
      </Section>
    </div>
  );
}

// ───────────────────────── shared bits for the three tables ─────────────────────────

function RowActions(props: { name: string; disabled: boolean; onEdit: () => void; onDelete: () => void }) {
  const { t } = useI18n();
  return (
    <div className="inline-flex gap-1">
      <Button type="button" variant="outline" size="icon-sm" disabled={props.disabled} aria-label={`${t("common.edit")} ${props.name}`} onClick={props.onEdit}>
        <Pencil />
      </Button>
      <Button type="button" variant="outline" size="icon-sm" disabled={props.disabled} aria-label={`${t("common.delete")} ${props.name}`} onClick={props.onDelete}>
        <Trash2 />
      </Button>
    </div>
  );
}

/** The form body is remounted per item (by key) so its fields start from that item. */
function EditDialog(props: { open: boolean; onOpenChange: (o: boolean) => void; children: ReactNode }) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? props.children : null}
    </Dialog>
  );
}

function Footer(props: { valid: boolean; onCancel: () => void; onSave: () => void }) {
  const { t } = useI18n();
  return (
    <DialogFooter>
      <Button type="button" variant="outline" onClick={props.onCancel}>
        {t("common.cancel")}
      </Button>
      <Button type="button" disabled={!props.valid} onClick={props.onSave}>
        {t("savebar.save")}
      </Button>
    </DialogFooter>
  );
}

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  return list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];
}

const keyOf = (edit: { id: string } | "new" | null) => (edit === null || edit === "new" ? "new" : edit.id);
const PROTOS = ["any", "tcp", "udp", "icmp"] as const;
const FAMILIES = ["any", "v4", "v6"] as const;
const FAMILY_LABEL = { any: "Any", v4: "IPv4", v6: "IPv6" } as const;

// ───────────────────────── traffic rules ─────────────────────────

export function RulesTab({ cfg, onChange, disabled }: TabProps) {
  const { t } = useI18n();
  const [edit, setEdit] = useState<FwRule | "new" | null>(null);
  const zones = cfg.zones.map((z) => z.name);
  return (
    <Section
      title={t("firewall.tab.traffic_rules")}
      flush
      actions={
        <Button type="button" size="sm" disabled={disabled} onClick={() => setEdit("new")}>
          <Plus />
          {t("firewall.add_rule")}
        </Button>
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("firewall.col.name")}</TableHead>
            <TableHead>{t("firewall.col.from")}</TableHead>
            <TableHead>{t("firewall.col.to")}</TableHead>
            <TableHead>{t("firewall.col.proto")}</TableHead>
            <TableHead>{t("firewall.col.ports")}</TableHead>
            <TableHead>{t("firewall.col.action")}</TableHead>
            <TableHead>{t("firewall.col.enabled")}</TableHead>
            <TableHead className="text-right">
              <span className="sr-only">{t("common.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {cfg.rules.map((r) => (
            <TableRow key={r.id}>
              <TableCell className="font-medium">{r.name}</TableCell>
              <TableCell>{r.src_zone ?? t("firewall.any")}</TableCell>
              <TableCell>{r.dst_zone ?? t("firewall.router")}</TableCell>
              <TableCell className="font-mono text-[13px]">{r.proto ?? "any"}</TableCell>
              <TableCell className="font-mono text-[13px]">{formatPorts(r.dst_ports) || "—"}</TableCell>
              <TableCell>
                <StatusBadge health={r.action === "accept" ? "ok" : "bad"}>{r.action}</StatusBadge>
              </TableCell>
              <TableCell>
                <FormSwitch checked={r.enabled} label={r.name} onChange={(v) => !disabled && onChange({ ...cfg, rules: cfg.rules.map((x) => (x.id === r.id ? { ...x, enabled: v } : x)) })} />
              </TableCell>
              <TableCell className="text-right">
                <RowActions name={r.name} disabled={disabled} onEdit={() => setEdit(r)} onDelete={() => onChange({ ...cfg, rules: cfg.rules.filter((x) => x.id !== r.id) })} />
              </TableCell>
            </TableRow>
          ))}
          {cfg.rules.length === 0 ? (
            <TableRow>
              <TableCell colSpan={8} className="text-muted-foreground">
                {t("firewall.rules.empty")}
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <EditDialog open={edit !== null} onOpenChange={(o) => !o && setEdit(null)}>
        <RuleForm
          key={keyOf(edit)}
          initial={edit === "new" ? null : edit}
          zones={zones}
          onCancel={() => setEdit(null)}
          onSave={(item) => {
            onChange({ ...cfg, rules: upsert(cfg.rules, item) });
            setEdit(null);
          }}
        />
      </EditDialog>
    </Section>
  );
}

function RuleForm(props: { initial: FwRule | null; zones: string[]; onCancel: () => void; onSave: (r: FwRule) => void }) {
  const { t } = useI18n();
  const i = props.initial;
  const [name, setName] = useState(i?.name ?? "");
  const [action, setAction] = useState(i?.action ?? "accept");
  const [src, setSrc] = useState(i?.src_zone);
  const [dst, setDst] = useState(i?.dst_zone);
  const [proto, setProto] = useState(i?.proto ?? "any");
  const [family, setFamily] = useState(i?.family ?? "any");
  const [ports, setPorts] = useState(formatPorts(i?.dst_ports));
  const [srcAddr, setSrcAddr] = useState(i?.src ?? "");
  const [dstAddr, setDstAddr] = useState(i?.dst ?? "");
  const parsed = parsePorts(ports);
  const portsOk = parsed !== null && (parsed.length === 0 || proto === "tcp" || proto === "udp");
  const addrOk = (a: string) => a.trim() === "" || looksLikeAddress(a);
  const valid = isLabel(name.trim()) && portsOk && addrOk(srcAddr) && addrOk(dstAddr);
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{i ? t("firewall.rule.edit_title") : t("firewall.rule.add_title")}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={t("firewall.col.name")} htmlFor="rule-name">
          <Input id="rule-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Allow-WireGuard" />
        </Field>
        <Field label={t("firewall.col.action")} htmlFor="rule-action">
          <PolicySelect id="rule-action" ariaLabel={t("firewall.col.action")} value={action} onChange={setAction} className="w-full" />
        </Field>
        <Field label={t("firewall.col.from")} htmlFor="rule-from">
          <ZoneSelect id="rule-from" ariaLabel={t("firewall.col.from")} value={src} zones={props.zones} noneLabel={t("firewall.any")} onChange={setSrc} />
        </Field>
        <Field label={t("firewall.col.to")} htmlFor="rule-to">
          <ZoneSelect id="rule-to" ariaLabel={t("firewall.col.to")} value={dst} zones={props.zones} noneLabel={t("firewall.router")} onChange={setDst} />
        </Field>
        <Field label={t("firewall.col.proto")} htmlFor="rule-proto">
          <Select value={proto} onValueChange={(v) => setProto(v as typeof proto)}>
            <SelectTrigger id="rule-proto" aria-label={t("firewall.col.proto")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROTOS.map((p) => (
                <SelectItem key={p} value={p}>
                  {p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("firewall.col.ports")} hint={t("firewall.field.ports_hint")} htmlFor="rule-ports">
          <Input id="rule-ports" value={ports} onChange={(e) => setPorts(e.target.value)} disabled={proto !== "tcp" && proto !== "udp"} aria-invalid={!portsOk} className="font-mono" placeholder="22, 80, 8000-8100" />
        </Field>
        <Field label={t("firewall.field.src_addr")} hint={t("firewall.field.addr_hint")} htmlFor="rule-src">
          <Input id="rule-src" value={srcAddr} onChange={(e) => setSrcAddr(e.target.value)} aria-invalid={!addrOk(srcAddr)} className="font-mono" placeholder="10.0.0.0/24" />
        </Field>
        <Field label={t("firewall.field.dst_addr")} hint={t("firewall.field.addr_hint")} htmlFor="rule-dst">
          <Input id="rule-dst" value={dstAddr} onChange={(e) => setDstAddr(e.target.value)} aria-invalid={!addrOk(dstAddr)} className="font-mono" placeholder="203.0.113.0/24" />
        </Field>
        <Field label={t("firewall.field.family")} htmlFor="rule-family">
          <Select value={family} onValueChange={(v) => setFamily(v as typeof family)}>
            <SelectTrigger id="rule-family" aria-label={t("firewall.field.family")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FAMILIES.map((f) => (
                <SelectItem key={f} value={f}>
                  {FAMILY_LABEL[f]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Footer
        valid={valid}
        onCancel={props.onCancel}
        onSave={() => {
          const rule: FwRule = {
            id: i?.id ?? newId("r"),
            name: name.trim(),
            enabled: i?.enabled ?? true,
            action,
            ...(family !== "any" ? { family } : {}),
            ...(proto !== "any" ? { proto } : {}),
            ...(src !== undefined ? { src_zone: src } : {}),
            ...(dst !== undefined ? { dst_zone: dst } : {}),
            ...(srcAddr.trim() ? { src: srcAddr.trim() } : {}),
            ...(dstAddr.trim() ? { dst: dstAddr.trim() } : {}),
            ...(parsed && parsed.length > 0 ? { dst_ports: parsed } : {}),
          };
          props.onSave(rule);
        }}
      />
    </DialogContent>
  );
}

// ───────────────────────── port forwards ─────────────────────────

export function ForwardsTab({ cfg, onChange, disabled }: TabProps) {
  const { t } = useI18n();
  const [edit, setEdit] = useState<FwPortForward | "new" | null>(null);
  const zones = cfg.zones.map((z) => z.name);
  return (
    <Section
      title={t("firewall.tab.port_forwards")}
      flush
      actions={
        <Button type="button" size="sm" disabled={disabled || zones.length === 0} onClick={() => setEdit("new")}>
          <Plus />
          {t("firewall.add_forward")}
        </Button>
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("firewall.col.name")}</TableHead>
            <TableHead>{t("firewall.col.from")}</TableHead>
            <TableHead>{t("firewall.col.proto")}</TableHead>
            <TableHead>{t("firewall.field.ext_ports")}</TableHead>
            <TableHead>{t("firewall.col.target")}</TableHead>
            <TableHead>{t("firewall.col.enabled")}</TableHead>
            <TableHead className="text-right">
              <span className="sr-only">{t("common.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {cfg.port_forwards.map((p) => (
            <TableRow key={p.id}>
              <TableCell className="font-medium">{p.name}</TableCell>
              <TableCell>{p.from_zone}</TableCell>
              <TableCell className="font-mono text-[13px]">{p.proto}</TableCell>
              <TableCell className="font-mono text-[13px]">{formatPorts([p.ext_ports])}</TableCell>
              <TableCell className="font-mono text-[13px]">
                {p.to_addr}:{p.to_port}
              </TableCell>
              <TableCell>
                <FormSwitch checked={p.enabled} label={p.name} onChange={(v) => !disabled && onChange({ ...cfg, port_forwards: cfg.port_forwards.map((x) => (x.id === p.id ? { ...x, enabled: v } : x)) })} />
              </TableCell>
              <TableCell className="text-right">
                <RowActions name={p.name} disabled={disabled} onEdit={() => setEdit(p)} onDelete={() => onChange({ ...cfg, port_forwards: cfg.port_forwards.filter((x) => x.id !== p.id) })} />
              </TableCell>
            </TableRow>
          ))}
          {cfg.port_forwards.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} className="text-muted-foreground">
                {t("firewall.forwards.empty")}
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <EditDialog open={edit !== null} onOpenChange={(o) => !o && setEdit(null)}>
        <ForwardForm
          key={keyOf(edit)}
          initial={edit === "new" ? null : edit}
          zones={zones}
          onCancel={() => setEdit(null)}
          onSave={(item) => {
            onChange({ ...cfg, port_forwards: upsert(cfg.port_forwards, item) });
            setEdit(null);
          }}
        />
      </EditDialog>
    </Section>
  );
}

function ForwardForm(props: { initial: FwPortForward | null; zones: string[]; onCancel: () => void; onSave: (p: FwPortForward) => void }) {
  const { t } = useI18n();
  const i = props.initial;
  const [name, setName] = useState(i?.name ?? "");
  const [from, setFrom] = useState(i?.from_zone ?? props.zones[0] ?? "");
  const [proto, setProto] = useState<"tcp" | "udp">(i?.proto ?? "tcp");
  const [ext, setExt] = useState(formatPorts(i ? [i.ext_ports] : []));
  const [addr, setAddr] = useState(i?.to_addr ?? "");
  const [port, setPort] = useState(i ? String(i.to_port) : "");
  const range = parsePorts(ext);
  const one = range !== null && range.length === 1 ? range[0] : undefined;
  const toPort = Number(port);
  const valid = isLabel(name.trim()) && one !== undefined && looksLikeAddress(addr) && !addr.includes("/") && Number.isInteger(toPort) && toPort >= 1 && toPort <= 65535;
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{i ? t("firewall.forward.edit_title") : t("firewall.forward.add_title")}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={t("firewall.col.name")} htmlFor="fwd-name">
          <Input id="fwd-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="nas-web" />
        </Field>
        <Field label={t("firewall.col.from")} htmlFor="fwd-from">
          <RequiredZoneSelect id="fwd-from" ariaLabel={t("firewall.col.from")} value={from} zones={props.zones} onChange={setFrom} />
        </Field>
        <Field label={t("firewall.col.proto")} htmlFor="fwd-proto">
          <Select value={proto} onValueChange={(v) => setProto(v as "tcp" | "udp")}>
            <SelectTrigger id="fwd-proto" aria-label={t("firewall.col.proto")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="tcp">tcp</SelectItem>
              <SelectItem value="udp">udp</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("firewall.field.ext_ports")} hint={t("firewall.field.ports_hint")} htmlFor="fwd-ext">
          <Input id="fwd-ext" value={ext} onChange={(e) => setExt(e.target.value)} aria-invalid={one === undefined && ext !== ""} className="font-mono" placeholder="8443" />
        </Field>
        <Field label={t("firewall.field.to_addr")} htmlFor="fwd-addr">
          <Input id="fwd-addr" value={addr} onChange={(e) => setAddr(e.target.value)} className="font-mono" placeholder="10.0.0.20" />
        </Field>
        <Field label={t("firewall.field.to_port")} htmlFor="fwd-port">
          <Input id="fwd-port" value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" className="font-mono" placeholder="443" />
        </Field>
      </div>
      <Footer
        valid={valid}
        onCancel={props.onCancel}
        onSave={() => one && props.onSave({ id: i?.id ?? newId("pf"), name: name.trim(), enabled: i?.enabled ?? true, proto, from_zone: from, ext_ports: one, to_addr: addr.trim(), to_port: toPort })}
      />
    </DialogContent>
  );
}

// ───────────────────────── NAT ─────────────────────────

export function NatTab({ cfg, onChange, disabled }: TabProps) {
  const { t } = useI18n();
  const [edit, setEdit] = useState<FwNatRule | "new" | null>(null);
  const zones = cfg.zones.map((z) => z.name);
  return (
    <Section
      title={t("firewall.tab.nat_rules")}
      flush
      actions={
        <Button type="button" size="sm" disabled={disabled || zones.length === 0} onClick={() => setEdit("new")}>
          <Plus />
          {t("firewall.add_nat")}
        </Button>
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("firewall.col.name")}</TableHead>
            <TableHead>{t("firewall.col.outbound_zone")}</TableHead>
            <TableHead>{t("firewall.col.source")}</TableHead>
            <TableHead>{t("firewall.col.action")}</TableHead>
            <TableHead>{t("firewall.col.enabled")}</TableHead>
            <TableHead className="text-right">
              <span className="sr-only">{t("common.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {cfg.nat.map((n) => (
            <TableRow key={n.id}>
              <TableCell className="font-medium">{n.name}</TableCell>
              <TableCell>{n.out_zone}</TableCell>
              <TableCell className="font-mono text-[13px]">{n.source ?? t("firewall.any")}</TableCell>
              <TableCell className="font-mono text-[13px]">{n.action === "masquerade" ? "MASQUERADE" : `SNAT ${n.action.snat}`}</TableCell>
              <TableCell>
                <FormSwitch checked={n.enabled} label={n.name} onChange={(v) => !disabled && onChange({ ...cfg, nat: cfg.nat.map((x) => (x.id === n.id ? { ...x, enabled: v } : x)) })} />
              </TableCell>
              <TableCell className="text-right">
                <RowActions name={n.name} disabled={disabled} onEdit={() => setEdit(n)} onDelete={() => onChange({ ...cfg, nat: cfg.nat.filter((x) => x.id !== n.id) })} />
              </TableCell>
            </TableRow>
          ))}
          {cfg.nat.length === 0 ? (
            <TableRow>
              <TableCell colSpan={6} className="text-muted-foreground">
                {t("firewall.nat.empty")}
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <EditDialog open={edit !== null} onOpenChange={(o) => !o && setEdit(null)}>
        <NatForm
          key={keyOf(edit)}
          initial={edit === "new" ? null : edit}
          zones={zones}
          onCancel={() => setEdit(null)}
          onSave={(item) => {
            onChange({ ...cfg, nat: upsert(cfg.nat, item) });
            setEdit(null);
          }}
        />
      </EditDialog>
    </Section>
  );
}

function NatForm(props: { initial: FwNatRule | null; zones: string[]; onCancel: () => void; onSave: (n: FwNatRule) => void }) {
  const { t } = useI18n();
  const i = props.initial;
  const [name, setName] = useState(i?.name ?? "");
  const [zone, setZone] = useState(i?.out_zone ?? props.zones[0] ?? "");
  const [source, setSource] = useState(i?.source ?? "");
  const [mode, setMode] = useState<"masquerade" | "snat">(i && i.action !== "masquerade" ? "snat" : "masquerade");
  const [snat, setSnat] = useState(i && i.action !== "masquerade" ? i.action.snat : "");
  const valid = isLabel(name.trim()) && (source.trim() === "" || looksLikeAddress(source)) && (mode === "masquerade" || (looksLikeAddress(snat) && !snat.includes("/")));
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{i ? t("firewall.nat.edit_title") : t("firewall.nat.add_title")}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={t("firewall.col.name")} htmlFor="nat-name">
          <Input id="nat-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Masquerade-WAN" />
        </Field>
        <Field label={t("firewall.col.outbound_zone")} htmlFor="nat-zone">
          <RequiredZoneSelect id="nat-zone" ariaLabel={t("firewall.col.outbound_zone")} value={zone} zones={props.zones} onChange={setZone} />
        </Field>
        <Field label={t("firewall.col.source")} hint={t("firewall.field.addr_hint")} htmlFor="nat-source">
          <Input id="nat-source" value={source} onChange={(e) => setSource(e.target.value)} className="font-mono" placeholder="10.0.0.0/24" />
        </Field>
        <Field label={t("firewall.col.action")} htmlFor="nat-mode">
          <Select value={mode} onValueChange={(v) => setMode(v as "masquerade" | "snat")}>
            <SelectTrigger id="nat-mode" aria-label={t("firewall.col.action")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="masquerade">{t("firewall.nat.masquerade")}</SelectItem>
              <SelectItem value="snat">{t("firewall.nat.snat")}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {mode === "snat" ? (
          <Field label={t("firewall.field.snat_addr")} htmlFor="nat-snat">
            <Input id="nat-snat" value={snat} onChange={(e) => setSnat(e.target.value)} className="font-mono" placeholder="198.51.100.7" />
          </Field>
        ) : null}
      </div>
      <Footer
        valid={valid}
        onCancel={props.onCancel}
        onSave={() =>
          props.onSave({
            id: i?.id ?? newId("n"),
            name: name.trim(),
            enabled: i?.enabled ?? true,
            out_zone: zone,
            ...(source.trim() ? { source: source.trim() } : {}),
            action: mode === "masquerade" ? "masquerade" : { snat: snat.trim() },
          })
        }
      />
    </DialogContent>
  );
}

// ───────────────────────── custom statements ─────────────────────────

export function CustomTab({ cfg, onChange, disabled }: TabProps) {
  const { t } = useI18n();
  return (
    <Section title={t("firewall.tab.custom_rules")} desc={t("firewall.custom.desc")}>
      <div className="flex flex-col gap-2 py-3">
        <Textarea
          aria-label={t("firewall.tab.custom_rules")}
          value={cfg.custom}
          disabled={disabled}
          rows={10}
          spellCheck={false}
          className="font-mono text-[13px]"
          placeholder="add rule inet lanfold input tcp dport 9100 drop"
          onChange={(e) => onChange({ ...cfg, custom: e.target.value })}
        />
        <span className="text-xs text-muted-foreground">{t("firewall.custom.hint")}</span>
      </div>
    </Section>
  );
}
