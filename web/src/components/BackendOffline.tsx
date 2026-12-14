import { Button } from "@/components/ui/button.tsx";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatDateTime } from "@/lib/format.ts";
import { PlugZap } from "lucide-react";

/** Replaces page content when the API cannot be reached (design/canvas/States.dc.html). */
export function BackendOffline(props: { lastContact: number; failures: number; retrying: boolean; onRetry: () => void }) {
  const { t, lang } = useI18n();
  return (
    <Empty className="border border-dashed">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <PlugZap />
        </EmptyMedia>
        <EmptyTitle>{t("offline.title")}</EmptyTitle>
        <EmptyDescription>{t("offline.text")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={props.onRetry} disabled={props.retrying}>
          {t("state.retry")}
        </Button>
        <p className="text-xs text-muted-foreground">
          {props.lastContact > 0
            ? t("offline.last_contact", { time: formatDateTime(new Date(props.lastContact), lang), n: props.failures })
            : t("offline.never", { n: props.failures })}
        </p>
      </EmptyContent>
    </Empty>
  );
}
