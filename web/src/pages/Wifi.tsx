import { wifiRadiosQuery, sessionQuery } from "@/api/queries.ts";
import type { AccessPoint, Radio, WifiBand, WifiConfig, WifiSecurity } from "@/api/types.ts";
import { FormCheckbox, FormRow } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useQuery } from "@tanstack/react-query";
import { Info, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useChanges } from "./changes.tsx";
import { ClientSection } from "./wifi-client.tsx";

const SECURITY: WifiSecurity[] = ["wpa2", "wpa3", "wpa2_wpa3", "open"];
const BAND_TEXT: Record<WifiBand, string> = { "2g": "2.4 GHz", "5g": "5 GHz" };

const blank = (radio?: Radio): AccessPoint => ({
  interface: radio?.interface ?? "",
  ssid: "",
  security: "wpa2",
  band: radio?.bands[0] ?? "2g",
  channel: radio?.bands[0] === "5g" ? 36 : 6,
  country: "TH",
  hidden: false,
  isolate_clients: false,
});

/** The form for one access point. The passphrase is write-only: left empty, the stored one stays. */
function ApDialog(props: { initial: AccessPoint; radios: Radio[]; taken: string[]; saving: boolean; onSave: (ap: AccessPoint) => Promise<boolean>; onClose: () => void }) {
  const { t, tDynamic } = useI18n();
  const editing = props.initial.ssid !== "";
  const [ap, setAp] = useState(props.initial);
  const [pass, setPass] = useState("");
  const radio = props.radios.find((r) => r.interface === ap.interface);
  const choices = props.radios.filter((r) => r.supports_ap && (r.interface === ap.interface || !props.taken.includes(r.interface)));
  const set = <K extends keyof AccessPoint>(k: K, v: AccessPoint[K]) => setAp({ ...ap, [k]: v });
  const needsPass = ap.security !== "open";
  const hasPass = pass !== "" || (props.initial.passphrase_set === true && needsPass);
  const ok = ap.interface !== "" && ap.ssid !== "" && Number.isInteger(ap.channel) && /^[A-Z]{2}$/.test(ap.country) && (!needsPass || hasPass);

  const save = async () => {
    const next: AccessPoint = { ...ap };
    delete next.passphrase_set;
    if (needsPass && pass !== "") next.passphrase = pass;
    else delete next.passphrase;
    if (await props.onSave(next)) props.onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t(editing ? "wifi.dialog.edit" : "wifi.dialog.add")}</DialogTitle>
          <DialogDescription>{t("wifi.dialog.desc")}</DialogDescription>
        </DialogHeader>
        <div>
          <FormRow label={t("wifi.field.interface")} htmlFor="ap-interface" hint={t("wifi.field.interface_hint")}>
            <Input id="ap-interface" className="font-mono" list="ap-radios" disabled={editing} value={ap.interface} onChange={(e) => set("interface", e.target.value.trim())} />
            <datalist id="ap-radios">
              {choices.map((r) => (
                <option key={r.interface} value={r.interface} />
              ))}
            </datalist>
          </FormRow>
          <FormRow label={t("wifi.field.ssid")} htmlFor="ap-ssid" hint={t("wifi.field.ssid_hint")}>
            <Input id="ap-ssid" value={ap.ssid} onChange={(e) => set("ssid", e.target.value)} />
          </FormRow>
          <FormRow label={t("wifi.field.security")}>
            <Select value={ap.security} onValueChange={(v) => set("security", v as WifiSecurity)}>
              <SelectTrigger aria-label={t("wifi.field.security")} className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SECURITY.map((s) => (
                  <SelectItem key={s} value={s}>
                    {tDynamic(`wifi.security.${s}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormRow>
          {needsPass ? (
            <FormRow label={t("wifi.field.passphrase")} htmlFor="ap-pass" hint={t(props.initial.passphrase_set ? "wifi.field.passphrase_keep" : "wifi.field.passphrase_hint")}>
              <Input id="ap-pass" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} />
            </FormRow>
          ) : null}
          <FormRow label={t("wifi.field.band")}>
            <Select
              value={ap.band}
              onValueChange={(v) => setAp({ ...ap, band: v as WifiBand, channel: v === "5g" ? 36 : 6 })}
            >
              <SelectTrigger aria-label={t("wifi.field.band")} className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(radio?.bands ?? ["2g", "5g"]).map((b) => (
                  <SelectItem key={b} value={b}>
                    {BAND_TEXT[b]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormRow>
          <FormRow label={t("wifi.field.channel")} htmlFor="ap-channel" hint={t("wifi.field.channel_hint")}>
            <Input id="ap-channel" inputMode="numeric" className="w-28 font-mono" value={String(ap.channel)} onChange={(e) => set("channel", Number(e.target.value))} />
          </FormRow>
          <FormRow label={t("wifi.field.country")} htmlFor="ap-country" hint={t("wifi.field.country_hint")}>
            <Input id="ap-country" className="w-28 font-mono uppercase" maxLength={2} value={ap.country} onChange={(e) => set("country", e.target.value.toUpperCase())} />
          </FormRow>
          <FormRow label={t("wifi.field.hidden")} hint={t("wifi.field.hidden_hint")}>
            <FormCheckbox id="ap-hidden" label={t("wifi.field.hidden")} checked={ap.hidden} onChange={(v) => set("hidden", v)} />
          </FormRow>
          <FormRow label={t("wifi.field.isolate")} hint={t("wifi.field.isolate_hint")}>
            <FormCheckbox id="ap-isolate" label={t("wifi.field.isolate")} checked={ap.isolate_clients} onChange={(v) => set("isolate_clients", v)} />
          </FormRow>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={!ok || props.saving} onClick={() => void save()}>
            {t("savebar.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function WifiPage() {
  const { t, tDynamic } = useI18n();
  const session = useQuery(sessionQuery);
  const flow = useChanges<WifiConfig>("wifi", session.data?.user.role === "admin");
  const radios = useQuery(wifiRadiosQuery);
  const [editing, setEditing] = useState<AccessPoint | null>(null);

  const cfg: WifiConfig = (flow.view?.pending ?? flow.view?.current) ?? { aps: [] };
  const edit = flow.canEdit;
  // The user's own save outcome: true when it went through, so the dialog can close.
  const put = (aps: AccessPoint[]) => flow.save({ aps }).then(() => true, () => false);

  return (
    <>
      <PageHeader title={t("wifi.title")} subtitle={t("wifi.subtitle")} />
      {flow.bar}
      {flow.available ? null : (
        <Alert>
          <Info />
          <AlertDescription>{t("wifi.unavailable")}</AlertDescription>
        </Alert>
      )}
      {flow.available && !flow.canEdit ? (
        <Alert>
          <Info />
          <AlertDescription>{t("wifi.read_only")}</AlertDescription>
        </Alert>
      ) : null}
      {flow.available ? (
        <Alert>
          <Info />
          <AlertDescription>{t("wifi.manager_note")}</AlertDescription>
        </Alert>
      ) : null}

      <ClientSection radios={radios.data ?? []} canJoin={session.data?.user.role === "admin"} />

      <Section
        title={t("wifi.aps.title")}
        desc={t("wifi.aps.desc")}
        flush
        actions={
          edit ? (
            <Button type="button" size="sm" onClick={() => setEditing(blank(radios.data?.find((r) => r.supports_ap && !cfg.aps.some((a) => a.interface === r.interface))))}>
              <Plus /> {t("wifi.aps.add")}
            </Button>
          ) : null
        }
      >
        {cfg.aps.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">{t("wifi.aps.empty")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("wifi.field.interface")}</TableHead>
                <TableHead>{t("wifi.field.ssid")}</TableHead>
                <TableHead>{t("wifi.field.security")}</TableHead>
                <TableHead>{t("wifi.col.radio")}</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {cfg.aps.map((a) => (
                <TableRow key={a.interface}>
                  <TableCell className="font-mono">{a.interface}</TableCell>
                  <TableCell>
                    {a.ssid} {a.hidden ? <Badge variant="outline">{t("wifi.field.hidden")}</Badge> : null}
                  </TableCell>
                  <TableCell>{tDynamic(`wifi.security.${a.security}`)}</TableCell>
                  <TableCell>
                    {BAND_TEXT[a.band]} · {t("wifi.field.channel")} {a.channel}
                  </TableCell>
                  <TableCell>
                    {edit ? (
                      <div className="flex gap-1">
                        <Button type="button" size="icon" variant="ghost" aria-label={t("common.edit") + " " + a.interface} onClick={() => setEditing(a)}>
                          <Pencil />
                        </Button>
                        <Button type="button" size="icon" variant="ghost" disabled={flow.saving} aria-label={t("common.remove_item", { item: a.interface })} onClick={() => void put(cfg.aps.filter((x) => x.interface !== a.interface))}>
                          <Trash2 />
                        </Button>
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title={t("wifi.radios.title")} desc={t("wifi.radios.desc")} flush>
        <QueryState query={radios} skeleton={120}>
          {(list) =>
            list.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted-foreground">{t("wifi.radios.empty")}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("wifi.field.interface")}</TableHead>
                    <TableHead>{t("wifi.radios.phy")}</TableHead>
                    <TableHead>MAC</TableHead>
                    <TableHead>{t("wifi.radios.mode")}</TableHead>
                    <TableHead>{t("wifi.field.band")}</TableHead>
                    <TableHead>{t("wifi.radios.ap")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.map((r) => (
                    <TableRow key={r.interface}>
                      <TableCell className="font-mono">{r.interface}</TableCell>
                      <TableCell className="font-mono">{r.phy}</TableCell>
                      <TableCell className="font-mono">{r.mac ?? "—"}</TableCell>
                      <TableCell>{r.mode}</TableCell>
                      <TableCell>{r.bands.map((b) => BAND_TEXT[b]).join(", ")}</TableCell>
                      <TableCell>{r.supports_ap ? t("common.yes") : t("wifi.radios.no_ap")}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
          }
        </QueryState>
      </Section>

      {editing ? (
        <ApDialog
          initial={editing}
          radios={radios.data ?? []}
          taken={cfg.aps.map((a) => a.interface)}
          saving={flow.saving}
          onSave={(ap) => put([...cfg.aps.filter((x) => x.interface !== ap.interface), ap])}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}
