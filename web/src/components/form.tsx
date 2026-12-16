import { StatusDot } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { cn } from "@/lib/utils.ts";
import { Check, Plus, X } from "lucide-react";
import { useState, type ReactNode } from "react";

export function FormRow(props: {
  label: string;
  htmlFor?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start gap-x-6 gap-y-1.5 border-b border-border/60 py-3 last:border-b-0">
      {props.htmlFor ? (
        <label htmlFor={props.htmlFor} className="w-full shrink-0 pt-1.5 font-medium md:w-[220px]">
          {props.label}
        </label>
      ) : (
        <span className="w-full shrink-0 pt-1.5 font-medium md:w-[220px]">{props.label}</span>
      )}
      <div className="flex min-w-0 max-w-[560px] flex-1 basis-[320px] flex-col gap-1.5">
        {props.children}
        {props.hint ? <span className="text-xs leading-relaxed text-muted-foreground">{props.hint}</span> : null}
      </div>
    </div>
  );
}

export function FormCheckbox(props: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  srOnlyLabel?: boolean;
  disabled?: boolean;
}) {
  return (
    <label htmlFor={props.id} className="inline-flex cursor-pointer items-center gap-2 select-none">
      <input
        id={props.id}
        type="checkbox"
        className="sr-only"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
          props.checked ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background",
        )}
      >
        {props.checked ? <Check className="size-3" /> : null}
      </span>
      <span className={props.srOnlyLabel ? "sr-only" : undefined}>{props.label}</span>
    </label>
  );
}

export function FormSwitch(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50",
        props.checked ? "bg-primary" : "bg-muted",
      )}
    >
      <span
        className={cn(
          "pointer-events-none block size-4 rounded-full bg-background shadow-xs transition-transform",
          props.checked ? "translate-x-[18px]" : "translate-x-[2px]",
        )}
      />
    </button>
  );
}

export function StringListInput(props: {
  values: string[];
  onChange: (values: string[]) => void;
  label: string;
  placeholder: string;
  removeLabel: (item: string) => string;
  addLabel: string;
}) {
  const [draft, setDraft] = useState("");

  const add = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    props.onChange([...props.values, trimmed]);
    setDraft("");
  };

  return (
    <div className="flex flex-col gap-1.5">
      {props.values.map((val, idx) => (
        <div key={`${idx}-${val}`} className="flex gap-1.5">
          <Input
            aria-label={props.label}
            value={val}
            onChange={(e) => {
              const next = [...props.values];
              next[idx] = e.target.value;
              props.onChange(next);
            }}
            className="font-mono text-[13px]"
          />
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={props.removeLabel(val)}
            onClick={() => props.onChange(props.values.filter((_, i) => i !== idx))}
          >
            <X />
          </Button>
        </div>
      ))}
      <div className="flex gap-1.5">
        <Input
          aria-label={props.addLabel}
          value={draft}
          placeholder={props.placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          className="font-mono text-[13px]"
        />
        <Button type="button" variant="outline" size="icon-sm" aria-label={props.addLabel} onClick={add}>
          <Plus />
        </Button>
      </div>
    </div>
  );
}

export function Savebar(props: {
  unapplied: number;
  dirty: boolean;
  saving: boolean;
  applying: boolean;
  onReset: () => void;
  onSave: () => void;
  onSaveAndApply: () => void;
}) {
  const { t } = useI18n();
  const count = props.unapplied + (props.dirty ? 1 : 0);

  return (
    <Card className="flex flex-row flex-wrap items-center gap-2 bg-muted/40 px-4 py-3">
      {count > 0 ? (
        <Badge variant="outline" className="border-warning-border bg-warning-background text-warning-foreground">
          <StatusDot health="warn" />
          {t("savebar.unapplied", { n: count })}
        </Badge>
      ) : (
        <span className="text-[13px] text-muted-foreground">{t("savebar.clean")}</span>
      )}
      <span className="flex-1" />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={(!props.dirty && props.unapplied === 0) || props.saving || props.applying}
        onClick={props.onReset}
      >
        {t("savebar.reset")}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!props.dirty || props.saving || props.applying}
        onClick={props.onSave}
      >
        {t("savebar.save")}
      </Button>
      <Button
        type="button"
        size="sm"
        disabled={(count === 0 && !props.dirty) || props.saving || props.applying}
        onClick={props.onSaveAndApply}
      >
        {props.applying ? t("savebar.applying") : t("savebar.save_apply")}
      </Button>
    </Card>
  );
}
