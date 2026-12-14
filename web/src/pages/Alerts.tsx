import { deleteJson, postJson } from "@/api/client.ts";
import { alertsQuery } from "@/api/queries.ts";
import type { AlertItem } from "@/api/types.ts";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusDot } from "@/components/status.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type SeverityFilter = "all" | "high" | "medium" | "low";

export function AlertsPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(alertsQuery);
  const [filter, setFilter] = useState<SeverityFilter>("all");

  const readAllMut = useMutation({
    mutationFn: () => postJson<AlertItem[]>("/alerts/read-all"),
    onSuccess: (res) => {
      qc.setQueryData(alertsQuery.queryKey, res);
      toast.success(t("alerts.marked_read"));
    },
  });

  const dismissMut = useMutation({
    mutationFn: (id: string) => deleteJson<AlertItem[]>(`/alerts/${id}`),
    onSuccess: (res) => {
      qc.setQueryData(alertsQuery.queryKey, res);
    },
  });

  return (
    <>
      <PageHeader
        title={t("nav.alerts")}
        subtitle={t("alerts.subtitle")}
        actions={
          <Button type="button" variant="outline" size="sm" disabled={readAllMut.isPending} onClick={() => readAllMut.mutate()}>
            <CheckCheck />
            {t("alerts.mark_all")}
          </Button>
        }
      />

      <Tabs value={filter} onValueChange={(v) => setFilter(v as SeverityFilter)}>
        <TabsList>
          <TabsTrigger value="all">{t("devices.filter.all")}</TabsTrigger>
          <TabsTrigger value="high">{t("alerts.sev.high")}</TabsTrigger>
          <TabsTrigger value="medium">{t("alerts.sev.medium")}</TabsTrigger>
          <TabsTrigger value="low">{t("alerts.sev.low")}</TabsTrigger>
        </TabsList>
      </Tabs>

      <QueryState query={query} skeleton={360}>
        {(items) => {
          const visible = items.filter((a) => filter === "all" || a.severity === filter);
          const today = visible.filter((a) => a.group === "today");
          const yesterday = visible.filter((a) => a.group === "yesterday");

          return (
            <>
              {today.length > 0 ? (
                <AlertGroup
                  title={t("bandwidth.range.today")}
                  items={today}
                  onDismiss={(id) => dismissMut.mutate(id)}
                  onApprove={() => toast.success(t("alerts.device_approved"))}
                />
              ) : null}
              {yesterday.length > 0 ? (
                <AlertGroup
                  title={t("alerts.yesterday")}
                  items={yesterday}
                  onDismiss={(id) => dismissMut.mutate(id)}
                  onApprove={() => toast.success(t("alerts.device_approved"))}
                />
              ) : null}
              {visible.length === 0 ? (
                <Section title={t("nav.alerts")}>
                  <p className="py-6 text-center text-muted-foreground">{t("state.empty")}</p>
                </Section>
              ) : null}
            </>
          );
        }}
      </QueryState>
    </>
  );
}

function AlertGroup(props: {
  title: string;
  items: AlertItem[];
  onDismiss: (id: string) => void;
  onApprove: () => void;
}) {
  const { t } = useI18n();
  return (
    <Section title={props.title}>
      <div className="flex flex-col">
        {props.items.map((a) => (
          <div
            key={a.id}
            className="flex items-start gap-3 border-b border-border/60 py-3 last:border-b-0"
          >
            <span className="mt-2">
              <StatusDot health={a.health} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex items-center gap-2">
                <span className={a.read ? "flex-1 font-medium text-muted-foreground" : "flex-1 font-medium"}>
                  {a.title}
                </span>
                <span className="text-xs text-muted-foreground">{a.time}</span>
              </div>
              <span className="text-[13px] text-muted-foreground">{a.detail}</span>
              {a.action ? (
                <div className="flex flex-wrap gap-1.5 pt-1.5">
                  {a.action === "approve_device" ? (
                    <>
                      <Button type="button" variant="outline" size="sm" onClick={props.onApprove}>
                        {t("alerts.allow")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="border-danger-border text-danger-foreground hover:bg-danger-background"
                        onClick={() => props.onDismiss(a.id)}
                      >
                        {t("alerts.block")}
                      </Button>
                    </>
                  ) : (
                    <Button type="button" variant="outline" size="sm" asChild>
                      <Link to="/containers">{t("alerts.view_logs")}</Link>
                    </Button>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}
