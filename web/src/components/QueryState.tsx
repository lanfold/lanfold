import { ApiFailure } from "@/api/client.ts";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { useI18n } from "@/i18n/index.tsx";
import type { UseQueryResult } from "@tanstack/react-query";
import { AlertTriangle, Lock } from "lucide-react";
import type { ReactNode } from "react";

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t, tDynamic } = useI18n();
  const text =
    error instanceof ApiFailure && error.body
      ? tDynamic(error.body.message_key, error.body.params)
      : error instanceof ApiFailure
        ? `HTTP ${error.status}`
        : t("error.network");
  return (
    <Alert variant="destructive" role="alert">
      <AlertTriangle />
      <AlertTitle>{t("state.error_title")}</AlertTitle>
      <AlertDescription>{text}</AlertDescription>
      <AlertAction>
        <Button size="sm" variant="outline" onClick={onRetry}>
          {t("state.retry")}
        </Button>
      </AlertAction>
    </Alert>
  );
}

export function PermissionDenied() {
  const { t } = useI18n();
  return (
    <Empty className="border border-dashed">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Lock />
        </EmptyMedia>
        <EmptyTitle>{t("state.forbidden_title")}</EmptyTitle>
        <EmptyDescription>{t("state.forbidden_text")}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** Loading skeleton → permission denied → error with retry → data. */
export function QueryState<T>(props: { query: UseQueryResult<T>; skeleton?: number; children: (data: T) => ReactNode }) {
  const { query } = props;
  if (query.isPending) {
    return <Skeleton className="w-full rounded-xl" style={{ height: props.skeleton ?? 120 }} />;
  }
  if (query.isError) {
    if (query.error instanceof ApiFailure && query.error.status === 403) return <PermissionDenied />;
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  return <>{props.children(query.data)}</>;
}
