import type { ProblemDetailsResponse } from "./types.js";

const PROBLEM_BASE_URI = "https://concordium.did.is/problems";

export type RateLimitBucketName = "invoke" | "evaluate" | "workbench" | "webhook";

export interface RateLimitBucketConfig {
  /** Maximum requests allowed within `windowMs`. Set `<= 0` to disable this bucket. */
  maxRequests: number;
  /** Sliding/fixed window duration in milliseconds. */
  windowMs: number;
}

export interface GatewayRateLimitOptions {
  /** Enable or disable HTTP rate limiting globally (default `true` when `rateLimit` options are supplied). */
  enabled?: boolean;
  /**
   * Trust `CF-Connecting-IP` and `X-Forwarded-For` headers when extracting client IP.
   * Defaults to `true` when running behind `cloudflared` on `127.0.0.1`, or configurable explicitly.
   */
  trustProxyHeaders?: boolean;
  /** Maximum distinct `(bucket, clientKey)` entries retained in memory before LRU eviction (default `4096`). */
  maxTrackedKeys?: number;
  /** Optional deterministic clock override for testing. */
  nowMs?: () => number;
  /** Per-route bucket thresholds. */
  buckets?: Partial<Record<RateLimitBucketName, Partial<RateLimitBucketConfig>>>;
}

export interface RateLimitCheckOutcome {
  allowed: boolean;
  bucket: RateLimitBucketName | null;
  clientKey: string;
  limit: number;
  remaining: number;
  resetAtEpochSeconds: number;
  retryAfterSeconds: number;
  headers: Record<string, string>;
  problemBody?: ProblemDetailsResponse;
}

export const DEFAULT_GATEWAY_RATE_LIMIT_BUCKETS: Readonly<
  Record<RateLimitBucketName, RateLimitBucketConfig>
> = {
  invoke: {
    maxRequests: 20,
    windowMs: 60_000,
  },
  evaluate: {
    maxRequests: 60,
    windowMs: 60_000,
  },
  workbench: {
    maxRequests: 120,
    windowMs: 60_000,
  },
  webhook: {
    maxRequests: 60,
    windowMs: 60_000,
  },
} as const;

function getFirstHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  lowerName: string,
): string | undefined {
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lowerName) {
      if (typeof v === "string" && v.trim().length > 0) {
        return v.trim();
      }
      if (Array.isArray(v) && typeof v[0] === "string" && v[0].trim().length > 0) {
        return v[0].trim();
      }
      return undefined;
    }
  }
  return undefined;
}

function normalizeClientIpCandidate(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Strip IPv4-mapped IPv6 prefix `::ffff:` for consistent per-client bucketing
  const stripped = trimmed.toLowerCase().startsWith("::ffff:")
    ? trimmed.slice(7)
    : trimmed;
  // Bound length to prevent oversized spoofed keys
  return stripped.slice(0, 128);
}

/**
 * Resolves the canonical client identifier for rate limiting.
 * When `trustProxyHeaders` is enabled (e.g. behind Cloudflare Tunnel `127.0.0.1`),
 * prefers `CF-Connecting-IP`, then the first hop of `X-Forwarded-For`, falling back to `remoteAddress`.
 */
export function resolveRateLimitClientKey(params: {
  headers: Record<string, string | string[] | undefined>;
  remoteAddress?: string | null;
  trustProxyHeaders?: boolean;
}): string {
  if (params.trustProxyHeaders) {
    const cfIp = normalizeClientIpCandidate(
      getFirstHeaderValue(params.headers, "cf-connecting-ip"),
    );
    if (cfIp) {
      return cfIp;
    }
    const xff = getFirstHeaderValue(params.headers, "x-forwarded-for");
    if (xff) {
      const firstHop = normalizeClientIpCandidate(xff.split(",")[0]);
      if (firstHop) {
        return firstHop;
      }
    }
  }
  return normalizeClientIpCandidate(params.remoteAddress) ?? "local";
}

/**
 * Classifies an incoming HTTP `(method, pathname)` into a rate-limit bucket,
 * or returns `null` for read-only static/discovery endpoints (`/healthz`, `/.well-known/agent-card.json`, fonts, HTML).
 */
export function classifyGatewayRateLimitBucket(
  method: string,
  pathname: string,
): RateLimitBucketName | null {
  const upper = method.toUpperCase();
  if (upper === "POST" && pathname === "/v1/agent/invoke") {
    return "invoke";
  }
  if (
    upper === "POST" &&
    (pathname === "/v1/trust/evaluate" ||
      pathname === "/v1/audit/proof-pack" ||
      pathname === "/v1/audit/verify-offline")
  ) {
    return "evaluate";
  }
  if (
    pathname === "/v1/workbench/session" ||
    pathname.startsWith("/v1/workbench/")
  ) {
    return "workbench";
  }
  if (
    upper === "POST" &&
    (pathname === "/v1/killswitch/webhook" || pathname === "/v1/killswitch/watch")
  ) {
    return "webhook";
  }
  return null;
}

interface CounterWindowState {
  count: number;
  windowStartMs: number;
}

/**
 * Bounded in-memory per-IP / per-bucket HTTP rate limiter for public gateway deployment.
 */
export class GatewayRateLimiter {
  private readonly enabled: boolean;
  private readonly trustProxyHeaders: boolean;
  private readonly maxTrackedKeys: number;
  private readonly nowMs: () => number;
  private readonly buckets: Record<RateLimitBucketName, RateLimitBucketConfig>;
  private readonly counters = new Map<string, CounterWindowState>();

  constructor(options: GatewayRateLimitOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.trustProxyHeaders = options.trustProxyHeaders ?? false;
    this.maxTrackedKeys = Math.max(64, options.maxTrackedKeys ?? 4096);
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.buckets = {
      invoke: {
        maxRequests:
          options.buckets?.invoke?.maxRequests ??
          DEFAULT_GATEWAY_RATE_LIMIT_BUCKETS.invoke.maxRequests,
        windowMs: Math.max(
          1_000,
          options.buckets?.invoke?.windowMs ??
            DEFAULT_GATEWAY_RATE_LIMIT_BUCKETS.invoke.windowMs,
        ),
      },
      evaluate: {
        maxRequests:
          options.buckets?.evaluate?.maxRequests ??
          DEFAULT_GATEWAY_RATE_LIMIT_BUCKETS.evaluate.maxRequests,
        windowMs: Math.max(
          1_000,
          options.buckets?.evaluate?.windowMs ??
            DEFAULT_GATEWAY_RATE_LIMIT_BUCKETS.evaluate.windowMs,
        ),
      },
      workbench: {
        maxRequests:
          options.buckets?.workbench?.maxRequests ??
          DEFAULT_GATEWAY_RATE_LIMIT_BUCKETS.workbench.maxRequests,
        windowMs: Math.max(
          1_000,
          options.buckets?.workbench?.windowMs ??
            DEFAULT_GATEWAY_RATE_LIMIT_BUCKETS.workbench.windowMs,
        ),
      },
      webhook: {
        maxRequests:
          options.buckets?.webhook?.maxRequests ??
          DEFAULT_GATEWAY_RATE_LIMIT_BUCKETS.webhook.maxRequests,
        windowMs: Math.max(
          1_000,
          options.buckets?.webhook?.windowMs ??
            DEFAULT_GATEWAY_RATE_LIMIT_BUCKETS.webhook.windowMs,
        ),
      },
    };
  }

  private pruneExpired(now: number): void {
    if (this.counters.size <= this.maxTrackedKeys) {
      return;
    }
    for (const [k, state] of this.counters) {
      const bucketPrefix = k.split("|", 1)[0] as RateLimitBucketName;
      const win = this.buckets[bucketPrefix]?.windowMs ?? 60_000;
      if (now - state.windowStartMs >= win) {
        this.counters.delete(k);
      }
    }
    while (this.counters.size > this.maxTrackedKeys) {
      const oldestKey = this.counters.keys().next().value;
      if (oldestKey === undefined) break;
      this.counters.delete(oldestKey);
    }
  }

  check(params: {
    method: string;
    pathname: string;
    headers: Record<string, string | string[] | undefined>;
    remoteAddress?: string | null;
  }): RateLimitCheckOutcome {
    const clientKey = resolveRateLimitClientKey({
      headers: params.headers,
      remoteAddress: params.remoteAddress,
      trustProxyHeaders: this.trustProxyHeaders,
    });

    if (!this.enabled) {
      return {
        allowed: true,
        bucket: null,
        clientKey,
        limit: 0,
        remaining: 0,
        resetAtEpochSeconds: 0,
        retryAfterSeconds: 0,
        headers: {},
      };
    }

    const bucket = classifyGatewayRateLimitBucket(params.method, params.pathname);
    if (!bucket) {
      return {
        allowed: true,
        bucket: null,
        clientKey,
        limit: 0,
        remaining: 0,
        resetAtEpochSeconds: 0,
        retryAfterSeconds: 0,
        headers: {},
      };
    }

    const cfg = this.buckets[bucket];
    if (cfg.maxRequests <= 0) {
      return {
        allowed: true,
        bucket,
        clientKey,
        limit: 0,
        remaining: 0,
        resetAtEpochSeconds: 0,
        retryAfterSeconds: 0,
        headers: {},
      };
    }

    const now = this.nowMs();
    const compositeKey = `${bucket}|${clientKey}`;
    let entry = this.counters.get(compositeKey);
    if (!entry || now - entry.windowStartMs >= cfg.windowMs) {
      entry = { count: 0, windowStartMs: now };
    } else {
      // Refresh LRU insertion order
      this.counters.delete(compositeKey);
    }

    const windowEndMs = entry.windowStartMs + cfg.windowMs;
    const resetAtEpochSeconds = Math.ceil(windowEndMs / 1000);
    const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - now) / 1000));

    if (entry.count >= cfg.maxRequests) {
      this.counters.set(compositeKey, entry);
      this.pruneExpired(now);
      const headers: Record<string, string> = {
        "retry-after": String(retryAfterSeconds),
        "x-ratelimit-bucket": bucket,
        "x-ratelimit-limit": String(cfg.maxRequests),
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(resetAtEpochSeconds),
      };
      const problemBody: ProblemDetailsResponse = {
        type: `${PROBLEM_BASE_URI}/rate-limit-exceeded`,
        title: "Too Many Requests",
        status: 429,
        code: "RATE_LIMIT_EXCEEDED",
        detail: `Rate limit exceeded for '${bucket}' (${cfg.maxRequests} requests per ${Math.round(cfg.windowMs / 1000)}s). Retry after ${retryAfterSeconds}s.`,
        handlerExecutions: 0,
        x402Challenged: false,
      };
      return {
        allowed: false,
        bucket,
        clientKey,
        limit: cfg.maxRequests,
        remaining: 0,
        resetAtEpochSeconds,
        retryAfterSeconds,
        headers,
        problemBody,
      };
    }

    entry.count += 1;
    this.counters.set(compositeKey, entry);
    this.pruneExpired(now);

    const remaining = Math.max(0, cfg.maxRequests - entry.count);
    const headers: Record<string, string> = {
      "x-ratelimit-bucket": bucket,
      "x-ratelimit-limit": String(cfg.maxRequests),
      "x-ratelimit-remaining": String(remaining),
      "x-ratelimit-reset": String(resetAtEpochSeconds),
    };

    return {
      allowed: true,
      bucket,
      clientKey,
      limit: cfg.maxRequests,
      remaining,
      resetAtEpochSeconds,
      retryAfterSeconds: 0,
      headers,
    };
  }
}
