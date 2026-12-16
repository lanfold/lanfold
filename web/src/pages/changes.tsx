import { ApiFailure, postJson, putJson } from "@/api/client.ts";
import { type ChangesCategory, changesPlanQuery, changesQuery } from "@/api/queries.ts";
import type { ApplyHandle, ChangesView, PlanEntry } from "@/api/types.ts";
import { Savebar } from "@/components/form.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmBanner, PlanDialog } from "./firewall/apply.tsx";

/**
 * The apply flow of one category of the engine (`network`, `dhcp`): save a pending
 * change, review the plan, apply, then confirm or roll back. The agent owns the
 * countdown and rolls back by itself when it runs out. `available` is false on a
 * machine whose agent has no backend for the category.
 */
export function useChanges<C>(
  category: ChangesCategory,
  isAdmin: boolean,
): {
  available: boolean;
  canEdit: boolean;
  view: ChangesView<C> | undefined;
  bar: ReactNode;
  saving: boolean;
  /** Stores `config` as the pending change. */
  save: (config: C) => Promise<void>;
} {
  const { t, tDynamic } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(changesQuery<C>(category));
  const view = query.data;
  const [plan, setPlan] = useState<PlanEntry[] | null>(null);
  const acted = useRef(false);

  const refresh = () => qc.invalidateQueries({ queryKey: [category] });
  const fail = (e: unknown) => {
    if (e instanceof ApiFailure && e.body) {
      toast.error(tDynamic(e.body.message_key, e.body.params as Record<string, string | number> | undefined), {
        ...(e.body.detail ? { description: e.body.detail } : {}),
      });
    } else {
      toast.error(t("error.network"));
    }
  };

  // The agent rolls back on its own when the window runs out: say so if it happened while we watched.
  const previous = useRef(view?.waiting?.id);
  useEffect(() => {
    if (previous.current && !view?.waiting && !acted.current) toast.warning(t("interfaces.toast.rolled_back_auto"));
    if (!view?.waiting) acted.current = false;
    previous.current = view?.waiting?.id;
  }, [view?.waiting, t]);

  const save = useMutation({
    mutationFn: (c: C) => putJson<{ ok: true }>(`/${category}/config`, c),
    onSuccess: async () => {
      await refresh();
      toast.success(t("savebar.saved"));
    },
    onError: fail,
  });
  const discard = useMutation({
    mutationFn: () => postJson<{ ok: true }>(`/${category}/discard`),
    onSuccess: async () => {
      await refresh();
      toast.success(t("savebar.reset_done"));
    },
    onError: fail,
  });
  const apply = useMutation({
    mutationFn: () => postJson<ApplyHandle>(`/${category}/apply`),
    onSuccess: async () => {
      setPlan(null);
      await refresh();
      toast.success(t("firewall.toast.applied"));
    },
    onError: (e) => {
      setPlan(null);
      void refresh();
      fail(e);
    },
  });
  const decide = useMutation({
    mutationFn: (a: { id: string; keep: boolean }) => postJson<{ ok: true }>(`/${category}/${a.keep ? "confirm" : "rollback"}`, { id: a.id }),
    onSuccess: async (_r, a) => {
      acted.current = true;
      await refresh();
      toast.success(t(a.keep ? "firewall.toast.confirmed" : "interfaces.toast.rolled_back_user"));
    },
    onError: fail,
  });

  const review = async () => {
    try {
      setPlan(await qc.fetchQuery({ ...changesPlanQuery(category), staleTime: 0 }));
    } catch (e) {
      fail(e);
    }
  };

  const available = query.isSuccess;
  const canEdit = available && isAdmin && view?.waiting === null;

  const bar = available ? (
    <div className="flex flex-col gap-4">
      {view?.waiting ? (
        <ConfirmBanner
          waiting={view.waiting}
          busy={decide.isPending}
          disabled={!isAdmin}
          onKeep={() => decide.mutate({ id: view.waiting?.id ?? "", keep: true })}
          onRollback={() => decide.mutate({ id: view.waiting?.id ?? "", keep: false })}
        />
      ) : null}
      {isAdmin && view?.pending ? (
        <Savebar
          unapplied={1}
          dirty={false}
          saving={save.isPending}
          applying={apply.isPending || view.waiting !== null}
          onReset={() => discard.mutate()}
          onSave={() => undefined}
          onSaveAndApply={() => void review()}
        />
      ) : null}
      <PlanDialog plan={plan} applying={apply.isPending} onCancel={() => setPlan(null)} onApply={() => apply.mutate()} />
    </div>
  ) : null;

  return { available, canEdit, view, bar, saving: save.isPending, save: async (c) => void (await save.mutateAsync(c)) };
}
