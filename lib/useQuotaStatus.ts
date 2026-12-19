"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { authenticatedFetch } from "@/lib/authFetch";
import type { NexoModelId } from "@/lib/models";

export interface CreditsUsageSnapshot {
  used: number;
  reserved: number;
  remaining: number;
  limit: number;
  coder: number;
  coderReserved: number;
  coderRemaining: number;
  coderLimit: number;
  max: number;
  maxReserved: number;
  maxLimit: number;
  resetAt: string | null;
  coderResetAt?: string;
  maxResetAt?: string;
}

export type ActiveQuotaPool = "free" | "coder" | "max";

export interface PoolQuotaState {
  pool: ActiveQuotaPool;
  label: "Free" | "Coder" | "Max";
  used: number;
  limit: number;
  remaining: number;
  percent: number;
  exhausted: boolean;
  resetAt: string | null;
}

export interface QuotaLockOverride {
  pool: ActiveQuotaPool;
  resetAt: string;
}

export function formatLocalResetTime(iso: string | null | undefined): string {
  if (!iso) return "tomorrow";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "tomorrow";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function formatResetCountdown(iso: string | null | undefined, nowMs = Date.now()): string | null {
  if (!iso) return null;
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return null;
  const diffMs = target - nowMs;
  if (diffMs <= 0) return "resetting…";
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h`;
  return `${Math.max(1, minutes)}m`;
}

export function resolveActivePool(selectedModel: NexoModelId, isCoderMode: boolean): ActiveQuotaPool {
  if (isCoderMode) return "coder";
  if (selectedModel === "brainex-10.8") return "max";
  return "free";
}

function buildPoolState(
  pool: ActiveQuotaPool,
  usage: CreditsUsageSnapshot,
  override?: QuotaLockOverride | null
): PoolQuotaState {
  const raw =
    pool === "coder"
      ? {
          label: "Coder" as const,
          used: usage.coder + usage.coderReserved,
          limit: usage.coderLimit,
          remaining: usage.coderRemaining,
        }
      : pool === "max"
        ? {
            label: "Max" as const,
            used: usage.max + usage.maxReserved,
            limit: usage.maxLimit,
            remaining: Math.max(0, usage.maxLimit - usage.max - usage.maxReserved),
          }
        : {
            label: "Free" as const,
            used: usage.used + usage.reserved,
            limit: usage.limit,
            remaining: usage.remaining,
          };

  const activeOverride =
    override && override.pool === pool && new Date(override.resetAt).getTime() > Date.now()
      ? override
      : null;

  const limit = raw.limit;
  const used = activeOverride ? Math.max(raw.used, limit) : raw.used;
  const remaining = activeOverride ? 0 : Math.max(0, raw.remaining);
  const percent = limit > 0 ? Math.min(100, Math.floor((used / limit) * 100)) : 0;
  const exhausted = Boolean(activeOverride) || (limit > 0 && (used >= limit || remaining <= 0));

  return {
    pool,
    label: raw.label,
    used,
    limit,
    remaining,
    percent: exhausted ? 100 : percent,
    exhausted,
    resetAt: activeOverride?.resetAt ?? (pool === "coder" ? usage.coderResetAt ?? usage.resetAt : pool === "max" ? usage.maxResetAt ?? usage.resetAt : usage.resetAt),
  };
}

export function useQuotaStatus({
  sessionId,
  userId,
  selectedModel,
  isCoderMode,
  isStreaming,
  lockOverride,
}: {
  sessionId: string;
  userId?: string;
  selectedModel: NexoModelId;
  isCoderMode: boolean;
  isStreaming?: boolean;
  lockOverride?: QuotaLockOverride | null;
}) {
  const [usage, setUsage] = useState<CreditsUsageSnapshot | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const inFlightRef = useRef(false);

  const refresh = useCallback(async () => {
    if (!sessionId || inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const headers = new Headers({ "x-session-id": sessionId });
      if (userId) headers.set("x-user-id", userId);
      const response = await authenticatedFetch("/api/usage", { headers, cache: "no-store" });
      if (!response.ok) return;
      const payload = (await response.json()) as { usage?: CreditsUsageSnapshot };
      if (payload.usage) {
        setUsage(payload.usage);
        setNowMs(Date.now());
      }
    } catch {
      // Usage checks are best-effort; server-side 429 remains authoritative.
    } finally {
      inFlightRef.current = false;
    }
  }, [sessionId, userId]);

  useEffect(() => {
    void refresh();
  }, [refresh, selectedModel, isCoderMode, isStreaming]);

  useEffect(() => {
    const resetAt = lockOverride?.resetAt ?? (activePoolKey === "coder" ? usage?.coderResetAt : activePoolKey === "max" ? usage?.maxResetAt : usage?.resetAt);
    if (!resetAt) return;
    const interval = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      const target = new Date(resetAt).getTime();
      if (!Number.isNaN(target) && current >= target) {
        void refresh();
      }
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [lockOverride?.resetAt, usage?.resetAt, usage?.coderResetAt, usage?.maxResetAt, activePoolKey, refresh]);

  const activePoolKey = resolveActivePool(selectedModel, isCoderMode);

  const pools = useMemo(() => {
    if (!usage) return null;
    return {
      free: buildPoolState("free", usage, lockOverride),
      coder: buildPoolState("coder", usage, lockOverride),
      max: buildPoolState("max", usage, lockOverride),
    };
  }, [usage, lockOverride]);

  const activePool = useMemo<PoolQuotaState | null>(() => {
    if (pools) return pools[activePoolKey];
    if (lockOverride && lockOverride.pool === activePoolKey && new Date(lockOverride.resetAt).getTime() > nowMs) {
      return {
        pool: activePoolKey,
        label: activePoolKey === "coder" ? "Coder" : activePoolKey === "max" ? "Max" : "Free",
        used: 1,
        limit: 1,
        remaining: 0,
        percent: 100,
        exhausted: true,
        resetAt: lockOverride.resetAt,
      };
    }
    return null;
  }, [pools, activePoolKey, lockOverride, nowMs]);

  return { usage, pools, activePool, nowMs, refresh };
}
