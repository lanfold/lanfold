import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Progress } from "@/components/ui/progress.tsx";
import { cn } from "@/lib/utils.ts";
import type { ReactNode } from "react";

export function PageHeader(props: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{props.title}</h1>
        {props.subtitle ? <p className="text-muted-foreground">{props.subtitle}</p> : null}
      </div>
      {props.actions ? <div className="flex flex-wrap items-center gap-2">{props.actions}</div> : null}
    </header>
  );
}

export function Stat(props: { label: string; value: string; sub?: string }) {
  return (
    <Card className="gap-1 px-[18px] py-4">
      <span className="text-xs font-medium text-muted-foreground">{props.label}</span>
      <span className="text-[22px] leading-7 font-semibold tracking-tight">{props.value}</span>
      {props.sub ? <span className="text-xs text-muted-foreground">{props.sub}</span> : null}
    </Card>
  );
}

/** Card with a bordered header strip, as in the design (Card / head + body). */
export function Section(props: {
  title: string;
  desc?: string;
  actions?: ReactNode;
  children: ReactNode;
  /** Body without padding, for tables that run edge to edge. */
  flush?: boolean;
}) {
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="flex flex-wrap items-center gap-2.5 border-b px-5 py-4 [.border-b]:pb-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <CardTitle role="heading" aria-level={2} className="text-[15px]">{props.title}</CardTitle>
          {props.desc ? <CardDescription>{props.desc}</CardDescription> : null}
        </div>
        {props.actions ? <div className="flex items-center gap-1.5">{props.actions}</div> : null}
      </CardHeader>
      <CardContent className={cn(props.flush ? "overflow-x-auto p-0" : "px-5 pt-1 pb-2")}>{props.children}</CardContent>
    </Card>
  );
}

/** Two-column key/value table for "System"-style cards. */
export function KeyValues({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return (
    <table className="w-full border-separate border-spacing-0">
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k} className="[&:last-child>*]:border-b-0">
            <th scope="row" className="w-[42%] border-b py-2 pr-3.5 text-left align-top font-medium text-muted-foreground">
              {k}
            </th>
            <td className="border-b py-2 [overflow-wrap:anywhere]">{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Meter({ ratio, label, value }: { ratio: number; label: string; value: string }) {
  const pct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between gap-3 text-[13px]">
        <span>{label}</span>
        <span className="text-muted-foreground">
          {value} · {pct}%
        </span>
      </div>
      <Progress value={pct} aria-label={label} className={cn("h-1.5", pct >= 85 && "[&>*]:bg-warning")} />
    </div>
  );
}
