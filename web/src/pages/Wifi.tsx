import { postJson, putJson } from "@/api/client.ts";
import { wifiQuery } from "@/api/queries.ts";
import type { WifiIface, WifiRadio, WifiState } from "@/api/types.ts";
import { FormCheckbox, FormRow, Savebar } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, RefreshCw, Search, Trash2, Wifi } from "lucide-react";
import { Fragment, useState } from "react";
import { toast } from "sonner";

function SignalBars({ dbm }: { dbm: number }) {
  const bars = dbm >= -55 ? 4 : dbm >= -67 ? 3 : dbm >= -78 ? 2 : 1;
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="18" height="12" viewBox="0 0 18 12" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <rect
            key={i}
            x={i * 5}
            y={9 - i * 3}
            width="3"
            height={3 + i * 3}
            rx="1"
            className={i < bars ? "fill-primary" : "fill-muted"}
          />
        ))}
      </svg>
      <span className="font-mono text-[13px]">{dbm} dBm</span>
    </span>
  );
}

export function WifiPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(wifiQuery);
  const [draft, setDraft] = useState<WifiState | null>(null);
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState<{ radioId: string; iface: WifiIface } | null>(null);

  const updateDraft = (fn: (prev: WifiState) => WifiState) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: WifiState) => putJson<WifiState>("/wifi", state),
    onSuccess: (res) => {
      qc.setQueryData(wifiQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: WifiState) => postJson<WifiState>("/wifi/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(wifiQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<WifiState>("/wifi/reset"),
    onSuccess: (res) => {
      qc.setQueryData(wifiQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  const scanMut = useMutation({
    mutationFn: () => postJson<WifiState>("/wifi/scan"),
    onSuccess: (res) => {
      qc.setQueryData(wifiQuery.queryKey, res);
      toast.success(t("wifi.scan_done"));
    },
  });

  return (
    <>
      <PageHeader title={t("wifi.title")} subtitle={t("wifi.subtitle")} />

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;
          const primaryRadio = s.radios[0];

          return (
            <>
              <Card className="gap-0 overflow-hidden py-0">
                {s.radios.map((radio, idx) => (
                  <Fragment key={radio.id}>
                    {idx > 0 ? <div className="border-t" /> : null}
                    <div className="flex flex-wrap items-center gap-3 border-b bg-muted/40 px-5 py-4">
                      <Wifi className="size-5 shrink-0 text-muted-foreground" />
                      <div className="flex min-w-[260px] flex-1 flex-col gap-0.5">
                        <span className="font-semibold">
                          {radio.id}{" "}
                          <span className="font-normal text-muted-foreground">
                            · {radio.hardware} · {radio.driver}
                          </span>
                        </span>
                        <span className="text-[13px] text-muted-foreground">{radio.summary}</span>
                      </div>
                      {radio.enabled ? (
                        <div className="flex flex-wrap gap-1.5">
                          <Button type="button" variant="outline" size="sm" onClick={() => toast.info(t("wifi.restarted", { id: radio.id }))}>
                            <RefreshCw />
                            Restart
                          </Button>
                          <Button type="button" variant="outline" size="sm" disabled={scanMut.isPending} onClick={() => scanMut.mutate()}>
                            <Search />
                            Scan
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              const newIface: WifiIface = {
                                id: `wifi-${Date.now()}`,
                                mode: "Client",
                                essid: "NewNetwork",
                                bssid: "",
                                encryption: "WPA2-PSK",
                                network: "uplink",
                                signal_dbm: -60,
                                rate: "—",
                                connected: false,
                                enabled: true,
                                mac_mode: "permanent",
                                auto_connect: true,
                              };
                              updateDraft((p) => ({
                                ...p,
                                radios: p.radios.map((r) =>
                                  r.id === radio.id ? { ...r, ifaces: [...r.ifaces, newIface] } : r,
                                ),
                              }));
                              setEditing({ radioId: radio.id, iface: newIface });
                            }}
                          >
                            <Plus />
                            {t("wifi.add_network")}
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            updateDraft((p) => ({
                              ...p,
                              radios: p.radios.map((r) => (r.id === radio.id ? { ...r, enabled: true } : r)),
                            }))
                          }
                        >
                          {t("common.enable")}
                        </Button>
                      )}
                    </div>

                    {radio.ifaces.length > 0 ? (
                      radio.ifaces.map((iface) => (
                        <div
                          key={iface.id}
                          className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4 pl-12"
                        >
                          <div className="flex min-w-[260px] flex-1 flex-col gap-1">
                            <span className="flex flex-wrap items-center gap-2 font-medium">
                              {iface.mode} “{iface.essid}”
                              <StatusBadge health={iface.enabled && iface.connected ? "ok" : "off"}>
                                {iface.enabled && iface.connected ? t("wifi.connected") : t("wifi.disabled")}
                              </StatusBadge>
                            </span>
                            <span className="text-[13px] text-muted-foreground">
                              BSSID <span className="font-mono">{iface.bssid || "auto"}</span> · {iface.encryption} · network:{" "}
                              {iface.network}
                            </span>
                          </div>
                          <div className="flex flex-col gap-0.5 text-[13px]">
                            <SignalBars dbm={iface.signal_dbm} />
                            <span className="text-xs text-muted-foreground">{iface.rate}</span>
                          </div>
                          <div className="flex gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                updateDraft((p) => ({
                                  ...p,
                                  radios: p.radios.map((r) =>
                                    r.id === radio.id
                                      ? {
                                          ...r,
                                          ifaces: r.ifaces.map((i) =>
                                            i.id === iface.id ? { ...i, enabled: !i.enabled } : i,
                                          ),
                                        }
                                      : r,
                                  ),
                                }))
                              }
                            >
                              {iface.enabled ? t("wifi.disable") : t("common.enable")}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setEditing({ radioId: radio.id, iface })}
                            >
                              <Pencil />
                              {t("common.edit")}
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
                                  radios: p.radios.map((r) =>
                                    r.id === radio.id
                                      ? { ...r, ifaces: r.ifaces.filter((i) => i.id !== iface.id) }
                                      : r,
                                  ),
                                }))
                              }
                            >
                              <Trash2 />
                            </Button>
                          </div>
                        </div>
                      ))
                    ) : radio.note ? (
                      <div className="px-5 py-4 pl-12 text-sm text-muted-foreground">{radio.note}</div>
                    ) : null}
                  </Fragment>
                ))}
              </Card>

              <Section
                title={t("wifi.scan.title")}
                desc={`${s.scan_radio} · ${t("wifi.scan.found", { n: s.scan.length })} · ${s.scan_time}`}
                flush
                actions={
                  <Button type="button" variant="outline" size="sm" disabled={scanMut.isPending} onClick={() => scanMut.mutate()}>
                    <RefreshCw />
                    {t("wifi.scan.rescan")}
                  </Button>
                }
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[14%]">{t("wifi.scan.col_signal")}</TableHead>
                      <TableHead className="w-[26%]">SSID</TableHead>
                      <TableHead className="w-[14%]">Channel</TableHead>
                      <TableHead className="w-[10%]">Mode</TableHead>
                      <TableHead className="w-[18%]">BSSID</TableHead>
                      <TableHead className="w-[10%]">Encryption</TableHead>
                      <TableHead className="w-[8%] text-right">
                        <span className="sr-only">{t("common.actions")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {s.scan.map((net) => (
                      <TableRow key={`${net.bssid}-${net.channel}`}>
                        <TableCell>
                          <SignalBars dbm={net.signal_dbm} />
                        </TableCell>
                        <TableCell>
                          <span className="inline-flex items-center gap-1.5">
                            {net.ssid}
                            {net.in_use ? <Badge variant="outline">{t("wifi.in_use")}</Badge> : null}
                          </span>
                        </TableCell>
                        <TableCell>{net.channel}</TableCell>
                        <TableCell>{net.mode}</TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">{net.bssid}</TableCell>
                        <TableCell>{net.encryption}</TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              if (!primaryRadio) return;
                              const next: WifiIface = {
                                id: `wifi-${Date.now()}`,
                                mode: "Client",
                                essid: net.ssid,
                                bssid: net.bssid,
                                encryption: net.encryption === "open" ? "none" : "WPA2-PSK",
                                network: "uplink",
                                signal_dbm: net.signal_dbm,
                                rate: "—",
                                connected: false,
                                enabled: true,
                                mac_mode: "permanent",
                                auto_connect: true,
                              };
                              setEditing({ radioId: primaryRadio.id, iface: next });
                            }}
                          >
                            Join
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>

              <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
                {editing ? (
                  <WifiIfaceModal
                    key={editing.iface.id}
                    radioId={editing.radioId}
                    iface={editing.iface}
                    onCancel={() => setEditing(null)}
                    onSave={(updated) => {
                      updateDraft((p) => ({
                        ...p,
                        radios: p.radios.map((r) => {
                          if (r.id !== editing.radioId) return r;
                          const exists = r.ifaces.some((i) => i.id === updated.id);
                          return {
                            ...r,
                            ifaces: exists
                              ? r.ifaces.map((i) => (i.id === updated.id ? updated : i))
                              : [...r.ifaces, updated],
                          };
                        }),
                      }));
                      setEditing(null);
                    }}
                  />
                ) : null}
              </Dialog>

              {primaryRadio ? (
                <RadioConfigSection
                  radio={primaryRadio}
                  onChange={(updated) =>
                    updateDraft((p) => ({
                      ...p,
                      radios: p.radios.map((r) => (r.id === updated.id ? updated : r)),
                    }))
                  }
                />
              ) : null}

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

function WifiIfaceModal(props: {
  radioId: string;
  iface: WifiIface;
  onCancel: () => void;
  onSave: (iface: WifiIface) => void;
}) {
  const { t } = useI18n();
  const [local, setLocal] = useState<WifiIface>(props.iface);

  return (
    <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{t("wifi.editor.title", { ssid: props.iface.essid })}</DialogTitle>
        <DialogDescription>
          {props.radioId} · wifi-iface “{props.iface.network}”
        </DialogDescription>
      </DialogHeader>
      <div className="py-1">
        <FormRow label="Mode" htmlFor="wf-mode">
          <Select value={local.mode} onValueChange={(v) => setLocal({ ...local, mode: v as WifiIface["mode"] })}>
            <SelectTrigger id="wf-mode" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="Client">Client</SelectItem>
              <SelectItem value="Access Point">Access Point</SelectItem>
              <SelectItem value="Ad-Hoc">Ad-Hoc</SelectItem>
              <SelectItem value="Monitor">Monitor</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>
        <FormRow label="ESSID" htmlFor="wf-essid">
          <Input id="wf-essid" value={local.essid} onChange={(e) => setLocal({ ...local, essid: e.target.value })} />
        </FormRow>
        <FormRow label="BSSID" htmlFor="wf-bssid" hint={t("wifi.editor.bssid_hint")}>
          <Input
            id="wf-bssid"
            value={local.bssid}
            onChange={(e) => setLocal({ ...local, bssid: e.target.value })}
            placeholder="auto (roaming)"
            className="font-mono text-[13px]"
          />
        </FormRow>
        <FormRow label="Network" htmlFor="wf-net">
          <Select value={local.network} onValueChange={(v) => setLocal({ ...local, network: v })}>
            <SelectTrigger id="wf-net" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="uplink">uplink</SelectItem>
              <SelectItem value="lan">lan</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>
        <FormRow label="Encryption" htmlFor="wf-enc">
          <Select value={local.encryption} onValueChange={(v) => setLocal({ ...local, encryption: v })}>
            <SelectTrigger id="wf-enc" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="WPA2-PSK">WPA2-PSK</SelectItem>
              <SelectItem value="WPA3-SAE">WPA3-SAE</SelectItem>
              <SelectItem value="WPA2/WPA3 mixed">WPA2/WPA3 mixed</SelectItem>
              <SelectItem value="none">None</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>
        <FormRow label="MAC address" htmlFor="wf-mac" hint={t("wifi.editor.mac_hint")}>
          <Select
            value={local.mac_mode}
            onValueChange={(v) => setLocal({ ...local, mac_mode: v as WifiIface["mac_mode"] })}
          >
            <SelectTrigger id="wf-mac" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="permanent">Permanent hardware MAC</SelectItem>
              <SelectItem value="random">Randomize each connection</SelectItem>
              <SelectItem value="custom">Custom</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>
        <FormRow label="Auto-connect" hint={t("wifi.editor.autoconnect_hint")}>
          <FormCheckbox
            id="wf-autoconnect"
            checked={local.auto_connect}
            onChange={(v) => setLocal({ ...local, auto_connect: v })}
            label={t("common.enable")}
          />
        </FormRow>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" size="sm" onClick={props.onCancel}>
          {t("common.cancel")}
        </Button>
        <Button type="button" size="sm" onClick={() => props.onSave(local)}>
          {t("savebar.save")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function RadioConfigSection(props: { radio: WifiRadio; onChange: (r: WifiRadio) => void }) {
  const { t } = useI18n();
  const r = props.radio;
  return (
    <Section title={`Device Configuration (${r.id})`} desc={t("wifi.radio.desc")}>
      <FormRow label="Band / Mode" htmlFor="rc-band">
        <Select value={r.band_mode} onValueChange={(v) => props.onChange({ ...r, band_mode: v })}>
          <SelectTrigger id="rc-band" className="w-60 max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="2.4 GHz · N">2.4 GHz · N</SelectItem>
            <SelectItem value="5 GHz · AC">5 GHz · AC</SelectItem>
          </SelectContent>
        </Select>
      </FormRow>
      <FormRow label="Channel" htmlFor="rc-chan">
        <Select value={r.channel} onValueChange={(v) => props.onChange({ ...r, channel: v })}>
          <SelectTrigger id="rc-chan" className="w-60 max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">Auto (follow AP)</SelectItem>
            <SelectItem value="44">44 (5.220 GHz)</SelectItem>
            <SelectItem value="149">149 (5.745 GHz)</SelectItem>
          </SelectContent>
        </Select>
      </FormRow>
      <FormRow label="Country code" htmlFor="rc-country">
        <Select value={r.country} onValueChange={(v) => props.onChange({ ...r, country: v })}>
          <SelectTrigger id="rc-country" className="w-60 max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="TH - Thailand">TH - Thailand</SelectItem>
            <SelectItem value="US - United States">US - United States</SelectItem>
            <SelectItem value="JP - Japan">JP - Japan</SelectItem>
          </SelectContent>
        </Select>
      </FormRow>
      <FormRow label="Transmit power" htmlFor="rc-tx">
        <Select value={r.tx_power} onValueChange={(v) => props.onChange({ ...r, tx_power: v })}>
          <SelectTrigger id="rc-tx" className="w-60 max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto (20 dBm)">auto (20 dBm)</SelectItem>
            <SelectItem value="17 dBm">17 dBm</SelectItem>
            <SelectItem value="14 dBm">14 dBm</SelectItem>
          </SelectContent>
        </Select>
      </FormRow>
      <FormRow label="Power saving" hint={t("wifi.radio.powersave_hint")}>
        <FormCheckbox
          id="rc-ps"
          checked={r.power_saving}
          onChange={(v) => props.onChange({ ...r, power_saving: v })}
          label={t("common.enable")}
        />
      </FormRow>
    </Section>
  );
}
