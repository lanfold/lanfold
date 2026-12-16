import { ApiFailure, postJson } from "@/api/client.ts";
import { wifiNetworksQuery } from "@/api/queries.ts";
import type { NetSecurity, Radio, WifiNetwork } from "@/api/types.ts";
import { FormRow } from "@/components/form.tsx";
import { Section } from "@/components/page.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const JOINABLE: NetSecurity[] = ["open", "psk", "sae"];

function JoinDialog(props: { iface: string; net: WifiNetwork; onClose: () => void }) {
  const { t, tDynamic } = useI18n();
  const qc = useQueryClient();
  const [pass, setPass] = useState("");
  const secured = props.net.security !== "open";
  const badPass = pass !== "" && (pass.length < 8 || pass.length > 63);
  const join = useMutation({
    mutationFn: () => postJson("/wifi/join", { interface: props.iface, ssid: props.net.ssid, ...(pass !== "" ? { passphrase: pass } : {}) }),
    onSuccess: () => {
      toast.success(t("wifi.client.joined", { ssid: props.net.ssid }));
      void qc.invalidateQueries({ queryKey: ["wifi-networks"] });
      props.onClose();
    },
    onError: (e) => {
      if (e instanceof ApiFailure && e.body) toast.error(tDynamic(e.body.message_key), { ...(e.body.detail ? { description: e.body.detail } : {}) });
      else toast.error(t("error.network"));
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && !join.isPending && props.onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("wifi.client.join_title", { ssid: props.net.ssid })}</DialogTitle>
          <DialogDescription>{t("wifi.client.warn")}</DialogDescription>
        </DialogHeader>
        {secured ? (
          <FormRow label={t("wifi.field.passphrase")} htmlFor="join-pass" hint={t("wifi.client.pass_hint")}>
            <Input id="join-pass" type="password" autoComplete="new-password" aria-invalid={badPass} value={pass} onChange={(e) => setPass(e.target.value)} />
          </FormRow>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={join.isPending} onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={badPass || join.isPending} onClick={() => join.mutate()}>
            {join.isPending ? t("wifi.client.joining") : t("wifi.client.join")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Scan for networks and join one with a Wi-Fi interface. Joining needs permission to change the network. */
export function ClientSection(props: { radios: Radio[]; canJoin: boolean }) {
  const { t, tDynamic } = useI18n();
  // An interface running an access point cannot also join a network.
  const usable = props.radios.filter((r) => r.mode === "managed");
  const [pick, setPick] = useState<string | null>(null);
  const iface = pick ?? usable[0]?.interface ?? "";
  const scan = useQuery({ ...wifiNetworksQuery(iface), enabled: iface !== "" });
  const [joining, setJoining] = useState<WifiNetwork | null>(null);
  if (usable.length === 0) return null;

  const off = scan.error instanceof ApiFailure && scan.error.status === 503;
  return (
    <Section
      title={t("wifi.client.title")}
      desc={t("wifi.client.desc")}
      flush
      actions={
        <div className="flex items-center gap-2">
          {usable.length > 1 ? (
            <Select value={iface} onValueChange={setPick}>
              <SelectTrigger aria-label={t("wifi.field.interface")} className="w-40 font-mono">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {usable.map((r) => (
                  <SelectItem key={r.interface} value={r.interface}>
                    {r.interface}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="font-mono text-sm text-muted-foreground">{iface}</span>
          )}
          <Button type="button" size="sm" variant="outline" disabled={scan.isFetching || off} onClick={() => void scan.refetch()}>
            <RefreshCw className={scan.isFetching ? "animate-spin" : ""} /> {scan.isFetching ? t("wifi.client.scanning") : t("wifi.client.scan")}
          </Button>
        </div>
      }
    >
      {off ? (
        <Alert className="m-5 w-auto">
          <Info />
          <AlertDescription>{t("wifi.client.off")}</AlertDescription>
        </Alert>
      ) : scan.isError ? (
        <p className="px-5 py-6 text-sm text-destructive">{scan.error instanceof ApiFailure && scan.error.body?.detail ? scan.error.body.detail : t("error.network")}</p>
      ) : scan.data && scan.data.networks.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">{t("wifi.client.empty")}</p>
      ) : scan.data ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("wifi.field.ssid")}</TableHead>
              <TableHead>{t("wifi.client.signal")}</TableHead>
              <TableHead>{t("wifi.field.security")}</TableHead>
              <TableHead className="w-28" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {scan.data.networks.map((n) => (
              <TableRow key={n.ssid}>
                <TableCell>
                  {n.ssid} {n.in_use ? <Badge>{t("wifi.connected")}</Badge> : null}
                </TableCell>
                <TableCell>{n.signal}%</TableCell>
                <TableCell>{tDynamic(`wifi.client.sec.${n.security}`)}</TableCell>
                <TableCell>
                  {props.canJoin && !n.in_use ? (
                    JOINABLE.includes(n.security) ? (
                      <Button type="button" size="sm" variant="outline" aria-label={t("wifi.client.join_title", { ssid: n.ssid })} onClick={() => setJoining(n)}>
                        {t("wifi.client.join")}
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">{t("wifi.client.unsupported")}</span>
                    )
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <p className="px-5 py-6 text-sm text-muted-foreground">{t("wifi.client.scanning")}</p>
      )}
      {joining ? <JoinDialog iface={iface} net={joining} onClose={() => setJoining(null)} /> : null}
    </Section>
  );
}
