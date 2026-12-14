import { putJson } from "@/api/client.ts";
import { terminalQuery } from "@/api/queries.ts";
import type { TerminalState } from "@/api/types.ts";
import { FormCheckbox, FormRow } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { cn } from "@/lib/utils.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Box, Copy, ExternalLink, Play, Plus, TerminalSquare } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export function TerminalPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(terminalQuery);
  const [activeTab, setActiveTab] = useState("term-1");
  const [cmdInput, setCmdInput] = useState("");

  const saveMut = useMutation({
    mutationFn: (next: TerminalState) => putJson<TerminalState>("/system/terminal", next),
    onSuccess: (res) => {
      qc.setQueryData(terminalQuery.queryKey, res);
    },
  });

  const runInTerminal = (state: TerminalState, cmd: string) => {
    const trimmed = cmd.trim();
    if (!trimmed) return;
    const output =
      trimmed === "clear"
        ? ["krisana@gw-pi:~$ "]
        : [
            ...(state.tabs.find((tb) => tb.id === activeTab)?.lines ?? []).slice(0, -1),
            `krisana@gw-pi:~$ ${trimmed}`,
            `(simulated) executed: ${trimmed}`,
            "krisana@gw-pi:~$ ",
          ];
    saveMut.mutate({
      ...state,
      tabs: state.tabs.map((tb) => (tb.id === activeTab ? { ...tb, lines: output } : tb)),
    });
  };

  return (
    <>
      <PageHeader
        title="Terminal"
        subtitle={t("term.subtitle")}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={() => toast.info(t("term.new_window"))}>
            <ExternalLink />
            {t("term.open_window")}
          </Button>
        }
      />

      <QueryState query={query} skeleton={460}>
        {(d) => {
          const current = d.tabs.find((tb) => tb.id === activeTab) ?? d.tabs[0];

          return (
            <>
              <section className="overflow-hidden rounded-xl border border-border bg-console-background text-console-foreground shadow-xs">
                <div className="flex flex-wrap items-center gap-1 border-b border-white/10 px-2.5 py-2">
                  {d.tabs.map((tb) => {
                    const active = tb.id === current?.id;
                    return (
                      <button
                        key={tb.id}
                        type="button"
                        onClick={() => setActiveTab(tb.id)}
                        className={cn(
                          "inline-flex h-7 items-center gap-2 rounded-md px-3 text-[13px] transition-colors",
                          active ? "bg-white/15 text-white" : "text-white/60 hover:text-white",
                        )}
                      >
                        {tb.kind === "shell" ? <TerminalSquare className="size-3.5" /> : <Box className="size-3.5" />}
                        {tb.title}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    aria-label={t("term.new_tab")}
                    onClick={() => {
                      const id = `term-${Date.now()}`;
                      saveMut.mutate({
                        ...d,
                        tabs: [
                          ...d.tabs,
                          { id, title: `gw-pi #${d.tabs.length + 1}`, kind: "shell", lines: ["krisana@gw-pi:~$ "] },
                        ],
                      });
                      setActiveTab(id);
                    }}
                    className="inline-flex size-7 items-center justify-center rounded-md text-white/60 hover:bg-white/10 hover:text-white"
                  >
                    <Plus className="size-3.5" />
                  </button>
                  <span className="flex-1" />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 text-white/70 hover:bg-white/10 hover:text-white"
                    onClick={() => {
                      void navigator.clipboard?.writeText(current?.lines.join("\n") ?? "");
                      toast.success(t("diag.copied"));
                    }}
                  >
                    <Copy className="size-3.5" />
                    {t("diag.copy")}
                  </Button>
                  <span className="font-mono text-[11px] text-white/50">120×32 · UTF-8</span>
                </div>

                <pre
                  className="m-0 min-h-[380px] overflow-x-auto px-4.5 py-4 font-mono leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"
                  style={{ fontSize: `${d.font_size}px` }}
                >
                  {current?.lines.join("\n")}
                </pre>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runInTerminal(d, cmdInput);
                    setCmdInput("");
                  }}
                  className="flex items-center gap-2 border-t border-white/10 px-4 py-2"
                >
                  <span className="font-mono text-xs text-emerald-400">$</span>
                  <Input
                    aria-label="Shell command"
                    value={cmdInput}
                    onChange={(e) => setCmdInput(e.target.value)}
                    placeholder={t("term.cmd_placeholder")}
                    className="h-8 border-0 bg-transparent px-1 font-mono text-[13px] text-white shadow-none focus-visible:ring-0"
                  />
                  <Button type="submit" size="sm" variant="secondary">
                    {t("term.run")}
                  </Button>
                </form>
              </section>

              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4">
                <Section
                  title={t("term.saved_cmds")}
                  flush
                  actions={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        saveMut.mutate({
                          ...d,
                          saved_commands: [...d.saved_commands, { id: `sc-${Date.now()}`, cmd: "uptime" }],
                        })
                      }
                    >
                      <Plus />
                      {t("common.add")}
                    </Button>
                  }
                >
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[70%]">{t("term.col.cmd")}</TableHead>
                        <TableHead className="w-[30%] text-right">
                          <span className="sr-only">{t("common.actions")}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {d.saved_commands.map((sc) => (
                        <TableRow key={sc.id}>
                          <TableCell className="font-mono text-xs text-muted-foreground">{sc.cmd}</TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => runInTerminal(d, sc.cmd)}
                            >
                              <Play />
                              {t("term.run")}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>

                <Section title={t("nav.settings")}>
                  <FormRow label="Shell" htmlFor="tm-shell">
                    <Select value={d.shell} onValueChange={(v) => saveMut.mutate({ ...d, shell: v })}>
                      <SelectTrigger id="tm-shell" className="w-56">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="bash (krisana)">bash (krisana)</SelectItem>
                        <SelectItem value="sh (root)">sh (root)</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label={t("term.font_size")} htmlFor="tm-font">
                    <Select
                      value={d.font_size}
                      onValueChange={(v) => saveMut.mutate({ ...d, font_size: v as TerminalState["font_size"] })}
                    >
                      <SelectTrigger id="tm-font" className="w-36">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="12">12 px</SelectItem>
                        <SelectItem value="13">13 px</SelectItem>
                        <SelectItem value="14">14 px</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label={t("term.audit_log")} hint={t("term.audit_log_hint")}>
                    <FormCheckbox
                      id="tm-audit"
                      checked={d.audit_log}
                      onChange={(v) => saveMut.mutate({ ...d, audit_log: v })}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("term.idle_timeout")}>
                    <FormCheckbox
                      id="tm-idle"
                      checked={d.idle_timeout}
                      onChange={(v) => saveMut.mutate({ ...d, idle_timeout: v })}
                      label={t("common.enable")}
                    />
                  </FormRow>
                </Section>
              </div>
            </>
          );
        }}
      </QueryState>
    </>
  );
}
