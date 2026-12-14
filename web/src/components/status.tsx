import type { InterfaceView, Health } from "@/api/types.ts";
import { Badge } from "@/components/ui/badge.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { cn } from "@/lib/utils.ts";
import type { ReactNode } from "react";

const DOT: Record<Health, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  bad: "bg-danger",
  info: "bg-info",
  off: "bg-off",
};

export function StatusDot({ health }: { health: Health }) {
  return <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", DOT[health])} />;
}

/** State is always a dot plus a word (design rule), never colour alone. */
export function StatusBadge({ health, children }: { health: Health; children?: ReactNode }) {
  const { t } = useI18n();
  return (
    <Badge variant="outline" className="bg-card">
      <StatusDot health={health} />
      {children ?? t(`health.${health}`)}
    </Badge>
  );
}

export function ZoneBadge({ zone }: { zone: InterfaceView["zone"] }) {
  const { t } = useI18n();
  if (zone === null) return <Badge variant="outline">{t("interfaces.no_zone")}</Badge>;
  return <Badge variant={`zone-${zone}`}>{zone}</Badge>;
}
