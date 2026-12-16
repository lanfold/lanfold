import { dhcpConfigQuery, interfacesQuery, sessionQuery } from "@/api/queries.ts";
import type { InterfaceView } from "@/api/types.ts";
import { KeyValues, PageHeader } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge, ZoneBadge } from "@/components/status.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatBytes, formatDuration } from "@/lib/format.ts";
import { useQuery } from "@tanstack/react-query";
import { Info } from "lucide-react";
import { useState } from "react";
import { ConfigureDialog, configOf, useAddressing } from "./interfaces/addressing.tsx";

export function InterfacesPage() {
  const { t, tDynamic, lang } = useI18n();
  const ifaces = useQuery(interfacesQuery);
  const session = useQuery(sessionQuery);
  const dhcp = useQuery(dhcpConfigQuery);
  const net = useAddressing(session.data?.user.role === "admin");
  const [editing, setEditing] = useState<InterfaceView | null>(null);

  return (
    <>
      <PageHeader title={t("interfaces.title")} subtitle={t("interfaces.subtitle")} />
      {net.bar}
      {net.available ? null : (
        <Alert>
          <Info />
          <AlertDescription>{t("interfaces.read_only")}</AlertDescription>
        </Alert>
      )}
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
                  {net.available ? (
                    <div className="flex flex-wrap items-center gap-2 pt-3">
                      {configOf(net.view, i.device) ? <Badge variant="outline">{t("interfaces.lanfold_managed")}</Badge> : null}
                      {net.canEdit ? (
                        <Button type="button" size="sm" variant="outline" aria-label={t("interfaces.configure.title", { name: i.device })} onClick={() => setEditing(i)}>
                          {t("interfaces.configure.button")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </QueryState>
      {editing ? (
        <ConfigureDialog
          iface={editing}
          saved={configOf(net.view, editing.device)}
          saving={net.saving}
          canServe={net.view?.features?.includes("dhcp_server") ?? false}
          serveElsewhere={dhcp.isSuccess}
          backend={net.view?.backend}
          onSave={(next) => net.setInterface(editing.device, next)}
          onStop={() => net.setInterface(editing.device, null)}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}
