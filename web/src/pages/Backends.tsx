import { backendsQuery, platformQuery } from "@/api/queries.ts";
import type { BackendCategory, PlatformInfo } from "@/api/types.ts";
import { KeyValues, PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { cn } from "@/lib/utils.ts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";

const MARK: Record<BackendCategory["candidates"][number]["state"], string> = {
  active: "✓",
  available: "•",
  missing: "✕",
};

function initName(init: PlatformInfo["init"]): string {
  return init.kind === "other" ? init.name : init.kind;
}

export function BackendsPage() {
  const { t, tDynamic } = useI18n();
  const qc = useQueryClient();
  const platform = useQuery(platformQuery);
  const backends = useQuery(backendsQuery);

  return (
    <>
      <PageHeader
        title={t("backends.title")}
        subtitle={t("backends.subtitle")}
        actions={
          <Button variant="outline" size="sm" onClick={() => void qc.invalidateQueries({ queryKey: ["platform"] })}>
            <RefreshCw data-icon="inline-start" />
            {t("backends.redetect")}
          </Button>
        }
      />

      <Section title={t("backends.machine")} desc={t("backends.machine_desc")}>
        <QueryState query={platform}>
          {(p) => (
            <KeyValues
              rows={[
                [t("backends.os"), `${p.os.pretty_name ?? "—"} · ID=${p.os.id ?? "—"} · ID_LIKE=${p.os.id_like.join(" ") || "—"}`],
                [t("backends.arch"), <span className="font-mono text-[13px]">{`${p.arch} · ${p.libc}`}</span>],
                [t("backends.board"), `${p.board.model ?? "—"} (${p.board.profile})`],
                [t("backends.init"), initName(p.init)],
                [
                  t("backends.dbus"),
                  p.dbus.status === "available" ? (
                    <span className="inline-flex flex-wrap gap-1.5">
                      {p.dbus.services.map((s) => (
                        <StatusBadge key={s.name} health={s.active ? "ok" : "off"}>
                          <span className="font-mono">{s.name.replace("org.freedesktop.", "")}</span>
                        </StatusBadge>
                      ))}
                    </span>
                  ) : (
                    t("backends.dbus_unavailable", { reason: p.dbus.reason })
                  ),
                ],
                [
                  t("backends.kernel_modules"),
                  <span className="inline-flex flex-wrap gap-1.5">
                    {p.kernel.modules.map((m) => (
                      <StatusBadge key={m.name} health={m.state === "missing" ? "off" : "ok"}>
                        <span className="font-mono">{m.name}</span> {m.state}
                      </StatusBadge>
                    ))}
                  </span>,
                ],
                [
                  t("backends.binaries"),
                  <span className="font-mono text-[13px] text-muted-foreground">
                    {p.binaries
                      .filter((b) => b.path !== null)
                      .map((b) => b.name)
                      .join(" · ")}
                  </span>,
                ],
              ]}
            />
          )}
        </QueryState>
      </Section>

      <Section title={t("backends.in_use")} desc={t("backends.in_use_desc")} flush>
        <QueryState query={backends}>
          {(cats) => (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">{t("backends.col.category")}</TableHead>
                  <TableHead>{t("backends.col.active")}</TableHead>
                  <TableHead>{t("backends.col.found")}</TableHead>
                  <TableHead>{t("backends.col.state")}</TableHead>
                  <TableHead>{t("backends.col.mode")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {cats.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="pl-5">{tDynamic(`backends.cat.${c.id}`)}</TableCell>
                    <TableCell>
                      {c.active ? (
                        <div className="flex flex-col">
                          <span>{c.active.name}</span>
                          {c.active.version ? (
                            <span className="font-mono text-xs text-muted-foreground">{c.active.version}</span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">{t("backends.none")}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-[13px]">
                      {c.candidates.map((cand) => (
                        <div key={cand.name} className={cn(cand.state === "missing" && "text-muted-foreground")}>
                          {MARK[cand.state]} {cand.name}
                        </div>
                      ))}
                    </TableCell>
                    <TableCell>
                      <StatusBadge health={c.health} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {c.mode === "auto" ? t("backends.mode_auto", { name: c.active?.name ?? "—" }) : c.active?.name}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </QueryState>
      </Section>
    </>
  );
}
