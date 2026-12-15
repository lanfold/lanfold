import { ApiFailure, postJson, putJson } from "@/api/client.ts";
import { networkConfigQuery, networkPlanQuery } from "@/api/queries.ts";
import type { ApplyHandle, InterfaceView, NetworkConfig, NetworkInterfaceConfig, NetworkView, PlanEntry } from "@/api/types.ts";
import { FormRow, FormSwitch, Savebar } from "@/components/form.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { AlertTriangle } from "lucide-react";
import { ConfirmBanner, PlanDialog } from "../firewall/apply.tsx";
import { canSave, carriesPanel, words } from "./model.ts";

/** The addressing Lanfold would manage for `device`, as the user last saved it (pending wins over applied). */
export const configOf = (view: NetworkView | undefined, device: string): NetworkInterfaceConfig | undefined =>
  (view?.pending ?? view?.current)?.interfaces.find((i) => i.name === device);

/**
 * Everything the Interfaces page needs to edit addressing: the shared apply flow
 * (save → plan → apply → confirm or roll back) over the network category.
 * `available` is false on a machine whose agent has no network backend.
 */
export function useAddressing(isAdmin: boolean) {
  const { t, tDynamic } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(networkConfigQuery);
  const view = query.data;
  const [plan, setPlan] = useState<PlanEntry[] | null>(null);
  const acted = useRef(false);

  const refresh = () => qc.invalidateQueries({ queryKey: networkConfigQuery.queryKey });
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
    mutationFn: (c: NetworkConfig) => putJson<{ ok: true }>("/network/config", c),
    onSuccess: async () => {
      await refresh();
      toast.success(t("savebar.saved"));
    },
    onError: fail,
  });
  const discard = useMutation({
    mutationFn: () => postJson<{ ok: true }>("/network/discard"),
    onSuccess: async () => {
      await refresh();
      toast.success(t("savebar.reset_done"));
    },
    onError: fail,
  });
  const apply = useMutation({
    mutationFn: () => postJson<ApplyHandle>("/network/apply"),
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
    mutationFn: (a: { id: string; keep: boolean }) => postJson<{ ok: true }>(a.keep ? "/network/confirm" : "/network/rollback", { id: a.id }),
    onSuccess: async (_r, a) => {
      acted.current = true;
      await refresh();
      toast.success(t(a.keep ? "firewall.toast.confirmed" : "interfaces.toast.rolled_back_user"));
    },
    onError: fail,
  });

  const review = async () => {
    try {
      setPlan(await qc.fetchQuery({ ...networkPlanQuery, staleTime: 0 }));
    } catch (e) {
      fail(e);
    }
  };

  /** Replaces (or removes, with `null`) one interface in what is saved and stores the result as the pending change. */
  const setInterface = async (device: string, next: NetworkInterfaceConfig | null) => {
    const rest = (view?.pending ?? view?.current)?.interfaces.filter((i) => i.name !== device) ?? [];
    await save.mutateAsync({ interfaces: next ? [...rest, next] : rest });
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

  return { available, canEdit, view, bar, setInterface, saving: save.isPending };
}

/** The form for one interface: DHCP or static addresses, and what goes with them. */
export function ConfigureDialog(props: {
  iface: InterfaceView;
  saved: NetworkInterfaceConfig | undefined;
  saving: boolean;
  onSave: (next: NetworkInterfaceConfig) => Promise<void>;
  onStop: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { iface, saved } = props;
  // Start from what Lanfold has saved, else from what the interface has now.
  const [dhcp, setDhcp] = useState(saved?.dhcp ?? iface.protocol === "dhcp");
  const [addresses, setAddresses] = useState((saved?.addresses ?? (iface.protocol === "dhcp" ? [] : iface.ipv4)).join("\n"));
  const [gateway, setGateway] = useState(saved?.gateway ?? "");
  const [dns, setDns] = useState((saved?.dns ?? []).join(", "));
  const [mtu, setMtu] = useState(saved?.mtu ? String(saved.mtu) : "");
  const [serve, setServe] = useState(saved?.dhcp_server !== undefined);
  const [offset, setOffset] = useState(String(saved?.dhcp_server?.pool_offset ?? 100));
  const [size, setSize] = useState(String(saved?.dhcp_server?.pool_size ?? 100));
  const [lease, setLease] = useState(String((saved?.dhcp_server?.lease_secs ?? 43200) / 60));

  const build = (): NetworkInterfaceConfig => ({
    name: iface.device,
    dhcp,
    addresses: words(addresses),
    ...(gateway.trim() ? { gateway: gateway.trim() } : {}),
    dns: words(dns),
    ...(mtu.trim() ? { mtu: Number(mtu) } : {}),
    ...(serve ? { dhcp_server: { pool_offset: Number(offset), pool_size: Number(size), lease_secs: Math.round(Number(lease) * 60) } } : {}),
  });
  const done = (p: Promise<void>) => p.then(props.onClose, () => undefined);

  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("interfaces.configure.title", { name: iface.device })}</DialogTitle>
          <DialogDescription>{t("interfaces.configure.desc")}</DialogDescription>
        </DialogHeader>
        {carriesPanel(iface, window.location.hostname) ? (
          <Alert variant="warning" role="note">
            <AlertTriangle />
            <AlertDescription>{t("interfaces.configure.carries_panel")}</AlertDescription>
          </Alert>
        ) : null}
        <div>
          <FormRow label={t("interfaces.configure.dhcp")} hint={t("interfaces.configure.dhcp_hint")}>
            <FormSwitch checked={dhcp} onChange={setDhcp} label={t("interfaces.configure.dhcp")} />
          </FormRow>
          <FormRow label={t("interfaces.configure.addresses")} htmlFor="net-addresses" hint={t(canSave(dhcp, addresses) ? "interfaces.configure.addresses_hint" : "interfaces.configure.need_one")}>
            <Textarea id="net-addresses" rows={3} className="font-mono" value={addresses} onChange={(e) => setAddresses(e.target.value)} />
          </FormRow>
          <FormRow label={t("interfaces.configure.gateway")} htmlFor="net-gateway">
            <Input id="net-gateway" className="font-mono" value={gateway} onChange={(e) => setGateway(e.target.value)} />
          </FormRow>
          <FormRow label={t("interfaces.configure.dns")} htmlFor="net-dns" hint={t("interfaces.configure.dns_hint")}>
            <Input id="net-dns" className="font-mono" value={dns} onChange={(e) => setDns(e.target.value)} />
          </FormRow>
          <FormRow label={t("interfaces.configure.mtu")} htmlFor="net-mtu">
            <Input id="net-mtu" inputMode="numeric" className="w-32 font-mono" value={mtu} onChange={(e) => setMtu(e.target.value)} />
          </FormRow>
          <FormRow label={t("interfaces.configure.serve")} hint={t("interfaces.configure.serve_hint")}>
            <FormSwitch checked={serve} onChange={setServe} label={t("interfaces.configure.serve")} />
          </FormRow>
          {serve ? (
            <>
              <FormRow label={t("interfaces.configure.pool_offset")} htmlFor="net-pool-offset" hint={t("interfaces.configure.pool_offset_hint")}>
                <Input id="net-pool-offset" inputMode="numeric" className="w-32 font-mono" value={offset} onChange={(e) => setOffset(e.target.value)} />
              </FormRow>
              <FormRow label={t("interfaces.configure.pool_size")} htmlFor="net-pool-size">
                <Input id="net-pool-size" inputMode="numeric" className="w-32 font-mono" value={size} onChange={(e) => setSize(e.target.value)} />
              </FormRow>
              <FormRow label={t("interfaces.configure.lease")} htmlFor="net-lease">
                <Input id="net-lease" inputMode="numeric" className="w-32 font-mono" value={lease} onChange={(e) => setLease(e.target.value)} />
              </FormRow>
            </>
          ) : null}
        </div>
        <DialogFooter>
          {saved ? (
            <Button type="button" variant="outline" className="sm:mr-auto" disabled={props.saving} onClick={() => void done(props.onStop())}>
              {t("interfaces.configure.stop")}
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={props.saving || !canSave(dhcp, addresses)} onClick={() => void done(props.onSave(build()))}>
            {t("savebar.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
