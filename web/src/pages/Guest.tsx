import { postJson, putJson } from "@/api/client.ts";
import { guestQuery } from "@/api/queries.ts";
import type { GuestState } from "@/api/types.ts";
import { FormCheckbox, FormRow, FormSwitch, Savebar } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge, ZoneBadge } from "@/components/status.tsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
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
import { useI18n } from "@/i18n/index.tsx";
import { formatBytes } from "@/lib/format.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy, Plus, QrCode, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

function randomPassphrase() {
  const words = ["blue", "river", "mint", "cloud", "pine", "sun", "lake", "wind"];
  const a = words[Math.floor(Math.random() * words.length)] ?? "blue";
  const b = words[Math.floor(Math.random() * words.length)] ?? "river";
  const n = Math.floor(10 + Math.random() * 89);
  return `${a}-${b}-${n}`;
}

export function GuestPage() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(guestQuery);
  const [draft, setDraft] = useState<GuestState | null>(null);
  const [dirty, setDirty] = useState(false);

  const updateDraft = (fn: (prev: GuestState) => GuestState) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: GuestState) => putJson<GuestState>("/guest", state),
    onSuccess: (res) => {
      qc.setQueryData(guestQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: GuestState) => postJson<GuestState>("/guest/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(guestQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<GuestState>("/guest/reset"),
    onSuccess: (res) => {
      qc.setQueryData(guestQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  const toggleCell = (val: "allow" | "deny" | "self") => (val === "self" ? "self" : val === "allow" ? "deny" : "allow");

  return (
    <>
      <PageHeader title={t("guest.title")} subtitle={t("guest.subtitle")} />

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;

          return (
            <>
              <Section
                title="Networks"
                desc={t("guest.networks.desc")}
                flush
                actions={
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      updateDraft((p) => ({
                        ...p,
                        networks: [
                          ...p.networks,
                          {
                            id: `gn-${Date.now()}`,
                            name: "iot",
                            subnet: `10.${30 + p.networks.length * 10}.0.0/24`,
                            vlan: String(30 + p.networks.length * 10),
                            ports: `eth0.${30 + p.networks.length * 10}`,
                            clients: 0,
                            status: "warn",
                            status_label: t("guest.vlan_pending"),
                          },
                        ],
                      }))
                    }
                  >
                    <Plus />
                    {t("guest.add_network")}
                  </Button>
                }
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[16%]">Network</TableHead>
                      <TableHead className="w-[16%]">Subnet</TableHead>
                      <TableHead className="w-[8%]">VLAN</TableHead>
                      <TableHead className="w-[24%]">{t("guest.col.ports")}</TableHead>
                      <TableHead className="w-[8%] text-right">Clients</TableHead>
                      <TableHead className="w-[12%]">{t("lan.col.status")}</TableHead>
                      <TableHead className="w-[16%] text-right">
                        <span className="sr-only">{t("common.actions")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {s.networks.map((n) => (
                      <TableRow key={n.id}>
                        <TableCell>
                          {n.name === "lan" ? (
                            <ZoneBadge zone="lan" />
                          ) : n.name === "guest" ? (
                            <ZoneBadge zone="docker" />
                          ) : (
                            <ZoneBadge zone="vpn" />
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-[13px]">{n.subnet}</TableCell>
                        <TableCell className="font-mono text-[13px]">{n.vlan}</TableCell>
                        <TableCell>{n.ports}</TableCell>
                        <TableCell className="text-right">{n.clients}</TableCell>
                        <TableCell>
                          <StatusBadge health={n.status === "active" ? "ok" : "warn"}>{n.status_label}</StatusBadge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-sm"
                            className="border-danger-border text-danger-foreground hover:bg-danger-background"
                            aria-label={t("common.delete")}
                            disabled={n.name === "lan"}
                            onClick={() =>
                              updateDraft((p) => ({
                                ...p,
                                networks: p.networks.filter((x) => x.id !== n.id),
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

              <Section title={t("guest.matrix.title")} desc={t("guest.matrix.desc")} flush>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[20%]">{t("guest.matrix.from_to")}</TableHead>
                      <TableHead className="w-[16%]">lan</TableHead>
                      <TableHead className="w-[16%]">guest</TableHead>
                      <TableHead className="w-[16%]">iot</TableHead>
                      <TableHead className="w-[16%]">Internet</TableHead>
                      <TableHead className="w-[16%]">Router</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {s.matrix.map((row) => (
                      <TableRow key={row.from}>
                        <TableCell className="font-semibold">{row.from}</TableCell>
                        {(["to_lan", "to_guest", "to_iot"] as const).map((col) => {
                          const v = row[col];
                          if (v === "self") {
                            return (
                              <TableCell key={col} className="text-muted-foreground">
                                —
                              </TableCell>
                            );
                          }
                          return (
                            <TableCell key={col}>
                              <button
                                type="button"
                                className="cursor-pointer"
                                onClick={() =>
                                  updateDraft((p) => ({
                                    ...p,
                                    matrix: p.matrix.map((m) =>
                                      m.from === row.from ? { ...m, [col]: toggleCell(m[col]) } : m,
                                    ),
                                  }))
                                }
                              >
                                <StatusBadge health={v === "allow" ? "ok" : "bad"}>
                                  {v === "allow" ? t("guest.allow") : t("guest.deny")}
                                </StatusBadge>
                              </button>
                            </TableCell>
                          );
                        })}
                        <TableCell>
                          <StatusBadge health={row.to_internet === "allow" ? "ok" : row.to_internet === "limited" ? "warn" : "bad"}>
                            {row.to_internet === "allow" ? t("guest.allow") : row.to_internet === "limited" ? t("guest.limited") : t("guest.deny")}
                          </StatusBadge>
                        </TableCell>
                        <TableCell>
                          <StatusBadge health={row.to_router === "All ports" ? "ok" : "warn"}>{row.to_router}</StatusBadge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>

              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4">
                <Section title="Guest WiFi">
                  <FormRow label={t("guest.wifi.enable")}>
                    <FormSwitch
                      checked={s.wifi.enabled}
                      label={t("guest.wifi.enable")}
                      onChange={(v) => updateDraft((p) => ({ ...p, wifi: { ...p.wifi, enabled: v } }))}
                    />
                  </FormRow>
                  <FormRow label="Radio" htmlFor="gw-radio">
                    <Select value={s.wifi.radio} onValueChange={(v) => updateDraft((p) => ({ ...p, wifi: { ...p.wifi, radio: v } }))}>
                      <SelectTrigger id="gw-radio" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="radio0 (onboard) · Access Point">radio0 (onboard) · Access Point</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label="SSID" htmlFor="gw-ssid">
                    <Input
                      id="gw-ssid"
                      value={s.wifi.ssid}
                      onChange={(e) => updateDraft((p) => ({ ...p, wifi: { ...p.wifi, ssid: e.target.value } }))}
                    />
                  </FormRow>
                  <FormRow label={t("guest.wifi.password")} hint={t("guest.wifi.password_hint")}>
                    <div className="flex gap-1.5">
                      <Input
                        aria-label={t("guest.wifi.password")}
                        value={s.wifi.password}
                        onChange={(e) => updateDraft((p) => ({ ...p, wifi: { ...p.wifi, password: e.target.value } }))}
                        className="font-mono text-[13px]"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => updateDraft((p) => ({ ...p, wifi: { ...p.wifi, password: randomPassphrase() } }))}
                      >
                        <RefreshCw />
                        {t("guest.wifi.reroll")}
                      </Button>
                    </div>
                  </FormRow>
                  <FormRow label={t("guest.wifi.share")}>
                    <div className="flex flex-wrap items-center gap-3.5">
                      <div className="flex size-28 items-center justify-center rounded-xl border bg-background">
                        <QrCode className="size-20 text-foreground" />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            void navigator.clipboard?.writeText(`WIFI:T:WPA;S:${s.wifi.ssid};P:${s.wifi.password};;`);
                            toast.success(t("guest.wifi.copied"));
                          }}
                        >
                          <Copy />
                          {t("guest.wifi.copy_link")}
                        </Button>
                      </div>
                    </div>
                  </FormRow>
                  <FormRow label="Client isolation" hint={t("guest.wifi.isolation_hint")}>
                    <FormCheckbox
                      id="gw-iso"
                      checked={s.wifi.client_isolation}
                      onChange={(v) => updateDraft((p) => ({ ...p, wifi: { ...p.wifi, client_isolation: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("guest.wifi.rate_limit")} htmlFor="gw-rate">
                    <Input
                      id="gw-rate"
                      value={s.wifi.rate_limit}
                      onChange={(e) => updateDraft((p) => ({ ...p, wifi: { ...p.wifi, rate_limit: e.target.value } }))}
                      className="w-48"
                    />
                  </FormRow>
                  <FormRow label={t("guest.wifi.splash")}>
                    <FormCheckbox
                      id="gw-splash"
                      checked={s.wifi.splash_page}
                      onChange={(v) => updateDraft((p) => ({ ...p, wifi: { ...p.wifi, splash_page: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                </Section>

                <Section
                  title={t("guest.clients.title")}
                  flush
                  actions={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="border-danger-border text-danger-foreground hover:bg-danger-background"
                      disabled={s.clients.length === 0}
                      onClick={() => {
                        updateDraft((p) => ({ ...p, clients: [] }));
                        toast.success(t("guest.clients.kicked"));
                      }}
                    >
                      {t("guest.clients.kick_all")}
                    </Button>
                  }
                >
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("devices.col.device")}</TableHead>
                        <TableHead>IP</TableHead>
                        <TableHead className="text-right">{t("devices.col.today")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.clients.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={3} className="py-6 text-center text-muted-foreground">
                            {t("state.empty")}
                          </TableCell>
                        </TableRow>
                      ) : (
                        s.clients.map((c) => (
                          <TableRow key={c.ip}>
                            <TableCell>{c.name}</TableCell>
                            <TableCell className="font-mono text-[13px]">{c.ip}</TableCell>
                            <TableCell className="text-right">{formatBytes(c.today_b, lang)}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </Section>
              </div>

              <Alert variant="warning">
                <AlertTriangle />
                <AlertTitle>{t("guest.iot_warning_title")}</AlertTitle>
                <AlertDescription>{t("guest.iot_warning_desc")}</AlertDescription>
              </Alert>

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
