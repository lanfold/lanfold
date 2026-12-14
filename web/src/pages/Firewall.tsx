import { ApiFailure, postJson, putJson } from "@/api/client.ts";
import { firewallConfigQuery, firewallPlanQuery, interfacesQuery, sessionQuery } from "@/api/queries.ts";
import type { ApplyHandle, FirewallConfig, FirewallView, InterfaceView, PlanEntry } from "@/api/types.ts";
import { Savebar } from "@/components/form.tsx";
import { PageHeader } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n, type MessageKey } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Info } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmBanner, PlanDialog } from "./firewall/apply.tsx";
import { defaultConfig, problems, sameConfig } from "./firewall/model.ts";
import { CustomTab, ForwardsTab, GeneralTab, NatTab, RulesTab } from "./firewall/tabs.tsx";

type Tab = "general" | "traffic_rules" | "port_forwards" | "nat_rules" | "custom_rules";
const TABS: Tab[] = ["general", "traffic_rules", "port_forwards", "nat_rules", "custom_rules"];

export function FirewallPage() {
  const { t } = useI18n();
  const view = useQuery(firewallConfigQuery);
  const interfaces = useQuery(interfacesQuery);
  const session = useQuery(sessionQuery);
  return (
    <>
      <PageHeader title={t("firewall.title")} subtitle={t("firewall.subtitle")} />
      <QueryState query={view}>
        {(v) =>
          interfaces.isPending ? null : (
            <Editor view={v} interfaces={interfaces.data ?? []} isAdmin={session.data?.user.role === "admin"} />
          )
        }
      </QueryState>
    </>
  );
}

function Editor(props: { view: FirewallView; interfaces: InterfaceView[]; isAdmin: boolean }) {
  const { t, tDynamic } = useI18n();
  const qc = useQueryClient();
  const { view } = props;
  const firstRun = view.current === null && view.pending === null;
  const base = view.pending ?? view.current;

  const [tab, setTab] = useState<Tab>("general");
  // A machine with no firewall starts from a suggestion built from its interfaces; nothing is saved until the user says so.
  const [seed] = useState(() => defaultConfig(props.interfaces, Number(window.location.port) || 80));
  const [draft, setDraft] = useState<FirewallConfig | null>(firstRun ? seed : null);
  const cfg = draft ?? base ?? seed;
  const dirty = draft !== null && !sameConfig(draft, base);
  const found = problems(cfg);
  const locked = !props.isAdmin || view.waiting !== null;

  const [plan, setPlan] = useState<PlanEntry[] | null>(null);
  const acted = useRef(false);

  const refresh = () => qc.invalidateQueries({ queryKey: firewallConfigQuery.queryKey });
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
  const previousWaiting = useRef(view.waiting?.id);
  useEffect(() => {
    if (previousWaiting.current && !view.waiting && !acted.current) toast.warning(t("firewall.toast.rolled_back_auto"));
    if (!view.waiting) acted.current = false;
    previousWaiting.current = view.waiting?.id;
  }, [view.waiting, t]);

  const save = useMutation({
    mutationFn: (c: FirewallConfig) => putJson<{ ok: true }>("/firewall/config", c),
    onSuccess: async () => {
      setDraft(null);
      await refresh();
    },
    onError: fail,
  });
  const discard = useMutation({
    mutationFn: () => postJson<{ ok: true }>("/firewall/discard"),
    onSuccess: async () => {
      setDraft(null);
      await refresh();
      toast.success(t("savebar.reset_done"));
    },
    onError: fail,
  });
  const apply = useMutation({
    mutationFn: () => postJson<ApplyHandle>("/firewall/apply"),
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
    mutationFn: (a: { id: string; keep: boolean }) =>
      postJson<{ ok: true }>(a.keep ? "/firewall/confirm" : "/firewall/rollback", { id: a.id }),
    onSuccess: async (_r, a) => {
      acted.current = true;
      await refresh();
      toast.success(t(a.keep ? "firewall.toast.confirmed" : "firewall.toast.rolled_back_user"));
    },
    onError: fail,
  });

  /** Saves what is on screen, then shows what applying it would do. */
  const saveAndPlan = async () => {
    try {
      if (dirty || firstRun) await save.mutateAsync(cfg);
      const p = await qc.fetchQuery({ ...firewallPlanQuery, staleTime: 0 });
      setPlan(p);
    } catch (e) {
      fail(e);
    }
  };

  const shared = { cfg, disabled: locked, onChange: (next: FirewallConfig) => setDraft(next) };
  const pendingCount = view.pending ? 1 : 0;

  return (
    <div className="flex flex-col gap-4">
      {view.waiting ? (
        <ConfirmBanner
          waiting={view.waiting}
          busy={decide.isPending}
          disabled={!props.isAdmin}
          onKeep={() => decide.mutate({ id: view.waiting?.id ?? "", keep: true })}
          onRollback={() => decide.mutate({ id: view.waiting?.id ?? "", keep: false })}
        />
      ) : null}
      {!props.isAdmin ? (
        <Alert>
          <Info />
          <AlertTitle>{t("firewall.readonly")}</AlertTitle>
        </Alert>
      ) : null}
      {firstRun && props.isAdmin ? (
        <Alert>
          <Info />
          <AlertDescription>{t("firewall.first_run")}</AlertDescription>
        </Alert>
      ) : null}

      {/* Five tabs are wider than a phone: the strip scrolls by itself instead of widening the page. */}
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="max-w-full overflow-x-auto">
        <TabsList>
          {TABS.map((k) => (
            <TabsTrigger key={k} value={k}>
              {t(`firewall.tab.${k}`)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {tab === "general" ? <GeneralTab {...shared} /> : null}
      {tab === "traffic_rules" ? <RulesTab {...shared} /> : null}
      {tab === "port_forwards" ? <ForwardsTab {...shared} /> : null}
      {tab === "nat_rules" ? <NatTab {...shared} /> : null}
      {tab === "custom_rules" ? <CustomTab {...shared} /> : null}

      {found.length > 0 ? (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertDescription>
            <ul className="list-disc pl-4">
              {found.map((k) => (
                <li key={k}>{t(k as MessageKey)}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      {props.isAdmin ? (
        <Savebar
          unapplied={pendingCount}
          dirty={dirty || (firstRun && found.length === 0)}
          saving={save.isPending || found.length > 0}
          applying={apply.isPending || view.waiting !== null}
          onReset={() => (view.pending ? discard.mutate() : setDraft(firstRun ? seed : null))}
          onSave={() => save.mutate(cfg, { onSuccess: () => toast.success(t("savebar.saved")) })}
          onSaveAndApply={() => void saveAndPlan()}
        />
      ) : null}

      <PlanDialog
        plan={plan}
        applying={apply.isPending}
        onCancel={() => setPlan(null)}
        onApply={() => apply.mutate()}
      />
    </div>
  );
}
