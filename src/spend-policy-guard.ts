import {
  CCD_ASSET_IDENTIFIER,
  CCD_DECIMALS,
  USDR_TOKEN_ID,
} from "./constants.js";

export const EURR_TOKEN_ID = "EURR" as const;
export const USDR_DECIMALS = 6 as const;
export const EURR_DECIMALS = 6 as const;

export interface DefaultAssetProfile {
  readonly asset: string;
  readonly symbol: string;
  readonly decimals: number;
}

export const DEFAULT_ASSET_PROFILES: Readonly<{
  CCD: DefaultAssetProfile;
  USDR: DefaultAssetProfile;
  EURR: DefaultAssetProfile;
}> = {
  CCD: {
    asset: CCD_ASSET_IDENTIFIER,
    symbol: "CCD",
    decimals: CCD_DECIMALS,
  },
  USDR: {
    asset: USDR_TOKEN_ID,
    symbol: "USDR",
    decimals: USDR_DECIMALS,
  },
  EURR: {
    asset: EURR_TOKEN_ID,
    symbol: "EURR",
    decimals: EURR_DECIMALS,
  },
} as const;

export interface AssetSpendLimitConfig {
  asset: string;
  decimals?: number;
  maxPerTxAtomic: bigint;
  maxDailyAtomic: bigint;
  rollingWindowMs?: number;
}

export interface SpendPolicyGuardConfig {
  allowedNetworks: readonly string[];
  assetLimits: readonly AssetSpendLimitConfig[];
  allowedPayToAccounts?: readonly string[];
  allowedFeePayers?: readonly string[];
  nowMs?: () => number;
}

export type SpendViolationCode =
  | "NETWORK_NOT_ALLOWED"
  | "ASSET_NOT_ALLOWED"
  | "PAY_TO_NOT_ALLOWLISTED"
  | "FEE_PAYER_NOT_ALLOWLISTED"
  | "INVALID_ATOMIC_AMOUNT"
  | "PER_TX_LIMIT_EXCEEDED"
  | "DAILY_CUMULATIVE_LIMIT_EXCEEDED";

export interface SpendCheckInput {
  network: string;
  asset: string;
  amountAtomic: string | bigint;
  payTo: string;
  feePayer?: string | null;
  referenceId?: string;
}

export interface SpendDecision {
  allowed: boolean;
  violationCode: SpendViolationCode | null;
  detail: string;
  network: string;
  asset: string;
  decimals: number;
  requestedAtomic: string;
  maxPerTxAtomic: string | null;
  maxDailyAtomic: string | null;
  spentBeforeAtomic: string;
  projectedDailyAtomic: string;
  remainingDailyAtomic: string | null;
  payTo: string;
  windowKey: string;
  evaluatedAt: string;
}

export interface SpendReservationHandle {
  reservationId: string | null;
  decision: SpendDecision;
  commit: (txHash?: string | null) => void;
  release: () => void;
}

export interface SpendPolicyAssetSnapshot {
  asset: string;
  decimals: number;
  maxPerTxAtomic: string;
  maxDailyAtomic: string;
  spentTodayAtomic: string;
  reservedAtomic: string;
  remainingDailyAtomic: string;
  windowKey: string;
}

export interface SpendPolicySnapshot {
  evaluatedAt: string;
  allowedNetworks: string[];
  allowedPayToAccounts: string[];
  assets: SpendPolicyAssetSnapshot[];
  ledgerEntriesCount: number;
}

interface NormalizedAssetLimit {
  asset: string;
  decimals: number;
  maxPerTxAtomic: bigint;
  maxDailyAtomic: bigint;
  rollingWindowMs?: number;
}

interface SpendLedgerEntry {
  id: string;
  network: string;
  asset: string;
  amountAtomic: bigint;
  payTo: string;
  feePayer: string | null;
  referenceId?: string;
  txHash: string | null;
  timestampMs: number;
}

interface ActiveSpendReservation {
  reservationId: string;
  network: string;
  asset: string;
  amountAtomic: bigint;
  payTo: string;
  feePayer: string | null;
  referenceId?: string;
  timestampMs: number;
  status: "RESERVED" | "COMMITTED" | "RELEASED";
}

function assertValidDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new RangeError(
      `Asset decimals must be an integer between 0 and 36 (received ${String(decimals)}).`,
    );
  }
}

function expandScientificDecimalString(raw: string): string {
  const expMatch = /^(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(raw);
  if (!expMatch) {
    return raw;
  }
  const intDigits = expMatch[1] ?? "0";
  const fracDigits = expMatch[2] ?? "";
  const exponent = Number(expMatch[3]);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) {
    throw new Error(`Exponent out of supported decimal range in '${raw}'.`);
  }

  const combined = intDigits + fracDigits;
  const newDecimalPos = intDigits.length + exponent;
  if (newDecimalPos <= 0) {
    return `0.${"0".repeat(-newDecimalPos)}${combined}`;
  }
  if (newDecimalPos >= combined.length) {
    return `${combined}${"0".repeat(newDecimalPos - combined.length)}`;
  }
  return `${combined.slice(0, newDecimalPos)}.${combined.slice(newDecimalPos)}`;
}

/**
 * Deterministically converts a human decimal string or finite non-negative number
 * into exact atomic `bigint` units without IEEE-754 multiplication rounding drift.
 */
export function parseHumanAmountToAtomic(amount: string | number, decimals: number): bigint {
  assertValidDecimals(decimals);

  let raw: string;
  if (typeof amount === "number") {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error(`Invalid human amount number '${String(amount)}': must be finite and >= 0.`);
    }
    raw = Object.is(amount, -0) ? "0" : amount.toString();
  } else if (typeof amount === "string") {
    raw = amount.trim();
  } else {
    throw new Error("Amount must be a decimal string or finite number.");
  }

  if (raw.length === 0) {
    throw new Error("Amount string must not be empty.");
  }

  const expanded = /[eE]/.test(raw) ? expandScientificDecimalString(raw) : raw;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(expanded);
  if (!match) {
    throw new Error(
      `Invalid non-negative decimal amount '${String(amount)}'. Expected digits with optional fractional part.`,
    );
  }

  const wholePart = match[1] ?? "0";
  const fracPart = match[2] ?? "";

  if (fracPart.length > decimals) {
    const excessDigits = fracPart.slice(decimals);
    if (!/^0+$/.test(excessDigits)) {
      throw new Error(
        `Amount '${String(amount)}' exceeds the maximum ${decimals} decimal places.`,
      );
    }
  }

  const normalizedFrac = fracPart.slice(0, decimals).padEnd(decimals, "0");
  const atomicDigits = `${wholePart}${normalizedFrac}`.replace(/^0+(?=\d)/, "");
  return BigInt(atomicDigits);
}

/**
 * Formats an exact atomic `bigint` into a human-readable decimal string.
 */
export function formatAtomicAmount(atomic: bigint, decimals: number): string {
  if (typeof atomic !== "bigint") {
    throw new TypeError("Atomic amount must be a bigint.");
  }
  assertValidDecimals(decimals);

  const negative = atomic < 0n;
  const abs = negative ? -atomic : atomic;
  const sign = negative ? "-" : "";

  if (decimals === 0) {
    return `${sign}${abs.toString()}`;
  }

  const padded = abs.toString().padStart(decimals + 1, "0");
  const splitIdx = padded.length - decimals;
  const whole = padded.slice(0, splitIdx);
  const frac = padded.slice(splitIdx).replace(/0+$/, "");
  return frac.length > 0 ? `${sign}${whole}.${frac}` : `${sign}${whole}`;
}

function normalizeDefaultProfileKey(rawAsset: string): string {
  const trimmed = rawAsset.trim();
  const upper = trimmed.toUpperCase();
  if (upper === "CCD" || upper === "USDR" || upper === "EURR") {
    return upper;
  }
  return trimmed;
}

function resolveDefaultDecimals(normalizedAsset: string): number {
  if (normalizedAsset === "CCD") {
    return DEFAULT_ASSET_PROFILES.CCD.decimals;
  }
  if (normalizedAsset === "USDR") {
    return DEFAULT_ASSET_PROFILES.USDR.decimals;
  }
  if (normalizedAsset === "EURR") {
    return DEFAULT_ASSET_PROFILES.EURR.decimals;
  }
  return 6;
}

function utcDayString(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

function computeWindowKey(nowMs: number, rollingWindowMs?: number): string {
  if (rollingWindowMs !== undefined) {
    return `rolling:${Math.floor(rollingWindowMs)}ms`;
  }
  return `utc:${utcDayString(nowMs)}`;
}

function isTimestampInWindow(
  entryTimestampMs: number,
  nowMs: number,
  rollingWindowMs?: number,
): boolean {
  if (rollingWindowMs !== undefined) {
    const windowSpan = Math.floor(rollingWindowMs);
    return entryTimestampMs > nowMs - windowSpan && entryTimestampMs <= nowMs;
  }
  return utcDayString(entryTimestampMs) === utcDayString(nowMs);
}

function parseAtomicInput(amountAtomic: string | bigint): {
  valid: boolean;
  value: bigint | null;
  display: string;
} {
  if (typeof amountAtomic === "bigint") {
    return {
      valid: amountAtomic > 0n,
      value: amountAtomic,
      display: amountAtomic.toString(),
    };
  }
  if (typeof amountAtomic === "string") {
    const trimmed = amountAtomic.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = BigInt(trimmed);
      return {
        valid: parsed > 0n,
        value: parsed,
        display: parsed.toString(),
      };
    }
    if (/^-\d+$/.test(trimmed)) {
      const parsed = BigInt(trimmed);
      return {
        valid: false,
        value: parsed,
        display: parsed.toString(),
      };
    }
    return {
      valid: false,
      value: null,
      display: trimmed,
    };
  }
  return {
    valid: false,
    value: null,
    display: String(amountAtomic),
  };
}

/**
 * Deterministic Multi-Asset Spend Policy Guard for Concordium native `CCD`,
 * `USDR`, `EURR`, and custom Protocol-Level Tokens (PLTs).
 *
 * Enforces network allowlists, asset allowlists, optional recipient (`payTo`) and sponsor
 * (`feePayer`) allowlists, per-transaction atomic caps, and race-free daily/rolling cumulative
 * atomic budgets via pre-signature reservations.
 */
export class ConcordiumSpendPolicyGuard {
  private readonly nowMs: () => number;
  private allowedNetworks = new Set<string>();
  private allowedPayToAccounts = new Set<string>();
  private allowedFeePayers = new Set<string>();
  private assetLimits = new Map<string, NormalizedAssetLimit>();
  private readonly ledger: SpendLedgerEntry[] = [];
  private readonly reservations = new Map<string, ActiveSpendReservation>();
  private sequenceCounter = 0;

  constructor(config: SpendPolicyGuardConfig) {
    this.nowMs = config.nowMs ?? (() => Date.now());
    this.applyConfig({
      allowedNetworks: config.allowedNetworks,
      assetLimits: config.assetLimits,
      allowedPayToAccounts: config.allowedPayToAccounts ?? [],
      allowedFeePayers: config.allowedFeePayers ?? [],
    });
  }

  private applyConfig(patch: Partial<Omit<SpendPolicyGuardConfig, "nowMs">>): void {
    if (patch.allowedNetworks !== undefined) {
      this.allowedNetworks = new Set(
        patch.allowedNetworks.map((n) => n.trim()).filter((n) => n.length > 0),
      );
    }

    if (patch.allowedPayToAccounts !== undefined) {
      this.allowedPayToAccounts = new Set(
        patch.allowedPayToAccounts.map((a) => a.trim()).filter((a) => a.length > 0),
      );
    }

    if (patch.allowedFeePayers !== undefined) {
      this.allowedFeePayers = new Set(
        patch.allowedFeePayers.map((f) => f.trim()).filter((f) => f.length > 0),
      );
    }

    if (patch.assetLimits !== undefined) {
      const nextMap = new Map<string, NormalizedAssetLimit>();
      for (const item of patch.assetLimits) {
        const normalizedAsset = normalizeDefaultProfileKey(item.asset);
        if (!normalizedAsset) {
          throw new Error("AssetSpendLimitConfig.asset must be a non-empty string.");
        }
        const decimals = item.decimals ?? resolveDefaultDecimals(normalizedAsset);
        assertValidDecimals(decimals);
        if (typeof item.maxPerTxAtomic !== "bigint" || item.maxPerTxAtomic < 0n) {
          throw new Error(
            `maxPerTxAtomic for '${normalizedAsset}' must be a non-negative bigint.`,
          );
        }
        if (typeof item.maxDailyAtomic !== "bigint" || item.maxDailyAtomic < 0n) {
          throw new Error(
            `maxDailyAtomic for '${normalizedAsset}' must be a non-negative bigint.`,
          );
        }
        if (
          item.rollingWindowMs !== undefined &&
          (!Number.isFinite(item.rollingWindowMs) || item.rollingWindowMs <= 0)
        ) {
          throw new Error(
            `rollingWindowMs for '${normalizedAsset}' must be a positive finite number when set.`,
          );
        }
        nextMap.set(normalizedAsset, {
          asset: normalizedAsset,
          decimals,
          maxPerTxAtomic: item.maxPerTxAtomic,
          maxDailyAtomic: item.maxDailyAtomic,
          ...(item.rollingWindowMs !== undefined
            ? { rollingWindowMs: Math.floor(item.rollingWindowMs) }
            : {}),
        });
      }
      this.assetLimits = nextMap;
    }
  }

  private resolveAssetLimit(rawAsset: string): {
    canonicalAsset: string;
    limit: NormalizedAssetLimit | undefined;
  } {
    const normalized = normalizeDefaultProfileKey(rawAsset);
    const direct = this.assetLimits.get(normalized);
    if (direct) {
      return { canonicalAsset: direct.asset, limit: direct };
    }
    return { canonicalAsset: normalized, limit: undefined };
  }

  private computeWindowTotals(
    asset: string,
    now: number,
    rollingWindowMs?: number,
  ): { settledAtomic: bigint; reservedAtomic: bigint } {
    let settledAtomic = 0n;
    for (const entry of this.ledger) {
      if (
        entry.asset === asset &&
        isTimestampInWindow(entry.timestampMs, now, rollingWindowMs)
      ) {
        settledAtomic += entry.amountAtomic;
      }
    }

    let reservedAtomic = 0n;
    for (const rsv of this.reservations.values()) {
      if (
        rsv.status === "RESERVED" &&
        rsv.asset === asset &&
        isTimestampInWindow(rsv.timestampMs, now, rollingWindowMs)
      ) {
        reservedAtomic += rsv.amountAtomic;
      }
    }

    return { settledAtomic, reservedAtomic };
  }

  private evaluateAt(now: number, input: SpendCheckInput): SpendDecision {
    const evaluatedAt = new Date(now).toISOString();
    const network = input.network.trim();
    const payTo = input.payTo.trim();
    const feePayer =
      typeof input.feePayer === "string" && input.feePayer.trim().length > 0
        ? input.feePayer.trim()
        : null;

    const { canonicalAsset, limit } = this.resolveAssetLimit(input.asset);
    const decimals = limit?.decimals ?? resolveDefaultDecimals(canonicalAsset);
    const windowKey = computeWindowKey(now, limit?.rollingWindowMs);
    const parsedAmount = parseAtomicInput(input.amountAtomic);

    const { settledAtomic, reservedAtomic } = this.computeWindowTotals(
      canonicalAsset,
      now,
      limit?.rollingWindowMs,
    );
    const spentBefore = settledAtomic + reservedAtomic;
    const positiveDelta =
      parsedAmount.value !== null && parsedAmount.value > 0n ? parsedAmount.value : 0n;
    const projected = spentBefore + positiveDelta;

    const maxPerTxStr = limit ? limit.maxPerTxAtomic.toString() : null;
    const maxDailyStr = limit ? limit.maxDailyAtomic.toString() : null;
    const remainingIfDenied = limit
      ? (limit.maxDailyAtomic > spentBefore ? limit.maxDailyAtomic - spentBefore : 0n).toString()
      : null;

    const buildDeny = (
      violationCode: SpendViolationCode,
      detail: string,
    ): SpendDecision => ({
      allowed: false,
      violationCode,
      detail,
      network,
      asset: canonicalAsset,
      decimals,
      requestedAtomic: parsedAmount.display,
      maxPerTxAtomic: maxPerTxStr,
      maxDailyAtomic: maxDailyStr,
      spentBeforeAtomic: spentBefore.toString(),
      projectedDailyAtomic: projected.toString(),
      remainingDailyAtomic: remainingIfDenied,
      payTo,
      windowKey,
      evaluatedAt,
    });

    if (!network || !this.allowedNetworks.has(network)) {
      return buildDeny(
        "NETWORK_NOT_ALLOWED",
        `Concordium network '${network}' is not in the configured allowedNetworks policy.`,
      );
    }

    if (!canonicalAsset || !limit) {
      return buildDeny(
        "ASSET_NOT_ALLOWED",
        `Asset '${canonicalAsset || input.asset}' is not enabled in the spend policy guard.`,
      );
    }

    if (
      !payTo ||
      (this.allowedPayToAccounts.size > 0 && !this.allowedPayToAccounts.has(payTo))
    ) {
      return buildDeny(
        "PAY_TO_NOT_ALLOWLISTED",
        !payTo
          ? "Recipient payTo account address must be non-empty."
          : `Recipient payTo account '${payTo}' is not in allowedPayToAccounts.`,
      );
    }

    if (
      this.allowedFeePayers.size > 0 &&
      (!feePayer || !this.allowedFeePayers.has(feePayer))
    ) {
      return buildDeny(
        "FEE_PAYER_NOT_ALLOWLISTED",
        !feePayer
          ? "Sponsor feePayer is required by allowedFeePayers policy but was omitted."
          : `Sponsor feePayer '${feePayer}' is not in allowedFeePayers.`,
      );
    }

    if (!parsedAmount.valid || parsedAmount.value === null) {
      return buildDeny(
        "INVALID_ATOMIC_AMOUNT",
        `Requested atomic amount '${parsedAmount.display}' must be a positive integer (> 0).`,
      );
    }

    if (parsedAmount.value > limit.maxPerTxAtomic) {
      return buildDeny(
        "PER_TX_LIMIT_EXCEEDED",
        `Requested ${canonicalAsset} spend (${parsedAmount.display} atomic) exceeds maxPerTxAtomic (${limit.maxPerTxAtomic.toString()} atomic).`,
      );
    }

    if (projected > limit.maxDailyAtomic) {
      return buildDeny(
        "DAILY_CUMULATIVE_LIMIT_EXCEEDED",
        `Projected ${canonicalAsset} cumulative spend (${projected.toString()} atomic) exceeds maxDailyAtomic (${limit.maxDailyAtomic.toString()} atomic) in window ${windowKey}.`,
      );
    }

    const remainingAfterAllow = (limit.maxDailyAtomic - projected).toString();
    return {
      allowed: true,
      violationCode: null,
      detail: `Allowed ${parsedAmount.display} atomic ${canonicalAsset} (${formatAtomicAmount(parsedAmount.value, decimals)} ${canonicalAsset}) on ${network}.`,
      network,
      asset: canonicalAsset,
      decimals,
      requestedAtomic: parsedAmount.display,
      maxPerTxAtomic: maxPerTxStr,
      maxDailyAtomic: maxDailyStr,
      spentBeforeAtomic: spentBefore.toString(),
      projectedDailyAtomic: projected.toString(),
      remainingDailyAtomic: remainingAfterAllow,
      payTo,
      windowKey,
      evaluatedAt,
    };
  }

  /**
   * Pure pre-signature spend policy evaluation; does not mutate reservations or ledger.
   */
  public evaluate(input: SpendCheckInput): SpendDecision {
    return this.evaluateAt(this.nowMs(), input);
  }

  /**
   * Atomically evaluates and reserves spend capacity BEFORE signing a Concordium transaction
   * so concurrent requests cannot race past `maxDailyAtomic`.
   */
  public authorizeAndReserve(input: SpendCheckInput): SpendReservationHandle {
    const now = this.nowMs();
    const decision = this.evaluateAt(now, input);
    if (!decision.allowed) {
      return {
        reservationId: null,
        decision,
        commit: () => {
          throw new Error(
            `Cannot commit denied spend reservation (${decision.violationCode ?? "DENIED"}).`,
          );
        },
        release: () => {},
      };
    }

    this.sequenceCounter += 1;
    const reservationId = `rsv_${now}_${this.sequenceCounter}`;
    const feePayer =
      typeof input.feePayer === "string" && input.feePayer.trim().length > 0
        ? input.feePayer.trim()
        : null;

    const record: ActiveSpendReservation = {
      reservationId,
      network: decision.network,
      asset: decision.asset,
      amountAtomic: BigInt(decision.requestedAtomic),
      payTo: decision.payTo,
      feePayer,
      ...(input.referenceId !== undefined ? { referenceId: input.referenceId } : {}),
      timestampMs: now,
      status: "RESERVED",
    };
    this.reservations.set(reservationId, record);

    return {
      reservationId,
      decision,
      commit: (txHash?: string | null) => {
        if (record.status === "COMMITTED") {
          return;
        }
        if (record.status === "RELEASED") {
          throw new Error(
            `Spend reservation '${reservationId}' was already released and cannot be committed.`,
          );
        }
        record.status = "COMMITTED";
        this.reservations.delete(reservationId);
        this.ledger.push({
          id: reservationId,
          network: record.network,
          asset: record.asset,
          amountAtomic: record.amountAtomic,
          payTo: record.payTo,
          feePayer: record.feePayer,
          ...(record.referenceId !== undefined ? { referenceId: record.referenceId } : {}),
          txHash: txHash ?? null,
          timestampMs: record.timestampMs,
        });
      },
      release: () => {
        if (record.status !== "RESERVED") {
          return;
        }
        record.status = "RELEASED";
        this.reservations.delete(reservationId);
      },
    };
  }

  /**
   * Evaluates and immediately records a settled spend in one synchronous step.
   */
  public recordDirectSpend(
    input: SpendCheckInput & { txHash?: string | null },
  ): SpendDecision {
    const now = this.nowMs();
    const decision = this.evaluateAt(now, input);
    if (!decision.allowed) {
      return decision;
    }

    this.sequenceCounter += 1;
    const entryId = `spd_${now}_${this.sequenceCounter}`;
    const feePayer =
      typeof input.feePayer === "string" && input.feePayer.trim().length > 0
        ? input.feePayer.trim()
        : null;

    this.ledger.push({
      id: entryId,
      network: decision.network,
      asset: decision.asset,
      amountAtomic: BigInt(decision.requestedAtomic),
      payTo: decision.payTo,
      feePayer,
      ...(input.referenceId !== undefined ? { referenceId: input.referenceId } : {}),
      txHash: input.txHash ?? null,
      timestampMs: now,
    });

    return decision;
  }

  public snapshot(): SpendPolicySnapshot {
    const now = this.nowMs();
    const assets: SpendPolicyAssetSnapshot[] = [];

    for (const limit of this.assetLimits.values()) {
      const { settledAtomic, reservedAtomic } = this.computeWindowTotals(
        limit.asset,
        now,
        limit.rollingWindowMs,
      );
      const used = settledAtomic + reservedAtomic;
      const remaining = limit.maxDailyAtomic > used ? limit.maxDailyAtomic - used : 0n;
      assets.push({
        asset: limit.asset,
        decimals: limit.decimals,
        maxPerTxAtomic: limit.maxPerTxAtomic.toString(),
        maxDailyAtomic: limit.maxDailyAtomic.toString(),
        spentTodayAtomic: settledAtomic.toString(),
        reservedAtomic: reservedAtomic.toString(),
        remainingDailyAtomic: remaining.toString(),
        windowKey: computeWindowKey(now, limit.rollingWindowMs),
      });
    }

    return {
      evaluatedAt: new Date(now).toISOString(),
      allowedNetworks: Array.from(this.allowedNetworks),
      allowedPayToAccounts: Array.from(this.allowedPayToAccounts),
      assets,
      ledgerEntriesCount: this.ledger.length,
    };
  }

  public updateConfig(patch: Partial<Omit<SpendPolicyGuardConfig, "nowMs">>): void {
    this.applyConfig(patch);
  }

  public resetLedger(): void {
    this.ledger.length = 0;
    this.reservations.clear();
    this.sequenceCounter = 0;
  }
}
