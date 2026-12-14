import type { MetricPoint } from "@/api/types.ts";
import { useEffect, useState } from "react";

/** Samples kept for the realtime view: 3 minutes at one point per 2 s. */
export const REALTIME_POINTS = 90;

export type StreamState = "connecting" | "live" | "paused" | "lost";

/**
 * Realtime metrics over server-sent events (`/api/v1/stream/metrics`).
 * Paused = the connection is closed, so the server stops sending.
 */
export function useMetricsStream(enabled: boolean, paused: boolean): { points: MetricPoint[]; state: StreamState } {
  const [points, setPoints] = useState<MetricPoint[]>([]);
  const [state, setState] = useState<StreamState>("connecting");

  useEffect(() => {
    if (!enabled || paused) return;
    // EventSource reconnects by itself after a drop; "lost" only flags the gap meanwhile.
    const es = new EventSource("/api/v1/stream/metrics", { withCredentials: true });
    const onSnapshot = (e: MessageEvent<string>) => {
      setPoints((JSON.parse(e.data) as MetricPoint[]).slice(-REALTIME_POINTS));
      setState("live");
    };
    const onPoint = (e: MessageEvent<string>) => {
      const p = JSON.parse(e.data) as MetricPoint;
      setPoints((prev) => [...prev.slice(-(REALTIME_POINTS - 1)), p]);
      setState("live");
    };
    es.addEventListener("snapshot", onSnapshot as EventListener);
    es.addEventListener("point", onPoint as EventListener);
    es.onerror = () => setState("lost");
    return () => es.close();
  }, [enabled, paused]);

  return { points, state: paused && enabled ? "paused" : state };
}
