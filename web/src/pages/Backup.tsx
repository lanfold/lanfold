import { postJson, putJson } from "@/api/client.ts";
import { backupQuery } from "@/api/queries.ts";
import type { BackupState } from "@/api/types.ts";
import { FormCheckbox, FormRow } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Download, HardDrive, Power, RefreshCw, Upload } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export function BackupPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(backupQuery);
  const [pathsDraft, setPathsDraft] = useState<string | null>(null);

  const saveMut = useMutation({
    mutationFn: (next: BackupState) => putJson<BackupState>("/system/backup", next),
    onSuccess: (res) => {
      qc.setQueryData(backupQuery.queryKey, res);
      setPathsDraft(null);
      toast.success(t("savebar.saved"));
    },
  });

  const createMut = useMutation({
    mutationFn: () => postJson<BackupState>("/system/backup/create"),
    onSuccess: (res) => {
      qc.setQueryData(backupQuery.queryKey, res);
      toast.success(t("backup.created"));
    },
  });

  return (
    <>
      <PageHeader title="Backup / Reboot" subtitle={t("backup.subtitle")} />

      <QueryState query={query} skeleton={420}>
        {(d) => (
          <>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4">
              <Section title={t("backup.create.title")} desc={t("backup.create.desc")}>
                <div className="flex flex-wrap gap-2 py-3.5">
                  <Button type="button" disabled={createMut.isPending} onClick={() => createMut.mutate()}>
                    <Download />
                    {t("backup.download")}
                  </Button>
                  <Button type="button" variant="outline" onClick={() => toast.info(t("backup.img_started"))}>
                    <HardDrive />
                    {t("backup.full_disk")}
                  </Button>
                </div>
                <FormRow label={t("backup.auto_daily")} hint={t("backup.auto_daily_hint")}>
                  <FormCheckbox
                    id="bk-auto"
                    checked={d.auto_daily}
                    onChange={(v) => saveMut.mutate({ ...d, auto_daily: v })}
                    label={t("common.enable")}
                  />
                </FormRow>
                <FormRow label={t("backup.remote_target")} htmlFor="bk-remote" hint={t("backup.remote_hint")}>
                  <Input
                    id="bk-remote"
                    value={d.remote_target}
                    onChange={(e) => saveMut.mutate({ ...d, remote_target: e.target.value })}
                    className="font-mono text-[13px]"
                  />
                </FormRow>
              </Section>

              <Section title="Restore" desc={t("backup.restore.desc")}>
                <div className="my-3.5 flex flex-col items-center gap-2 rounded-xl border border-dashed p-6 text-center">
                  <Upload className="size-5 text-muted-foreground" />
                  <span className="font-medium">{t("backup.restore.drop")}</span>
                  <span className="text-xs text-muted-foreground">{t("backup.restore.or")}</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => toast.info(t("backup.restore.pick"))}>
                    {t("backup.restore.choose")}
                  </Button>
                </div>
                <Alert variant="warning">
                  <AlertTriangle />
                  <AlertTitle>{t("backup.restore.warn_title")}</AlertTitle>
                  <AlertDescription>{t("backup.restore.warn_desc")}</AlertDescription>
                </Alert>
              </Section>
            </div>

            <Section
              title={t("backup.paths.title")}
              desc={t("backup.paths.desc")}
              flush
              actions={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => saveMut.mutate({ ...d, paths: pathsDraft ?? d.paths })}
                >
                  {t("savebar.save")}
                </Button>
              }
            >
              <Textarea
                aria-label={t("backup.paths.title")}
                value={pathsDraft ?? d.paths}
                onChange={(e) => setPathsDraft(e.target.value)}
                rows={7}
                className="rounded-none border-0 px-5 py-3.5 font-mono text-[12.5px] leading-relaxed focus-visible:ring-0"
              />
            </Section>

            <Section title={t("backup.archives.title")} flush>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("backup.col.file")}</TableHead>
                    <TableHead className="text-right">{t("containers.col.size")}</TableHead>
                    <TableHead>{t("wan.history.time")}</TableHead>
                    <TableHead className="text-right">
                      <span className="sr-only">{t("common.actions")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.archives.map((a) => (
                    <TableRow key={a.name}>
                      <TableCell className="font-mono text-xs text-muted-foreground">{a.name}</TableCell>
                      <TableCell className="text-right">{a.size}</TableCell>
                      <TableCell>{a.time}</TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => toast.info(`Download ${a.name}`)}
                          >
                            <Download />
                            {t("backup.get")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => toast.warning(t("backup.restore_queued", { name: a.name }))}
                          >
                            Restore
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>

            <Section title={t("backup.power.title")}>
              <div className="flex flex-col gap-3 py-3.5">
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" onClick={() => toast.warning(t("backup.reboot_sent"))}>
                    <RefreshCw />
                    {t("backup.reboot")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="border-danger-border text-danger-foreground hover:bg-danger-background"
                    onClick={() => toast.warning(t("backup.shutdown_sent"))}
                  >
                    <Power />
                    {t("backup.shutdown")}
                  </Button>
                </div>
                <span className="text-[13px] text-muted-foreground">{t("backup.power.hint")}</span>
              </div>
            </Section>
          </>
        )}
      </QueryState>
    </>
  );
}
