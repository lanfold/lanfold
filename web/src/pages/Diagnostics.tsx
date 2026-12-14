import { postJson } from "@/api/client.ts";
import { diagnosticsQuery } from "@/api/queries.ts";
import type { DiagnosticsState } from "@/api/types.ts";
import { PageHeader, Section, Stat } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Input } from "@/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

export function DiagnosticsPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(diagnosticsQuery);

  const [pingTarget, setPingTarget] = useState("1.1.1.1");
  const [pingVer, setPingVer] = useState("IPv4");
  const [pingIface, setPingIface] = useState("wlan1");
  const [traceTarget, setTraceTarget] = useState("google.com");
  const [traceProto, setTraceProto] = useState("ICMP");
  const [nsTarget, setNsTarget] = useState("portal.example.local");
  const [nsServer, setNsServer] = useState("127.0.0.1");
  const [portalUrl, setPortalUrl] = useState("http://connectivitycheck.gstatic.com/generate_204");
  const [speedServer, setSpeedServer] = useState("Cloudflare (BKK)");
  const [wolTarget, setWolTarget] = useState("3c:7c:3f:aa:10:01 (ARMZI-PC)");
  const [cleared, setCleared] = useState(false);

  const runMut = useMutation({
    mutationFn: (vars: { tool: string; target: string }) => postJson<DiagnosticsState>("/diagnostics/run", vars),
    onSuccess: (res) => {
      qc.setQueryData(diagnosticsQuery.queryKey, res);
      setCleared(false);
    },
  });

  return (
    <>
      <PageHeader title="Diagnostics" subtitle={t("diag.subtitle")} />

      <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-4">
        <Card className="gap-2.5 p-4">
          <label htmlFor="dg-ping" className="font-semibold">
            Ping
          </label>
          <div className="flex gap-1.5">
            <Input
              id="dg-ping"
              value={pingTarget}
              onChange={(e) => setPingTarget(e.target.value)}
              className="font-mono text-[13px]"
            />
            <Button
              type="button"
              size="sm"
              disabled={runMut.isPending}
              onClick={() => runMut.mutate({ tool: "ping", target: pingTarget })}
            >
              Ping
            </Button>
          </div>
          <div className="flex gap-1.5">
            <Select value={pingVer} onValueChange={setPingVer}>
              <SelectTrigger aria-label="IP version" className="w-24">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="IPv4">IPv4</SelectItem>
                <SelectItem value="IPv6">IPv6</SelectItem>
              </SelectContent>
            </Select>
            <Select value={pingIface} onValueChange={setPingIface}>
              <SelectTrigger aria-label="interface" className="flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="wlan1">via wlan1</SelectItem>
                <SelectItem value="eth0">via eth0</SelectItem>
                <SelectItem value="tailscale0">via tailscale0</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </Card>

        <Card className="gap-2.5 p-4">
          <label htmlFor="dg-trace" className="font-semibold">
            Traceroute
          </label>
          <div className="flex gap-1.5">
            <Input
              id="dg-trace"
              value={traceTarget}
              onChange={(e) => setTraceTarget(e.target.value)}
              className="font-mono text-[13px]"
            />
            <Button
              type="button"
              size="sm"
              disabled={runMut.isPending}
              onClick={() => runMut.mutate({ tool: "traceroute", target: traceTarget })}
            >
              Trace
            </Button>
          </div>
          <Select value={traceProto} onValueChange={setTraceProto}>
            <SelectTrigger aria-label="protocol" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ICMP">ICMP</SelectItem>
              <SelectItem value="UDP">UDP</SelectItem>
              <SelectItem value="TCP">TCP</SelectItem>
            </SelectContent>
          </Select>
        </Card>

        <Card className="gap-2.5 p-4">
          <label htmlFor="dg-ns" className="font-semibold">
            Nslookup
          </label>
          <div className="flex gap-1.5">
            <Input
              id="dg-ns"
              value={nsTarget}
              onChange={(e) => setNsTarget(e.target.value)}
              className="font-mono text-[13px]"
            />
            <Button
              type="button"
              size="sm"
              disabled={runMut.isPending}
              onClick={() => runMut.mutate({ tool: "nslookup", target: nsTarget })}
            >
              Lookup
            </Button>
          </div>
          <Select value={nsServer} onValueChange={setNsServer}>
            <SelectTrigger aria-label="DNS server" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="127.0.0.1">Pi DNS (127.0.0.1)</SelectItem>
              <SelectItem value="172.16.40.1">Upstream (172.16.40.1)</SelectItem>
              <SelectItem value="1.1.1.1">1.1.1.1</SelectItem>
            </SelectContent>
          </Select>
        </Card>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-4">
        <Card className="gap-2.5 p-4">
          <label htmlFor="dg-portal" className="font-semibold">
            {t("diag.portal")}
          </label>
          <div className="flex gap-1.5">
            <Input
              id="dg-portal"
              value={portalUrl}
              onChange={(e) => setPortalUrl(e.target.value)}
              className="font-mono text-[13px]"
            />
            <Button
              type="button"
              size="sm"
              disabled={runMut.isPending}
              onClick={() => runMut.mutate({ tool: "portal", target: portalUrl })}
            >
              {t("diag.check")}
            </Button>
          </div>
          <span className="text-xs text-muted-foreground">{t("diag.portal_hint")}</span>
        </Card>

        <Card className="gap-2.5 p-4">
          <label htmlFor="dg-speed" className="font-semibold">
            Speedtest
          </label>
          <div className="flex gap-1.5">
            <Input
              id="dg-speed"
              value={speedServer}
              onChange={(e) => setSpeedServer(e.target.value)}
              className="font-mono text-[13px]"
            />
            <Button
              type="button"
              size="sm"
              disabled={runMut.isPending}
              onClick={() => runMut.mutate({ tool: "speedtest", target: speedServer })}
            >
              {t("diag.start")}
            </Button>
          </div>
          <span className="text-xs text-muted-foreground">{t("diag.speed_hint")}</span>
        </Card>

        <Card className="gap-2.5 p-4">
          <label htmlFor="dg-wol" className="font-semibold">
            Wake-on-LAN
          </label>
          <div className="flex gap-1.5">
            <Input
              id="dg-wol"
              value={wolTarget}
              onChange={(e) => setWolTarget(e.target.value)}
              className="font-mono text-[13px]"
            />
            <Button
              type="button"
              size="sm"
              disabled={runMut.isPending}
              onClick={() => runMut.mutate({ tool: "wol", target: wolTarget })}
            >
              {t("diag.wake")}
            </Button>
          </div>
          <span className="text-xs text-muted-foreground">{t("diag.wol_hint")}</span>
        </Card>
      </div>

      <QueryState query={query} skeleton={260}>
        {(d) => (
          <>
            <Section
              title={cleared ? t("diag.output_cleared") : `${t("diag.output")} · ${d.output_cmd}`}
              {...(cleared ? {} : { desc: t("diag.finished_in", { s: d.output_duration }) })}
              flush
              actions={
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      void navigator.clipboard?.writeText(d.output_lines.join("\n"));
                      toast.success(t("diag.copied"));
                    }}
                  >
                    {t("diag.copy")}
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setCleared(true)}>
                    {t("diag.clear")}
                  </Button>
                </>
              }
            >
              <pre className="m-0 overflow-x-auto bg-console-background px-5 py-3.5 font-mono text-[12.5px] leading-relaxed text-console-foreground">
                {cleared ? "—" : d.output_lines.join("\n")}
              </pre>
            </Section>

            <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
              <Stat label={t("diag.stat.gw")} value={d.latency_gw} sub={d.gw_ip} />
              <Stat label={t("diag.stat.dns")} value={d.latency_1111} sub="median 5x" />
              <Stat label={t("diag.stat.speed")} value={d.speedtest_last} sub={d.speedtest_detail} />
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}
