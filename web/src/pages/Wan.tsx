import { sessionQuery, wanStatusQuery } from "@/api/queries.ts";
import type { Wan, WanConfig, WanMode } from "@/api/types.ts";
import { FormCheckbox, FormRow } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useQuery } from "@tanstack/react-query";
import { Info, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useChanges } from "./changes.tsx";

const MODES: WanMode[] = ["failover", "load_balance"];
const EMPTY: WanConfig = { mode: "failover", wans: [], health: { targets: ["1.1.1.1", "9.9.9.9"], interval_s: 5, fail_count: 3, recover_count: 2 } };

const blank = (n: number): Wan => ({ interface: "", gateway: "", priority: n + 1, weight: 50, enabled: true });

function WanDialog(props: { initial: Wan; saving: boolean; onSave: (w: Wan) => Promise<boolean>; onClose: () => void }) {
  const { t } = useI18n();
  const editing = props.initial.interface !== "";
  const [w, setW] = useState(props.initial);
  const set = <K extends keyof Wan>(k: K, v: Wan[K]) => setW({ ...w, [k]: v });
  const ok = w.interface !== "" && w.gateway !== "" && Number.isInteger(w.priority) && Number.isInteger(w.weight);
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(editing ? "wanp.dialog.edit" : "wanp.dialog.add")}</DialogTitle>
          <DialogDescription>{t("wanp.dialog.desc")}</DialogDescription>
        </DialogHeader>
        <div>
          <FormRow label={t("wanp.field.interface")} htmlFor="wan-interface">
            <Input id="wan-interface" className="font-mono" disabled={editing} value={w.interface} onChange={(e) => set("interface", e.target.value.trim())} />
          </FormRow>
          <FormRow label={t("wanp.field.gateway")} htmlFor="wan-gateway" hint={t("wanp.field.gateway_hint")}>
            <Input id="wan-gateway" className="font-mono" value={w.gateway} onChange={(e) => set("gateway", e.target.value.trim())} />
          </FormRow>
          <FormRow label={t("wanp.field.priority")} htmlFor="wan-priority" hint={t("wanp.field.priority_hint")}>
            <Input id="wan-priority" inputMode="numeric" className="w-28 font-mono" value={String(w.priority)} onChange={(e) => set("priority", Number(e.target.value))} />
          </FormRow>
          <FormRow label={t("wanp.field.weight")} htmlFor="wan-weight" hint={t("wanp.field.weight_hint")}>
            <Input id="wan-weight" inputMode="numeric" className="w-28 font-mono" value={String(w.weight)} onChange={(e) => set("weight", Number(e.target.value))} />
          </FormRow>
          <FormRow label={t("wanp.field.enabled")}>
            <FormCheckbox id="wan-enabled" label={t("wanp.field.enabled")} checked={w.enabled} onChange={(v) => set("enabled", v)} />
          </FormRow>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            disabled={!ok || props.saving}
            onClick={() => void props.onSave(w).then((done) => done && props.onClose())}
          >
            {t("savebar.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function WanPage() {
  const { t, tDynamic } = useI18n();
  const session = useQuery(sessionQuery);
  const flow = useChanges<WanConfig>("wan", session.data?.user.role === "admin");
  const status = useQuery(wanStatusQuery);
  const [editing, setEditing] = useState<Wan | null>(null);
  const [targets, setTargets] = useState<string | null>(null);

  const cfg = flow.view?.pending ?? flow.view?.current ?? EMPTY;
  const edit = flow.canEdit;
  const up = new Set(status.data ?? []);
  const put = (next: WanConfig) => flow.save(next).then(() => true, () => false);
  const num = (k: "interval_s" | "fail_count" | "recover_count", v: string) => put({ ...cfg, health: { ...cfg.health, [k]: Number(v) } });

  return (
    <>
      <PageHeader title={t("wan.title")} subtitle={t("wan.subtitle")} />
      {flow.bar}
      {flow.available ? null : (
        <Alert>
          <Info />
          <AlertDescription>{t("wanp.unavailable")}</AlertDescription>
        </Alert>
      )}
      {flow.available && !flow.canEdit ? (
        <Alert>
          <Info />
          <AlertDescription>{t("wanp.read_only")}</AlertDescription>
        </Alert>
      ) : null}

      <Section title={t("wanp.policy.title")} desc={t("wanp.policy.desc")}>
        <FormRow label={t("wan.stat.mode")} hint={t(`wanp.mode.${cfg.mode}_hint`)}>
          <Select value={cfg.mode} disabled={!edit} onValueChange={(v) => void put({ ...cfg, mode: v as WanMode })}>
            <SelectTrigger aria-label={t("wan.stat.mode")} className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  {tDynamic(`wanp.mode.${m}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormRow>
      </Section>

      <Section
        title={t("wan.all.title")}
        desc={t("wan.all.desc")}
        flush
        actions={
          edit ? (
            <Button type="button" size="sm" onClick={() => setEditing(blank(cfg.wans.length))}>
              <Plus /> {t("wan.add")}
            </Button>
          ) : null
        }
      >
        {cfg.wans.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">{t("wanp.empty")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("wanp.field.interface")}</TableHead>
                <TableHead>{t("wanp.field.gateway")}</TableHead>
                <TableHead>{t("wanp.field.priority")}</TableHead>
                <TableHead>{t("wanp.field.weight")}</TableHead>
                <TableHead>{t("lan.col.status")}</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...cfg.wans]
                .sort((a, b) => a.priority - b.priority)
                .map((w) => (
                  <TableRow key={w.interface}>
                    <TableCell className="font-mono">{w.interface}</TableCell>
                    <TableCell className="font-mono">{w.gateway}</TableCell>
                    <TableCell>{w.priority}</TableCell>
                    <TableCell>{w.weight}</TableCell>
                    <TableCell>
                      {!w.enabled ? (
                        <Badge variant="outline">{t("wanp.status.disabled")}</Badge>
                      ) : up.has(w.interface) ? (
                        <Badge>{t("wanp.status.up")}</Badge>
                      ) : (
                        <Badge variant="destructive">{t("wanp.status.down")}</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {edit ? (
                        <div className="flex gap-1">
                          <Button type="button" size="icon" variant="ghost" aria-label={`${t("common.edit")} ${w.interface}`} onClick={() => setEditing(w)}>
                            <Pencil />
                          </Button>
                          <Button type="button" size="icon" variant="ghost" disabled={flow.saving} aria-label={t("common.remove_item", { item: w.interface })} onClick={() => void put({ ...cfg, wans: cfg.wans.filter((x) => x.interface !== w.interface) })}>
                            <Trash2 />
                          </Button>
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title={t("wanp.health.title")} desc={t("wanp.health.desc")}>
        <FormRow label={t("wan.hc.targets")} htmlFor="hc-targets" hint={t("wanp.health.targets_hint")}>
          <Input
            id="hc-targets"
            className="font-mono"
            disabled={!edit}
            value={targets ?? cfg.health.targets.join(", ")}
            onChange={(e) => setTargets(e.target.value)}
            onBlur={() => {
              if (targets === null) return;
              const list = targets.split(/[\s,]+/).filter(Boolean);
              setTargets(null);
              void put({ ...cfg, health: { ...cfg.health, targets: list } });
            }}
          />
        </FormRow>
        {(["interval_s", "fail_count", "recover_count"] as const).map((k) => (
          <FormRow key={k} label={t(`wanp.health.${k}`)} htmlFor={`hc-${k}`}>
            <Input id={`hc-${k}`} inputMode="numeric" className="w-28 font-mono" disabled={!edit} defaultValue={cfg.health[k]} key={`${k}-${cfg.health[k]}`} onBlur={(e) => e.target.value !== String(cfg.health[k]) && void num(k, e.target.value)} />
          </FormRow>
        ))}
      </Section>

      {editing ? (
        <WanDialog
          initial={editing}
          saving={flow.saving}
          onSave={(w) => put({ ...cfg, wans: [...cfg.wans.filter((x) => x.interface !== w.interface), w] })}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}
