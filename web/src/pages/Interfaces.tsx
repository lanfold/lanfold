import { interfacesQuery } from "@/api/queries.ts";
import { KeyValues, PageHeader } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge, ZoneBadge } from "@/components/status.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatBytes, formatDuration } from "@/lib/format.ts";
import { useQuery } from "@tanstack/react-query";
import { Info } from "lucide-react";

export function InterfacesPage() {
  const { t, tDynamic, lang } = useI18n();
  const ifaces = useQuery(interfacesQuery);

  return (
    <>
      <PageHeader title={t("interfaces.title")} subtitle={t("interfaces.subtitle")} />
      <Alert>
        <Info />
        <AlertDescription>{t("interfaces.read_only")}</AlertDescription>
      </Alert>
      <QueryState query={ifaces} skeleton={320}>
        {(list) => (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(400px,100%),1fr))] gap-4">
            {list.map((i) => (
              <Card key={i.name} className="gap-0 py-0">
                <CardHeader className="flex flex-wrap items-center gap-2 border-b px-5 py-4 [.border-b]:pb-4">
                  <CardTitle role="heading" aria-level={2} className="text-[15px]">{i.name}</CardTitle>
                  <ZoneBadge zone={i.zone} />
                  <Badge variant="outline" className="font-mono">
                    {i.device}
                  </Badge>
                  <CardAction>
                    <StatusBadge health={i.health} />
                  </CardAction>
                </CardHeader>
                <CardContent className="px-5 pt-1 pb-3">
                  <KeyValues
                    rows={[
                      [
                        t("interfaces.protocol"),
                        i.managed_by
                          ? `${tDynamic(`interfaces.proto.${i.protocol}`)} (${i.managed_by})`
                          : tDynamic(`interfaces.proto.${i.protocol}`),
                      ],
                      [t("interfaces.uptime"), i.uptime_s === null ? "—" : formatDuration(i.uptime_s, lang, true)],
                      [t("interfaces.mac"), <span className="font-mono text-[13px]">{i.mac ?? "—"}</span>],
                      [t("interfaces.rx"), formatBytes(i.rx_b, lang)],
                      [t("interfaces.tx"), formatBytes(i.tx_b, lang)],
                      [t("interfaces.ipv4"), <span className="font-mono text-[13px]">{i.ipv4.join(", ") || "—"}</span>],
                      [t("interfaces.ipv6"), <span className="font-mono text-[13px]">{i.ipv6.join(", ") || "—"}</span>],
                    ]}
                  />
                  {i.managed_by ? (
                    <p className="pt-2 text-xs text-muted-foreground">{t("interfaces.managed_by", { service: i.managed_by })}</p>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </QueryState>
    </>
  );
}
