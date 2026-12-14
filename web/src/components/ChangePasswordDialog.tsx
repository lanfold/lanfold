import { ApiFailure, putJson } from "@/api/client.ts";
import { Button } from "@/components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

const MIN_PASSWORD = 8;

/** Every signed-in user can change their own password by giving the current one. */
export function ChangePasswordDialog(props: { onClose: () => void }) {
  const { t, tDynamic } = useI18n();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const mismatch = repeat !== "" && next !== repeat;
  const valid = current !== "" && next.length >= MIN_PASSWORD && next === repeat;

  const change = useMutation({
    mutationFn: () => putJson<{ ok: true }>("/session/password", { current, new: next }),
    onSuccess: () => {
      toast.success(t("account.passwordChanged"));
      props.onClose();
    },
    onError: (e) => {
      if (e instanceof ApiFailure && e.body) {
        toast.error(tDynamic(e.body.message_key, e.body.params));
      } else {
        toast.error(t("error.network"));
      }
      setCurrent("");
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("account.changePassword")}</DialogTitle>
          <DialogDescription>{t("account.changePasswordDesc")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) change.mutate();
          }}
        >
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("account.currentPassword")}
            <Input id="own-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("account.newPassword")}
            <Input id="own-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} aria-describedby="own-new-hint" />
            <span id="own-new-hint" className="text-xs font-normal text-muted-foreground">
              {t("users.passwordHint")}
            </span>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("users.passwordRepeat")}
            <Input id="own-repeat" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} aria-invalid={mismatch} />
            {mismatch ? <span className="text-xs font-normal text-destructive">{t("users.passwordMismatch")}</span> : null}
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!valid || change.isPending}>
              {t("account.changePassword")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
