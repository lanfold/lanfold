import { pluginsQuery } from "@/api/queries.ts";
import type { InstalledPlugin } from "@/api/types.ts";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Info, TriangleAlert } from "lucide-react";

/** What a plugin asked for, in a line a person can read. */
function asked(p: InstalledPlugin, t: ReturnType<typeof useI18n>["t"]): string {
  const x = p.permissions;
  const parts = [
    ...x.net_egress.map((h) => `${t("plugins.perm.net")} ${h}`),
    ...x.read.map((r) => `${t("plugins.perm.read")} ${r}`),
    ...x.write.map((w) => `${t("plugins.perm.write")} ${w}`),
    ...(x.notify ? [t("plugins.perm.notify")] : []),
  ];
  return parts.length ? parts.join(" · ") : t("plugins.perm.none");
}

export function PluginsPage() {
  const { t, tDynamic } = useI18n();
  const q = useQuery(pluginsQuery);

  return (
    <>
      <PageHeader title={t("nav.plugins")} subtitle={t("plugins.subtitle")} />
      <QueryState query={q} skeleton={160}>
        {(view) => (
          <>
            {view.dir === null ? (
              <Alert>
                <Info />
                <AlertDescription>{t("plugins.off")}</AlertDescription>
              </Alert>
            ) : null}
            {view.problems.length > 0 ? (
              <Alert variant="destructive">
                <TriangleAlert />
                <AlertDescription>
                  <p>{t("plugins.problems")}</p>
                  <ul className="mt-1 list-disc pl-5 font-mono text-xs">
                    {view.problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            ) : null}
            <Section title={t("plugins.installed")} {...(view.dir ? { desc: view.dir } : {})} flush>
              {view.plugins.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted-foreground">{t("plugins.empty")}</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("plugins.col.name")}</TableHead>
                      <TableHead>{t("plugins.col.version")}</TableHead>
                      <TableHead>{t("plugins.col.publisher")}</TableHead>
                      <TableHead>{t("lan.col.status")}</TableHead>
                      <TableHead>{t("plugins.permissions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {view.plugins.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>
                          <div className="font-medium">
                            {p.state === "running" ? (
                              <Link to="/system/plugins/$id" params={{ id: p.id }} className="underline-offset-2 hover:underline">
                                {p.name}
                              </Link>
                            ) : (
                              p.name
                            )}
                          </div>
                          <div className="font-mono text-xs text-muted-foreground">{p.id}</div>
                        </TableCell>
                        <TableCell className="font-mono">{p.version}</TableCell>
                        <TableCell>{p.publisher}</TableCell>
                        <TableCell>
                          <Badge variant={p.state === "running" ? "default" : "outline"}>{tDynamic(`plugins.state.${p.state}`)}</Badge>
                        </TableCell>
                        <TableCell className="max-w-md text-xs text-muted-foreground">{asked(p, t)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>
          </>
        )}
      </QueryState>
    </>
  );
}
