import { postJson } from "@/api/client.ts";
import { softwareQuery } from "@/api/queries.ts";
import type { SoftwareState } from "@/api/types.ts";
import { PageHeader, Section, Stat } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Info, Plus, RefreshCw, Search, Upload } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Tab = "updates" | "installed" | "available";

export function SoftwarePage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(softwareQuery);
  const [tab, setTab] = useState<Tab>("updates");
  const [search, setSearch] = useState("");
  const [installName, setInstallName] = useState("");

  const refreshMut = useMutation({
    mutationFn: () => postJson<SoftwareState>("/system/software/refresh"),
    onSuccess: (res) => {
      qc.setQueryData(softwareQuery.queryKey, res);
      toast.success(t("sw.lists_updated"));
    },
  });

  const upgradeMut = useMutation({
    mutationFn: (name: string) => postJson<SoftwareState>("/system/software/upgrade", { name }),
    onSuccess: (res) => {
      qc.setQueryData(softwareQuery.queryKey, res);
      toast.success(t("sw.upgraded"));
    },
  });

  return (
    <>
      <PageHeader
        title="Software"
        subtitle={t("sw.subtitle")}
        actions={
          <Button type="button" variant="outline" size="sm" disabled={refreshMut.isPending} onClick={() => refreshMut.mutate()}>
            <RefreshCw />
            Update lists
          </Button>
        }
      />

      <QueryState query={query} skeleton={420}>
        {(d) => {
          const q = search.trim().toLowerCase();
          const filteredUpdates = d.updates.filter((u) => !q || u.name.toLowerCase().includes(q));
          const filteredInstalled = d.installed.filter((p) => !q || p.name.toLowerCase().includes(q));
          const filteredAvailable = d.available.filter((p) => !q || p.name.toLowerCase().includes(q));

          return (
            <>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
                <Stat
                  label={t("sw.stat.pending")}
                  value={String(d.summary.pending)}
                  sub={`security ${d.summary.security} · ${t("sw.reboot_count", { n: d.summary.reboot_required })}`}
                />
                <Stat
                  label={t("sw.stat.installed")}
                  value={`${d.summary.installed_count} packages`}
                  sub={`+ ${d.summary.containers_count} containers`}
                />
                <Stat label="Package lists" value={d.summary.lists_age} sub={t("sw.stat.lists_sub")} />
                <Stat label={t("sw.stat.free")} value={d.summary.free_gb} sub="on /" />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
                  <TabsList>
                    <TabsTrigger value="updates">Updates</TabsTrigger>
                    <TabsTrigger value="installed">Installed</TabsTrigger>
                    <TabsTrigger value="available">Available</TabsTrigger>
                  </TabsList>
                </Tabs>
                <span className="flex-1" />
                <div className="relative w-full max-w-[280px]">
                  <Search className="pointer-events-none absolute top-2.5 left-3 size-3.5 text-muted-foreground" />
                  <Input
                    aria-label={t("sw.search")}
                    placeholder={t("sw.search")}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="pl-8"
                  />
                </div>
              </div>

              {tab === "updates" && (
                <>
                  <Section
                    title={t("sw.stat.pending")}
                    desc={`package manager: ${d.manager}`}
                    flush
                    actions={
                      <Button
                        type="button"
                        size="sm"
                        disabled={filteredUpdates.length === 0 || upgradeMut.isPending}
                        onClick={() => upgradeMut.mutate("all")}
                      >
                        <Download />
                        {t("sw.upgrade_all")}
                      </Button>
                    }
                  >
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Package</TableHead>
                          <TableHead>{t("sw.col.current")}</TableHead>
                          <TableHead>{t("sw.col.next")}</TableHead>
                          <TableHead className="text-right">{t("containers.col.size")}</TableHead>
                          <TableHead className="text-right">
                            <span className="sr-only">{t("common.actions")}</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredUpdates.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                              {t("sw.up_to_date")}
                            </TableCell>
                          </TableRow>
                        ) : (
                          filteredUpdates.map((u) => (
                            <TableRow key={u.name}>
                              <TableCell className="font-mono text-[13px]">{u.name}</TableCell>
                              <TableCell className="font-mono text-xs text-muted-foreground">{u.current}</TableCell>
                              <TableCell className="font-mono text-xs text-muted-foreground">{u.next}</TableCell>
                              <TableCell className="text-right">{u.size}</TableCell>
                              <TableCell className="text-right">
                                <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={upgradeMut.isPending}
                                    onClick={() => upgradeMut.mutate(u.name)}
                                  >
                                    Upgrade
                                  </Button>
                                  {u.security ? <StatusBadge health="bad">security</StatusBadge> : null}
                                  {u.reboot ? <StatusBadge health="warn">{t("sw.reboot")}</StatusBadge> : null}
                                </div>
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </Section>

                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(440px,100%),1fr))] gap-4">
                    <Section title={t("sw.install.title")}>
                      <div className="flex flex-col gap-3 py-3">
                        <label className="flex flex-col gap-1 text-sm font-medium">
                          {t("sw.install.name")}
                          <Input
                            value={installName}
                            onChange={(e) => setInstallName(e.target.value)}
                            placeholder="iperf3"
                            className="font-mono text-[13px]"
                          />
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={!installName.trim()}
                            onClick={() => {
                              toast.success(t("sw.installed_toast", { name: installName.trim() }));
                              setInstallName("");
                            }}
                          >
                            <Plus />
                            {t("sw.install.btn")}
                          </Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => toast.info(t("sw.upload_hint"))}>
                            <Upload />
                            {t("sw.install.upload")}
                          </Button>
                        </div>
                      </div>
                    </Section>

                    <Section title={t("sw.installed.title")} flush>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Package</TableHead>
                            <TableHead>Version</TableHead>
                            <TableHead className="text-right">{t("containers.col.size")}</TableHead>
                            <TableHead className="text-right">
                              <span className="sr-only">{t("common.actions")}</span>
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredInstalled.map((pkg) => (
                            <TableRow key={pkg.name}>
                              <TableCell className="font-mono text-[13px]">{pkg.name}</TableCell>
                              <TableCell className="font-mono text-xs text-muted-foreground">{pkg.version}</TableCell>
                              <TableCell className="text-right">{pkg.size}</TableCell>
                              <TableCell className="text-right">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="border-danger-border text-danger-foreground hover:bg-danger-background"
                                  onClick={() => toast.info(`apt remove ${pkg.name}`)}
                                >
                                  Remove
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </Section>
                  </div>
                </>
              )}

              {tab === "installed" && (
                <Section title="Installed" flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Package</TableHead>
                        <TableHead>Version</TableHead>
                        <TableHead className="text-right">{t("containers.col.size")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredInstalled.map((pkg) => (
                        <TableRow key={pkg.name}>
                          <TableCell className="font-mono text-[13px]">{pkg.name}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{pkg.version}</TableCell>
                          <TableCell className="text-right">{pkg.size}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>
              )}

              {tab === "available" && (
                <Section title="Available" flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Package</TableHead>
                        <TableHead>Version</TableHead>
                        <TableHead>{t("startup.col.desc")}</TableHead>
                        <TableHead className="text-right">
                          <span className="sr-only">{t("common.actions")}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredAvailable.map((pkg) => (
                        <TableRow key={pkg.name}>
                          <TableCell className="font-mono text-[13px]">{pkg.name}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{pkg.version}</TableCell>
                          <TableCell className="text-[13px] text-muted-foreground">{pkg.desc}</TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => toast.success(t("sw.installed_toast", { name: pkg.name }))}
                            >
                              <Plus />
                              {t("sw.install.btn")}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>
              )}

              <Alert>
                <Info />
                <AlertTitle>Auto update</AlertTitle>
                <AlertDescription>{t("sw.auto_update_desc")}</AlertDescription>
              </Alert>
            </>
          );
        }}
      </QueryState>
    </>
  );
}
