import { postJson, putJson } from "@/api/client.ts";
import { systemSettingsQuery } from "@/api/queries.ts";
import type { SystemSettingsState } from "@/api/types.ts";
import { FormCheckbox, FormRow, Savebar, StringListInput } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

type Tab = "general" | "logging" | "ntp" | "hardware";

export function SettingsPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(systemSettingsQuery);
  const [tab, setTab] = useState<Tab>("general");
  const [draft, setDraft] = useState<SystemSettingsState | null>(null);
  const [dirty, setDirty] = useState(false);

  const updateDraft = (fn: (prev: SystemSettingsState) => SystemSettingsState) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: SystemSettingsState) => putJson<SystemSettingsState>("/system/settings", state),
    onSuccess: (res) => {
      qc.setQueryData(systemSettingsQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: SystemSettingsState) => postJson<SystemSettingsState>("/system/settings/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(systemSettingsQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<SystemSettingsState>("/system/settings/reset"),
    onSuccess: (res) => {
      qc.setQueryData(systemSettingsQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  const showAll = tab === "general";

  return (
    <>
      <PageHeader title="System" subtitle={t("sys.subtitle")} />

      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="logging">Logging</TabsTrigger>
            <TabsTrigger value="ntp">Time synchronization</TabsTrigger>
            <TabsTrigger value="hardware">Hardware</TabsTrigger>
          </TabsList>
        </Tabs>
        <Button type="button" variant="outline" size="sm" asChild>
          <Link to="/system/language">{t("nav.language")}</Link>
        </Button>
      </div>

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;

          return (
            <>
              {showAll && (
                <Section title="General">
                  <FormRow label={t("sys.local_time")}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[13px]">{s.general.local_time}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const now = new Date().toISOString().slice(0, 19).replace("T", " ");
                          updateDraft((p) => ({ ...p, general: { ...p.general, local_time: now } }));
                          toast.success(t("sys.synced_browser"));
                        }}
                      >
                        {t("sys.sync_browser")}
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => toast.success(t("sys.synced_ntp"))}>
                        {t("sys.sync_ntp")}
                      </Button>
                    </div>
                  </FormRow>
                  <FormRow label="Hostname" htmlFor="sys-host" hint={t("sys.hostname_hint")}>
                    <Input
                      id="sys-host"
                      value={s.general.hostname}
                      onChange={(e) => updateDraft((p) => ({ ...p, general: { ...p.general, hostname: e.target.value } }))}
                      className="w-60 font-mono text-[13px]"
                    />
                  </FormRow>
                  <FormRow label={t("sys.desc")} htmlFor="sys-desc">
                    <Input
                      id="sys-desc"
                      value={s.general.description}
                      onChange={(e) => updateDraft((p) => ({ ...p, general: { ...p.general, description: e.target.value } }))}
                    />
                  </FormRow>
                  <FormRow label="Timezone" htmlFor="sys-tz">
                    <Select
                      value={s.general.timezone}
                      onValueChange={(v) => updateDraft((p) => ({ ...p, general: { ...p.general, timezone: v } }))}
                    >
                      <SelectTrigger id="sys-tz" className="w-72 max-w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Asia/Bangkok (UTC+07:00)">Asia/Bangkok (UTC+07:00)</SelectItem>
                        <SelectItem value="UTC (UTC+00:00)">UTC (UTC+00:00)</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                </Section>
              )}

              {(showAll || tab === "logging" || tab === "ntp") && (
                <div className={showAll ? "grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4" : "flex flex-col gap-4"}>
                  {(showAll || tab === "logging") && (
                    <Section title="Logging">
                      <FormRow label={t("sys.log.storage")} htmlFor="sys-log-st" hint={t("sys.log.storage_hint")}>
                        <Select
                          value={s.logging.storage}
                          onValueChange={(v) =>
                            updateDraft((p) => ({
                              ...p,
                              logging: { ...p.logging, storage: v as SystemSettingsState["logging"]["storage"] },
                            }))
                          }
                        >
                          <SelectTrigger id="sys-log-st" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="volatile">RAM (volatile)</SelectItem>
                            <SelectItem value="persistent">Disk (persistent)</SelectItem>
                            <SelectItem value="auto">auto</SelectItem>
                          </SelectContent>
                        </Select>
                      </FormRow>
                      <FormRow label={t("sys.log.max_size")} htmlFor="sys-log-max">
                        <Input
                          id="sys-log-max"
                          value={s.logging.max_size}
                          onChange={(e) => updateDraft((p) => ({ ...p, logging: { ...p.logging, max_size: e.target.value } }))}
                          className="w-30 font-mono text-[13px]"
                        />
                      </FormRow>
                      <FormRow label="Remote syslog server" htmlFor="sys-syslog" hint={t("sys.log.syslog_hint")}>
                        <Input
                          id="sys-syslog"
                          value={s.logging.remote_syslog}
                          onChange={(e) =>
                            updateDraft((p) => ({ ...p, logging: { ...p.logging, remote_syslog: e.target.value } }))
                          }
                          placeholder="10.0.0.20:514"
                          className="font-mono text-[13px]"
                        />
                      </FormRow>
                      <FormRow label={t("sys.log.panel_level")} htmlFor="sys-log-lvl">
                        <Select
                          value={s.logging.panel_level}
                          onValueChange={(v) =>
                            updateDraft((p) => ({
                              ...p,
                              logging: { ...p.logging, panel_level: v as SystemSettingsState["logging"]["panel_level"] },
                            }))
                          }
                        >
                          <SelectTrigger id="sys-log-lvl" className="w-40">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="debug">debug</SelectItem>
                            <SelectItem value="info">info</SelectItem>
                            <SelectItem value="warning">warning</SelectItem>
                          </SelectContent>
                        </Select>
                      </FormRow>
                    </Section>
                  )}

                  {(showAll || tab === "ntp") && (
                    <Section title="Time synchronization">
                      <FormRow label="NTP client">
                        <FormCheckbox
                          id="sys-ntp-c"
                          checked={s.ntp.client}
                          onChange={(v) => updateDraft((p) => ({ ...p, ntp: { ...p.ntp, client: v } }))}
                          label={t("common.enable")}
                        />
                      </FormRow>
                      <FormRow label={t("sys.ntp.server")} hint={t("sys.ntp.server_hint")}>
                        <FormCheckbox
                          id="sys-ntp-s"
                          checked={s.ntp.server}
                          onChange={(v) => updateDraft((p) => ({ ...p, ntp: { ...p.ntp, server: v } }))}
                          label={t("common.enable")}
                        />
                      </FormRow>
                      <FormRow label="NTP servers">
                        <StringListInput
                          values={s.ntp.servers}
                          onChange={(v) => updateDraft((p) => ({ ...p, ntp: { ...p.ntp, servers: v } }))}
                          label="NTP servers"
                          placeholder={t("common.add_ellipsis")}
                          removeLabel={(item) => t("common.remove_item", { item })}
                          addLabel={t("common.add")}
                        />
                      </FormRow>
                      <FormRow label={t("lan.col.status")}>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge health={s.ntp.synced ? "ok" : "warn"}>
                            {s.ntp.synced ? "synchronized" : "unsynced"}
                          </StatusBadge>
                          <span className="text-xs text-muted-foreground">{s.ntp.sync_detail}</span>
                        </div>
                      </FormRow>
                    </Section>
                  )}
                </div>
              )}

              {(showAll || tab === "hardware") && (
                <Section title="Hardware" desc={t("sys.hw.desc", { board: s.hardware.board })}>
                  <FormRow label="ACT LED" htmlFor="sys-act">
                    <Select
                      value={s.hardware.act_led}
                      onValueChange={(v) => updateDraft((p) => ({ ...p, hardware: { ...p.hardware, act_led: v } }))}
                    >
                      <SelectTrigger id="sys-act" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mmc0">mmc0</SelectItem>
                        <SelectItem value="heartbeat">heartbeat</SelectItem>
                        <SelectItem value="none">off</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label="PWR LED" htmlFor="sys-pwr">
                    <Select
                      value={s.hardware.pwr_led}
                      onValueChange={(v) => updateDraft((p) => ({ ...p, hardware: { ...p.hardware, pwr_led: v } }))}
                    >
                      <SelectTrigger id="sys-pwr" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="default-on">default-on</SelectItem>
                        <SelectItem value="none">off</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label={t("sys.hw.fan")} htmlFor="sys-fan">
                    <Select
                      value={s.hardware.fan_policy}
                      onValueChange={(v) => updateDraft((p) => ({ ...p, hardware: { ...p.hardware, fan_policy: v } }))}
                    >
                      <SelectTrigger id="sys-fan" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">{t("wifi.disable")}</SelectItem>
                        <SelectItem value="60c">60 °C</SelectItem>
                        <SelectItem value="70c">70 °C</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label="Watchdog" hint={t("sys.hw.watchdog_hint")}>
                    <FormCheckbox
                      id="sys-wd"
                      checked={s.hardware.watchdog}
                      onChange={(v) => updateDraft((p) => ({ ...p, hardware: { ...p.hardware, watchdog: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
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
