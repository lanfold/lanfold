import type { ApplyWaiting, PlanEntry } from "@/api/types.ts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { AlertTriangle } from "lucide-react";

/** Shown while an apply waits for confirmation. The agent owns the timer: if time runs out it rolls back by itself. */
export function ConfirmBanner(props: {
  waiting: ApplyWaiting;
  busy: boolean;
  disabled: boolean;
  onKeep: () => void;
  onRollback: () => void;
}) {
  const { t } = useI18n();
  return (
    <Alert variant="warning" role="alert">
      <AlertTriangle />
      <AlertTitle>{t("firewall.confirm.title")}</AlertTitle>
      <AlertDescription>
        <p>{t("firewall.confirm.body", { s: props.waiting.remaining_s })}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={props.busy || props.disabled} onClick={props.onKeep}>
            {t("firewall.confirm.keep")}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={props.busy || props.disabled} onClick={props.onRollback}>
            {t("firewall.confirm.rollback")}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

/** What applying will do, before it does it. */
export function PlanDialog(props: {
  plan: PlanEntry[] | null;
  applying: boolean;
  onApply: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const lines = props.plan?.flatMap((p) => p.lines) ?? [];
  return (
    <Dialog open={props.plan !== null} onOpenChange={(open) => !open && props.onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("firewall.plan.title")}</DialogTitle>
          <DialogDescription>{t("firewall.plan.desc")}</DialogDescription>
        </DialogHeader>
        {lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("firewall.plan.empty")}</p>
        ) : (
          <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto rounded-md border bg-muted/40 p-3 font-mono text-[13px]">
            {lines.map((l, i) => (
              <li key={`${i}-${l}`}>{l}</li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onCancel}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={props.applying} onClick={props.onApply}>
            {t("firewall.plan.apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
