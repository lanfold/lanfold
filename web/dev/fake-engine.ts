// Dev-only stand-in for one category of the agent's apply engine: saving does not apply,
// an apply opens a confirmation window, a window that runs out rolls back. The category
// supplies what is specific to it (validation, plan lines, secrets).

import type { ApplyHandle, ChangesView, PlanEntry } from "../src/api/types.ts";
import type { FakeError } from "./fake-firewall.ts";

const err = (status: number, code: string, key: string, detail?: string): FakeError => ({
  status,
  body: { code, message_key: key, ...(detail ? { detail } : {}) },
});

export function createFakeEngine<C>(spec: {
  category: string;
  backend: string;
  sample: () => C | null;
  /** The reason a configuration is refused, or null. */
  validate: (c: unknown) => string | null;
  /** What applying `want` over `have` changes, one line each. */
  describe: (have: C | null, want: C) => string[];
  /** The reason the system refuses to apply `c`, or null. */
  refuse?: (c: C) => string | null;
  /** A save that leaves a secret out keeps the stored one. */
  keepSecrets?: (next: C, previous: C | null) => void;
  /** The configuration as shown to a client. */
  redact?: (c: C) => C;
}) {
  const defaultWindow = () => Number(process.env.LANFOLD_FAKE_WINDOW_S ?? 90);
  let windowS = defaultWindow();
  let current = spec.sample();
  let pending: C | null = null;
  let waiting: { id: string; deadline: number; applied: C } | null = null;
  let counter = 0;
  const expire = () => {
    if (waiting && Date.now() >= waiting.deadline) waiting = null;
  };
  const show = (c: C | null) => (c && spec.redact ? spec.redact(structuredClone(c)) : c);

  return {
    configure(opts: { windowS?: number; reset?: boolean }): void {
      if (opts.reset) {
        current = spec.sample();
        pending = null;
        waiting = null;
        windowS = defaultWindow();
      }
      if (opts.windowS !== undefined && opts.windowS > 0) windowS = opts.windowS;
    },
    view(): ChangesView<C> {
      expire();
      return {
        current: show(current),
        pending: show(pending),
        waiting: waiting
          ? { id: waiting.id, remaining_s: Math.max(0, Math.ceil((waiting.deadline - Date.now()) / 1000)), categories: [spec.category] }
          : null,
        backend: spec.backend,
        features: [],
      };
    },
    save(body: unknown): { ok: true } | FakeError {
      const next = structuredClone(body) as C;
      spec.keepSecrets?.(next, pending ?? current);
      const problem = spec.validate(next);
      if (problem) return err(422, "invalid", "error.invalid_config", `invalid ${spec.category}: ${problem}`);
      pending = next;
      return { ok: true };
    },
    plan(): PlanEntry[] {
      if (!pending) return [];
      const lines = spec.describe(current, pending);
      return lines.length ? [{ category: spec.category, lines }] : [];
    },
    apply(): ApplyHandle | FakeError {
      expire();
      if (waiting) return err(409, "busy", "error.apply_busy");
      if (!pending) return err(409, "nothing_pending", "error.nothing_pending");
      const why = spec.refuse?.(pending);
      if (why) return err(409, "rolled_back", "error.rolled_back", `${spec.category}: ${why}`);
      counter += 1;
      waiting = { id: `fake-${spec.category}-${counter}`, deadline: Date.now() + windowS * 1000, applied: pending };
      return { id: waiting.id, confirm_within_s: windowS, categories: [spec.category] };
    },
    confirm(id: string): { ok: true } | FakeError {
      expire();
      if (!waiting || waiting.id !== id) return err(409, "not_pending", "error.apply_not_pending");
      current = waiting.applied;
      pending = null;
      waiting = null;
      return { ok: true };
    },
    rollback(id: string): { ok: true } | FakeError {
      expire();
      if (!waiting || waiting.id !== id) return err(409, "not_pending", "error.apply_not_pending");
      waiting = null;
      return { ok: true };
    },
    discard(): { ok: true } {
      pending = null;
      return { ok: true };
    },
  };
}
