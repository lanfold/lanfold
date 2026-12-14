import { postJson, putJson } from "@/api/client.ts";
import { languageSettingsQuery } from "@/api/queries.ts";
import type { LanguageSettingsState } from "@/api/types.ts";
import { FormCheckbox, FormRow, Savebar } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusDot } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Progress } from "@/components/ui/progress.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { cn } from "@/lib/utils.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, Upload } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Tab = "lang" | "format" | "translations";

const LANG_META: { code: LanguageSettingsState["selected"]; native: string; sub: string; pct: number; builtin: boolean }[] = [
  { code: "th", native: "ไทย", sub: "Thai", pct: 100, builtin: true },
  { code: "en", native: "English", sub: "Fallback", pct: 100, builtin: true },
  { code: "ja", native: "日本語", sub: "Japanese", pct: 62, builtin: false },
  { code: "zh-Hans", native: "简体中文", sub: "Chinese (Simplified)", pct: 41, builtin: false },
  { code: "lo", native: "ລາວ", sub: "Lao", pct: 18, builtin: false },
];

export function LanguagePage() {
  const { t, setLang } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(languageSettingsQuery);
  const [tab, setTab] = useState<Tab>("lang");
  const [draft, setDraft] = useState<LanguageSettingsState | null>(null);
  const [dirty, setDirty] = useState(false);

  const updateDraft = (fn: (prev: LanguageSettingsState) => LanguageSettingsState) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: LanguageSettingsState) => putJson<LanguageSettingsState>("/system/language", state),
    onSuccess: (res) => {
      qc.setQueryData(languageSettingsQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      if (res.selected === "th" || res.selected === "en") setLang(res.selected);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: LanguageSettingsState) => postJson<LanguageSettingsState>("/system/language/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(languageSettingsQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      if (res.selected === "th" || res.selected === "en") setLang(res.selected);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<LanguageSettingsState>("/system/language/reset"),
    onSuccess: (res) => {
      qc.setQueryData(languageSettingsQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  const showAll = tab === "lang";

  return (
    <>
      <PageHeader title={t("nav.language")} subtitle={t("lang.subtitle")} />

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList>
          <TabsTrigger value="lang">{t("lang.tab.lang")}</TabsTrigger>
          <TabsTrigger value="format">{t("lang.tab.format")}</TabsTrigger>
          <TabsTrigger value="translations">{t("lang.tab.translations")}</TabsTrigger>
        </TabsList>
      </Tabs>

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;

          return (
            <>
              {showAll && (
                <Section title={t("lang.panel.title")} desc={t("lang.panel.desc")}>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3 py-3.5">
                    {LANG_META.map((m) => {
                      const active = s.selected === m.code;
                      return (
                        <button
                          key={m.code}
                          type="button"
                          onClick={() => updateDraft((p) => ({ ...p, selected: m.code }))}
                          className={cn(
                            "flex cursor-pointer flex-col gap-2 rounded-xl border bg-card p-3.5 text-left transition-colors",
                            active ? "border-2 border-primary" : "border-border hover:bg-muted/40",
                          )}
                        >
                          <div className="flex items-center gap-2.5">
                            <span
                              className={cn(
                                "flex size-[18px] shrink-0 items-center justify-center rounded-full border",
                                active ? "border-primary bg-primary text-primary-foreground" : "border-input",
                              )}
                            >
                              {active ? <Check className="size-3" /> : null}
                            </span>
                            <span className="flex-1 font-semibold">{m.native}</span>
                            <span className="font-mono text-xs text-muted-foreground">{m.code}</span>
                          </div>
                          <span className="text-[12.5px] text-muted-foreground">{m.sub}</span>
                          <div className="flex items-center gap-2">
                            <Progress
                              value={m.pct}
                              className={cn("h-1.5 flex-1", m.pct < 100 && "[&>*]:bg-warning")}
                            />
                            <span className="font-mono text-xs">{m.pct}%</span>
                          </div>
                          <div>
                            <Badge variant="outline">
                              {!m.builtin ? <StatusDot health="warn" /> : null}
                              {m.builtin ? "built-in" : "community"}
                            </Badge>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <FormRow label={t("lang.default")} htmlFor="lg-def">
                    <Select
                      value={s.default_lang}
                      onValueChange={(v) => updateDraft((p) => ({ ...p, default_lang: v as "th" | "en" }))}
                    >
                      <SelectTrigger id="lg-def" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="th">ไทย</SelectItem>
                        <SelectItem value="en">English</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label={t("lang.per_user")}>
                    <FormCheckbox
                      id="lg-per-user"
                      checked={s.allow_per_user}
                      onChange={(v) => updateDraft((p) => ({ ...p, allow_per_user: v }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("lang.detect_browser")}>
                    <FormCheckbox
                      id="lg-browser"
                      checked={s.detect_browser}
                      onChange={(v) => updateDraft((p) => ({ ...p, detect_browser: v }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("lang.fallback")} htmlFor="lg-fb">
                    <Select
                      value={s.fallback}
                      onValueChange={(v) => updateDraft((p) => ({ ...p, fallback: v as "en" | "th" }))}
                    >
                      <SelectTrigger id="lg-fb" className="w-48">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="en">English</SelectItem>
                        <SelectItem value="th">ไทย</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                </Section>
              )}

              {(showAll || tab === "format") && (
                <div className={showAll ? "grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4" : "flex flex-col gap-4"}>
                  <Section title={t("lang.tab.format")}>
                    <FormRow label={t("lang.fmt.calendar")} htmlFor="lg-cal">
                      <Select
                        value={s.format.calendar}
                        onValueChange={(v) =>
                          updateDraft((p) => ({
                            ...p,
                            format: { ...p.format, calendar: v as LanguageSettingsState["format"]["calendar"] },
                          }))
                        }
                      >
                        <SelectTrigger id="lg-cal" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="be_in_th">{t("lang.fmt.calendar.be_in_th")}</SelectItem>
                          <SelectItem value="ad_always">{t("lang.fmt.calendar.ad")}</SelectItem>
                          <SelectItem value="be_always">{t("lang.fmt.calendar.be")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </FormRow>
                    <FormRow label={t("lang.fmt.time")} htmlFor="lg-time">
                      <Select
                        value={s.format.time_format}
                        onValueChange={(v) =>
                          updateDraft((p) => ({ ...p, format: { ...p.format, time_format: v as "24h" | "12h" } }))
                        }
                      >
                        <SelectTrigger id="lg-time" className="w-56">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="24h">24h (13:05)</SelectItem>
                          <SelectItem value="12h">12h (1:05 PM)</SelectItem>
                        </SelectContent>
                      </Select>
                    </FormRow>
                    <FormRow label={t("lang.fmt.speed")} htmlFor="lg-spd">
                      <Select
                        value={s.format.speed_unit}
                        onValueChange={(v) => updateDraft((p) => ({ ...p, format: { ...p.format, speed_unit: v } }))}
                      >
                        <SelectTrigger id="lg-spd" className="w-48">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Mbit/s">Mbit/s</SelectItem>
                          <SelectItem value="MB/s">MB/s</SelectItem>
                        </SelectContent>
                      </Select>
                    </FormRow>
                    <FormRow label={t("lang.fmt.size")} htmlFor="lg-sz">
                      <Select
                        value={s.format.size_unit}
                        onValueChange={(v) => updateDraft((p) => ({ ...p, format: { ...p.format, size_unit: v } }))}
                      >
                        <SelectTrigger id="lg-sz" className="w-48">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="GB">GB (1000)</SelectItem>
                          <SelectItem value="GiB">GiB (1024)</SelectItem>
                        </SelectContent>
                      </Select>
                    </FormRow>
                    <FormRow label={t("lang.fmt.temp")} htmlFor="lg-tmp">
                      <Select
                        value={s.format.temp_unit}
                        onValueChange={(v) => updateDraft((p) => ({ ...p, format: { ...p.format, temp_unit: v as "C" | "F" } }))}
                      >
                        <SelectTrigger id="lg-tmp" className="w-30">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="C">°C</SelectItem>
                          <SelectItem value="F">°F</SelectItem>
                        </SelectContent>
                      </Select>
                    </FormRow>
                  </Section>

                  <Section title={t("lang.preview.title")} desc={t("lang.preview.desc")} flush>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>
                            <span className="sr-only">Item</span>
                          </TableHead>
                          <TableHead>ไทย</TableHead>
                          <TableHead>English</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        <TableRow>
                          <TableCell className="text-muted-foreground">{t("lang.preview.datetime")}</TableCell>
                          <TableCell>จ. 14 ธ.ค. 2569 12:04</TableCell>
                          <TableCell>Mon, Dec 14, 2026 12:04</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="text-muted-foreground">{t("lang.preview.duration")}</TableCell>
                          <TableCell>3 วัน 4 ชม. 12 นาที</TableCell>
                          <TableCell>3d 4h 12m</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="text-muted-foreground">{t("lang.preview.size_speed")}</TableCell>
                          <TableCell>11.8 GB · 18.4 Mbit/s</TableCell>
                          <TableCell>11.8 GB · 18.4 Mbit/s</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="text-muted-foreground">{t("lang.preview.btn")}</TableCell>
                          <TableCell>
                            <Button type="button" size="sm">
                              บันทึก &amp; Apply
                            </Button>
                          </TableCell>
                          <TableCell>
                            <Button type="button" size="sm">
                              Save &amp; Apply
                            </Button>
                          </TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </Section>
                </div>
              )}

              {(showAll || tab === "translations") && (
                <Section title={t("lang.trans.title")} desc={t("lang.trans.desc")} flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("lang.tab.lang")}</TableHead>
                        <TableHead>{t("lang.trans.done")}</TableHead>
                        <TableHead className="text-right">{t("lang.trans.missing")}</TableHead>
                        <TableHead>{t("lang.trans.updated")}</TableHead>
                        <TableHead className="text-right">
                          <span className="sr-only">{t("common.actions")}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.translations.map((tr) => (
                        <TableRow key={tr.code}>
                          <TableCell>
                            {tr.name} <span className="font-mono text-xs text-muted-foreground">{tr.code}</span>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <Progress
                                value={tr.pct}
                                className={cn("h-1.5 min-w-[60px] flex-1", tr.pct < 100 && "[&>*]:bg-warning")}
                              />
                              <span className="w-8 text-right font-mono text-xs">{tr.pct}%</span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right">{tr.missing}</TableCell>
                          <TableCell>{tr.updated}</TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => toast.info(`Export ${tr.code}.json`)}
                            >
                              <Download />
                              .json
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <div className="border-t px-5 py-4">
                    <div className="flex flex-wrap items-center gap-3.5 rounded-xl border border-dashed p-4">
                      <Upload className="size-5 shrink-0 text-muted-foreground" />
                      <div className="flex min-w-[240px] flex-1 flex-col gap-0.5">
                        <span className="font-medium">{t("lang.trans.upload_title")}</span>
                        <span className="text-[12.5px] text-muted-foreground">{t("lang.trans.upload_desc")}</span>
                      </div>
                      <Button type="button" variant="outline" size="sm" onClick={() => toast.info("Downloaded template en.json")}>
                        <Download />
                        {t("lang.trans.template")}
                      </Button>
                      <Button type="button" size="sm" onClick={() => toast.info("Upload language pack")}>
                        <Upload />
                        {t("lang.trans.upload")}
                      </Button>
                    </div>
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
            </>
          );
        }}
      </QueryState>
    </>
  );
}
