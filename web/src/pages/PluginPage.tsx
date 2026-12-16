import { ApiFailure, postJson } from "@/api/client.ts";
import { sessionQuery } from "@/api/queries.ts";
import type { PluginField, PluginSection, PluginStatusField, PluginUi } from "@/api/types.ts";
import { FormRow, FormSwitch } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Obj = Record<string, unknown>;
type Tx = (key: string) => string;

const call = <T,>(id: string, method: string, params?: unknown) =>
  postJson<T>(`/plugins/${encodeURIComponent(id)}/call`, { method, params: params ?? null });

/** One field, and the lists inside it, drawn from the plugin's schema. */
function FieldEditor(props: { field: PluginField; obj: Obj; tx: Tx; disabled: boolean; onChange: (next: Obj) => void }) {
  const { field: f, obj, tx, disabled } = props;
  const set = (v: unknown) => props.onChange({ ...obj, [f.key]: v });
  const id = `pf-${f.key}`;
  const row = (children: React.ReactNode) => (
    <FormRow label={tx(f.label_key)} {...(f.hint_key ? { hint: tx(f.hint_key) } : {})} htmlFor={id}>
      {children}
    </FormRow>
  );
  switch (f.type) {
    case "switch":
      return row(<FormSwitch checked={obj[f.key] === true} disabled={disabled} label={tx(f.label_key)} onChange={set} />);
    case "number":
      return row(<Input id={id} type="number" min={f.min} max={f.max} className="w-32 font-mono" disabled={disabled} value={String(obj[f.key] ?? "")} onChange={(e) => set(e.target.value === "" ? "" : Number(e.target.value))} />);
    case "select":
      return row(
        <Select value={String(obj[f.key] ?? "")} disabled={disabled} onValueChange={set}>
          <SelectTrigger id={id} aria-label={tx(f.label_key)} className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {f.options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {tx(o.label_key)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>,
      );
    case "text": {
      const secret = f.secret_if !== undefined && obj[f.secret_if] === true;
      return row(
        <Input
          id={id}
          type={secret ? "password" : "text"}
          autoComplete={secret ? "new-password" : "off"}
          disabled={disabled}
          placeholder={secret && obj["value_set"] === true ? "••••••••" : ""}
          value={String(obj[f.key] ?? "")}
          onChange={(e) => set(e.target.value)}
        />,
      );
    }
    case "list": {
      const items = (Array.isArray(obj[f.key]) ? obj[f.key] : []) as Obj[];
      const update = (next: Obj[]) => set(next);
      return (
        <div className="border-b border-border/60 py-3 last:border-b-0">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium">{tx(f.label_key)}</span>
            {disabled ? null : (
              <Button type="button" size="sm" variant="outline" onClick={() => update([...items, structuredClone(f.default)])}>
                <Plus /> {tx(f.add_label_key)}
              </Button>
            )}
          </div>
          {items.map((item, i) => (
            <div key={i} className="mb-3 rounded-lg border bg-muted/30 px-4">
              <div className="flex items-center justify-between pt-2">
                <span className="font-mono text-sm">{(f.title && String(item[f.title] ?? "")) || `#${i + 1}`}</span>
                {disabled ? null : (
                  <Button type="button" size="icon" variant="ghost" aria-label={`${tx(f.label_key)} #${i + 1}`} onClick={() => update(items.filter((_, j) => j !== i))}>
                    <Trash2 />
                  </Button>
                )}
              </div>
              {f.fields.map((inner) => (
                <FieldEditor key={inner.key} field={inner} obj={item} tx={tx} disabled={disabled} onChange={(next) => update(items.map((x, j) => (j === i ? next : x)))} />
              ))}
            </div>
          ))}
        </div>
      );
    }
  }
}

function StatusSection(props: { id: string; s: Extract<PluginSection, { kind: "status" }>; tx: Tx }) {
  const { id, s, tx } = props;
  const { lang } = useI18n();
  const q = useQuery({ queryKey: ["plugin", id, "status", s.method], queryFn: () => call<Obj>(id, s.method), refetchInterval: 5000 });
  const show = (f: PluginStatusField, v: unknown) => {
    if (f.format === "badge") return <Badge variant="outline">{tx(`${f.label_key}.${String(v)}`)}</Badge>;
    if (f.format === "time") return typeof v === "number" && v > 0 ? new Date(v * 1000).toLocaleString(lang) : "—";
    return v === undefined || v === "" ? "—" : String(v);
  };
  return (
    <Section title={tx(s.title_key)}>
      <QueryState query={q} skeleton={80}>
        {(data) => s.fields.map((f) => (
          <FormRow key={f.key} label={tx(f.label_key)}>
            <span className="pt-1.5">{show(f, data[f.key])}</span>
          </FormRow>
        ))}
      </QueryState>
    </Section>
  );
}

function FormSection(props: { id: string; s: Extract<PluginSection, { kind: "form" }>; tx: Tx; canWrite: boolean }) {
  const { id, s, tx } = props;
  const { t, tDynamic } = useI18n();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["plugin", id, "form", s.get], queryFn: () => call<Obj>(id, s.get) });
  const [draft, setDraft] = useState<Obj | null>(null);
  const save = useMutation({
    mutationFn: (v: Obj) => call(id, s.set, v),
    onSuccess: () => {
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["plugin", id] });
      toast.success(t("savebar.saved"));
    },
    onError: (e) => {
      if (e instanceof ApiFailure && e.body) toast.error(tDynamic(e.body.message_key), { ...(e.body.detail ? { description: e.body.detail } : {}) });
      else toast.error(t("error.network"));
    },
  });
  return (
    <Section
      title={tx(s.title_key)}
      actions={
        props.canWrite ? (
          <Button type="button" size="sm" disabled={draft === null || save.isPending} onClick={() => draft && save.mutate(draft)}>
            {t("savebar.save")}
          </Button>
        ) : null
      }
    >
      <QueryState query={q} skeleton={160}>
        {(data) => {
          const cur = draft ?? data;
          return s.fields.map((f) => (
            <FieldEditor key={f.key} field={f} obj={cur} tx={tx} disabled={!props.canWrite} onChange={setDraft} />
          ));
        }}
      </QueryState>
    </Section>
  );
}

export function PluginPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const { lang, t } = useI18n();
  const qc = useQueryClient();
  const session = useQuery(sessionQuery);
  const canWrite = session.data?.user.role === "admin";
  const ui = useQuery({ queryKey: ["plugin", id, "ui"], queryFn: () => call<PluginUi>(id, "plugin.ui") });
  const texts = useQuery({ queryKey: ["plugin", id, "i18n", lang], queryFn: () => call<Record<string, string>>(id, "plugin.i18n", { lang }) });
  const act = useMutation({
    mutationFn: (method: string) => call(id, method),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["plugin", id] }),
  });
  const tx: Tx = (key) => texts.data?.[key] ?? key;

  return (
    <>
      <PageHeader title={texts.data?.[`${id.split("-")[0]}.menu`] ?? id} subtitle={id} />
      <QueryState query={ui} skeleton={200}>
        {(schema) =>
          schema.sections.map((s, i) => {
            if (s.kind === "status") return <StatusSection key={i} id={id} s={s} tx={tx} />;
            if (s.kind === "form") return <FormSection key={i} id={id} s={s} tx={tx} canWrite={canWrite} />;
            return canWrite ? (
              <div key={i}>
                <Button type="button" variant="outline" disabled={act.isPending} onClick={() => act.mutate(s.method)}>
                  {tx(s.label_key)}
                </Button>
              </div>
            ) : null;
          })
        }
      </QueryState>
      <span className="sr-only">{t("plugins.col.name")}</span>
    </>
  );
}
