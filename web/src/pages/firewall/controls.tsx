import type { FwPolicy } from "@/api/types.ts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import type { ReactNode } from "react";

const POLICIES: FwPolicy[] = ["accept", "reject", "drop"];
const NONE = "__none__";

export function PolicySelect(props: {
  value: FwPolicy;
  onChange: (v: FwPolicy) => void;
  ariaLabel: string;
  id?: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <Select value={props.value} onValueChange={(v) => props.onChange(v as FwPolicy)} disabled={props.disabled}>
      <SelectTrigger id={props.id} aria-label={props.ariaLabel} className={props.className ?? "w-28"}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {POLICIES.map((p) => (
          <SelectItem key={p} value={p}>
            {p}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A zone picker with one extra entry for "no zone" (any zone, or the router itself). */
export function ZoneSelect(props: {
  value: string | undefined;
  zones: readonly string[];
  noneLabel: string;
  onChange: (v: string | undefined) => void;
  ariaLabel: string;
  id?: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <Select
      value={props.value ?? NONE}
      onValueChange={(v) => props.onChange(v === NONE ? undefined : v)}
      disabled={props.disabled}
    >
      <SelectTrigger id={props.id} aria-label={props.ariaLabel} className={props.className ?? "w-full"}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{props.noneLabel}</SelectItem>
        {props.zones.map((z) => (
          <SelectItem key={z} value={z}>
            {z}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A zone picker without a "none" entry. */
export function RequiredZoneSelect(props: {
  value: string;
  zones: readonly string[];
  onChange: (v: string) => void;
  ariaLabel: string;
  id?: string;
}) {
  return (
    <Select value={props.value} onValueChange={props.onChange}>
      <SelectTrigger id={props.id} aria-label={props.ariaLabel} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {props.zones.map((z) => (
          <SelectItem key={z} value={z}>
            {z}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Field(props: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={props.htmlFor} className="text-sm font-medium">
        {props.label}
      </label>
      {props.children}
      {props.hint ? <span className="text-xs text-muted-foreground">{props.hint}</span> : null}
    </div>
  );
}
