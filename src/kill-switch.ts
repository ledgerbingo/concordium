import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { canonicalJson, verifyWebhookSignature } from "@didis/client";

export const KILL_SWITCH_SCHEMA_VERSION = "concordium-didis-killswitch/v1" as const;

export const KILL_SWITCH_REASON_CODES = [
  "CIS8004_INACTIVE_OR_REVOKED",
  "AGENT_CARD_HASH_DRIFT",
  "LEI_NOT_ACTIVE_OR_MISMATCH",
  "DID_WATCH_CHANGE_ALERT",
  "BIDIRECTIONAL_BINDING_BROKEN",
  "MANUAL_EMERGENCY_TRIP",
] as const;

export type KillSwitchReasonCode = (typeof KILL_SWITCH_REASON_CODES)[number];

export interface KillSwitchSubjectState {
  targetKey: string;
  tripped: boolean;
  reasonCode: KillSwitchReasonCode | null;
  detail: string;
  trippedAt: string | null;
  clearedAt: string | null;
  sourceEventId: string | null;
}

export interface KillSwitchWebhookPayload {
  schema: "concordium-didis-killswitch/v1";
  eventId: string;
  emittedAt: string;
  action: "TRIP" | "CLEAR";
  targetKey: string;
  subjectDid?: string | null;
  tokenAddress?: string | null;
  expectedLei?: string | null;
  reasonCode: KillSwitchReasonCode;
  detail: string;
  jcsSha256: string;
}

export interface SignedKillSwitchWebhook {
  timestamp: string;
  body: string;
  signatureHeader: string;
  headers: {
    "content-type": "application/json; charset=utf-8";
    "x-didis-timestamp": string;
    "x-didis-signature-256": string;
    "x-killswitch-event-id": string;
  };
  payload: KillSwitchWebhookPayload;
}

export interface VerifyKillSwitchWebhookParams {
  secret: string;
  timestamp: string;
  body: string;
  signatureHeader: string;
  toleranceSeconds?: number;
  /** Optional deterministic clock override (Unix epoch seconds); defaults to live `Date.now() / 1000`. */
  nowEpochSeconds?: number;
}

export interface VerifyKillSwitchWebhookResult {
  valid: boolean;
  payload: KillSwitchWebhookPayload | null;
  error?: string;
}

export interface EvaluatePlanesForKillSwitchParams {
  concordium?: {
    status: string;
    onChainStatus?: string | null;
    checks?: {
      statusActive?: boolean;
      hashMatchesOnChain?: boolean;
    };
  };
  organizationLei?: {
    status: string;
    gleifSnapshotStatus?: string | null;
  };
  bidirectionalBinding?: {
    status: string;
    errorCode?: string | null;
  };
}

export interface EvaluatePlanesForKillSwitchResult {
  shouldTrip: boolean;
  reasonCode: KillSwitchReasonCode | null;
  detail: string;
}

export interface CounterpartyKillSwitchOptions {
  nowMs?: () => number;
  webhookSecret?: string;
}

export interface KillSwitchTripInput {
  targetKey: string;
  reasonCode: KillSwitchReasonCode;
  detail: string;
  subjectDid?: string | null;
  tokenAddress?: string | null;
  expectedLei?: string | null;
  eventId?: string;
}

export interface IngestSignedWebhookInput {
  secret?: string;
  timestamp: string;
  body: string;
  signatureHeader: string;
  toleranceSeconds?: number;
}

export interface IngestSignedWebhookResult {
  accepted: boolean;
  duplicate: boolean;
  error?: string;
  state?: KillSwitchSubjectState;
}

export interface IngestDidisWatchNotificationResult {
  accepted: boolean;
  trippedTargetKey?: string;
  error?: string;
}

export interface KillSwitchTargets {
  subjectDid?: string | null;
  tokenAddress?: string | null;
}

export interface KillSwitchInspectTargets extends KillSwitchTargets {
  expectedLei?: string | null;
}

export type KillSwitchAssertResult =
  | { allowed: true }
  | { allowed: false; blockedBy: KillSwitchSubjectState };

export interface KillSwitchInspectResult {
  allowed: boolean;
  trippedNow: boolean;
  state: KillSwitchSubjectState | null;
  signedWebhook: SignedKillSwitchWebhook | null;
}

export interface KillSwitchSnapshot {
  activeKillCount: number;
  states: KillSwitchSubjectState[];
  emittedWebhooks: SignedKillSwitchWebhook[];
}

const REASON_CODE_SET: ReadonlySet<string> = new Set<string>(KILL_SWITCH_REASON_CODES);

function isKillSwitchReasonCode(value: unknown): value is KillSwitchReasonCode {
  return typeof value === "string" && REASON_CODE_SET.has(value);
}

function isOptionalNullableString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

function computeJcsSha256Hex(value: unknown): string {
  const canonical = canonicalJson(value);
  return createHash("sha256").update(Buffer.from(canonical, "utf8")).digest("hex");
}

function cloneState(state: KillSwitchSubjectState): KillSwitchSubjectState {
  return { ...state };
}

/**
 * Signs a deterministic `concordium-didis-killswitch/v1` webhook payload with:
 *  1. RFC 8785 JCS SHA-256 (`jcsSha256`) over all payload members excluding `jcsSha256`.
 *  2. `X-Didis-Signature-256` (`sha256=HMAC-SHA256(secret, "${timestamp}.${body}")`),
 *     compatible with `@didis/client`'s `verifyWebhookSignature`.
 */
export function signKillSwitchWebhook(
  payloadInput: Omit<KillSwitchWebhookPayload, "schema" | "jcsSha256">,
  secret: string,
  timestampEpochSec?: number,
): SignedKillSwitchWebhook {
  if (typeof secret !== "string" || secret.length === 0) {
    throw new Error("Kill-switch webhook secret must be a non-empty string.");
  }
  const targetKey = payloadInput.targetKey.trim();
  if (!targetKey) {
    throw new Error("KillSwitchWebhookPayload.targetKey must be a non-empty string.");
  }
  const eventId = payloadInput.eventId.trim();
  if (!eventId) {
    throw new Error("KillSwitchWebhookPayload.eventId must be a non-empty string.");
  }
  if (!isKillSwitchReasonCode(payloadInput.reasonCode)) {
    throw new Error(`Invalid KillSwitchReasonCode: ${String(payloadInput.reasonCode)}`);
  }

  const unsignedPayload: Omit<KillSwitchWebhookPayload, "jcsSha256"> = {
    schema: KILL_SWITCH_SCHEMA_VERSION,
    eventId,
    emittedAt: payloadInput.emittedAt,
    action: payloadInput.action,
    targetKey,
    ...(payloadInput.subjectDid !== undefined ? { subjectDid: payloadInput.subjectDid } : {}),
    ...(payloadInput.tokenAddress !== undefined
      ? { tokenAddress: payloadInput.tokenAddress }
      : {}),
    ...(payloadInput.expectedLei !== undefined ? { expectedLei: payloadInput.expectedLei } : {}),
    reasonCode: payloadInput.reasonCode,
    detail: payloadInput.detail,
  };

  const jcsSha256 = computeJcsSha256Hex(unsignedPayload);
  const payload: KillSwitchWebhookPayload = {
    ...unsignedPayload,
    jcsSha256,
  };

  const epochSec =
    timestampEpochSec !== undefined
      ? Math.floor(timestampEpochSec)
      : Math.floor(Date.now() / 1000);
  if (!Number.isFinite(epochSec)) {
    throw new Error("timestampEpochSec must be a finite integer.");
  }

  const timestamp = String(epochSec);
  const body = JSON.stringify(payload);
  const macHex = createHmac("sha256", secret)
    .update(`${timestamp}.${body}`, "utf8")
    .digest("hex");
  const signatureHeader = `sha256=${macHex}`;

  return {
    timestamp,
    body,
    signatureHeader,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-didis-timestamp": timestamp,
      "x-didis-signature-256": signatureHeader,
      "x-killswitch-event-id": payload.eventId,
    },
    payload,
  };
}

/**
 * Verifies a signed kill-switch webhook fail-closed:
 *  1. Authenticates `X-Didis-Signature-256` and timestamp window via `@didis/client` `verifyWebhookSignature`.
 *  2. Validates `schema === "concordium-didis-killswitch/v1"` and all structural fields.
 *  3. Recomputes RFC 8785 `canonicalJson` SHA-256 over the payload excluding `jcsSha256`.
 */
export async function verifyKillSwitchWebhook(
  params: VerifyKillSwitchWebhookParams,
): Promise<VerifyKillSwitchWebhookResult> {
  if (
    typeof params.secret !== "string" ||
    params.secret.length === 0 ||
    typeof params.timestamp !== "string" ||
    params.timestamp.length === 0 ||
    typeof params.body !== "string" ||
    params.body.length === 0 ||
    typeof params.signatureHeader !== "string" ||
    params.signatureHeader.length === 0
  ) {
    return {
      valid: false,
      payload: null,
      error: "Missing required webhook verification field.",
    };
  }

  const toleranceSeconds = params.toleranceSeconds ?? 300;
  const tsNum = Number(params.timestamp);
  if (!Number.isFinite(tsNum) || !Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) {
    return {
      valid: false,
      payload: null,
      error: "Webhook timestamp or toleranceSeconds is invalid.",
    };
  }

  const effectiveNowSec =
    params.nowEpochSeconds !== undefined ? params.nowEpochSeconds : Date.now() / 1000;
  if (!Number.isFinite(effectiveNowSec) || Math.abs(effectiveNowSec - tsNum) > toleranceSeconds) {
    return {
      valid: false,
      payload: null,
      error: "Webhook timestamp is outside the allowed freshness window.",
    };
  }

  // Always delegate WebCrypto HMAC-SHA256 + constant-time comparison to @didis/client.
  // When a deterministic clock override is supplied, freshness was already checked above,
  // so pass an accommodated window relative to wall-clock Date.now() for the SDK call.
  const sdkToleranceSeconds =
    params.nowEpochSeconds !== undefined
      ? Math.ceil(Math.abs(Date.now() / 1000 - tsNum)) + 60
      : toleranceSeconds;

  let signatureOk = false;
  try {
    signatureOk = await verifyWebhookSignature(
      params.secret,
      params.timestamp,
      params.body,
      params.signatureHeader,
      sdkToleranceSeconds,
    );
  } catch {
    signatureOk = false;
  }

  if (!signatureOk) {
    return {
      valid: false,
      payload: null,
      error: "Webhook HMAC signature or timestamp freshness check failed.",
    };
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(params.body);
  } catch {
    return {
      valid: false,
      payload: null,
      error: "Webhook body is not valid UTF-8 JSON.",
    };
  }

  if (!parsedUnknown || typeof parsedUnknown !== "object" || Array.isArray(parsedUnknown)) {
    return {
      valid: false,
      payload: null,
      error: "Webhook body must be a JSON object.",
    };
  }

  const record = parsedUnknown as Record<string, unknown>;
  if (record.schema !== KILL_SWITCH_SCHEMA_VERSION) {
    return {
      valid: false,
      payload: null,
      error: `Unsupported kill-switch webhook schema '${String(record.schema)}'.`,
    };
  }

  if (typeof record.eventId !== "string" || record.eventId.trim().length === 0) {
    return {
      valid: false,
      payload: null,
      error: "Webhook payload is missing a non-empty eventId.",
    };
  }

  if (typeof record.emittedAt !== "string" || record.emittedAt.trim().length === 0) {
    return {
      valid: false,
      payload: null,
      error: "Webhook payload is missing a non-empty emittedAt timestamp.",
    };
  }

  if (record.action !== "TRIP" && record.action !== "CLEAR") {
    return {
      valid: false,
      payload: null,
      error: `Invalid kill-switch action '${String(record.action)}'.`,
    };
  }

  if (typeof record.targetKey !== "string" || record.targetKey.trim().length === 0) {
    return {
      valid: false,
      payload: null,
      error: "Webhook payload is missing a non-empty targetKey.",
    };
  }

  if (!isKillSwitchReasonCode(record.reasonCode)) {
    return {
      valid: false,
      payload: null,
      error: `Unsupported kill-switch reasonCode '${String(record.reasonCode)}'.`,
    };
  }

  if (typeof record.detail !== "string") {
    return {
      valid: false,
      payload: null,
      error: "Webhook payload detail must be a string.",
    };
  }

  if (
    !isOptionalNullableString(record.subjectDid) ||
    !isOptionalNullableString(record.tokenAddress) ||
    !isOptionalNullableString(record.expectedLei)
  ) {
    return {
      valid: false,
      payload: null,
      error: "Optional target identifiers must be strings or null when present.",
    };
  }

  if (typeof record.jcsSha256 !== "string" || !/^[0-9a-f]{64}$/.test(record.jcsSha256)) {
    return {
      valid: false,
      payload: null,
      error: "Webhook payload jcsSha256 must be a 64-character lowercase hex digest.",
    };
  }

  const { jcsSha256, ...bodyWithoutDigest } = record;
  const expectedDigest = computeJcsSha256Hex(bodyWithoutDigest);
  const actualBytes = Buffer.from(jcsSha256, "hex");
  const expectedBytes = Buffer.from(expectedDigest, "hex");
  if (
    actualBytes.length !== expectedBytes.length ||
    !timingSafeEqual(actualBytes, expectedBytes)
  ) {
    return {
      valid: false,
      payload: null,
      error: "Webhook payload JCS SHA-256 integrity digest mismatch.",
    };
  }

  return {
    valid: true,
    payload: record as unknown as KillSwitchWebhookPayload,
  };
}

/**
 * Evaluates Concordium CIS-8004 and Organization LEI planes for automatic kill-switch conditions.
 */
export function evaluatePlanesForKillSwitch(
  params: EvaluatePlanesForKillSwitchParams,
): EvaluatePlanesForKillSwitchResult {
  const { concordium, organizationLei, bidirectionalBinding } = params;

  if (concordium?.checks?.hashMatchesOnChain === false) {
    return {
      shouldTrip: true,
      reasonCode: "AGENT_CARD_HASH_DRIFT",
      detail:
        "Served A2A Agent Card SHA-256 digest drifted from the on-chain CIS-8004 metadata hash.",
    };
  }

  if (concordium && concordium.status !== "PASS") {
    const statusNote = concordium.onChainStatus
      ? ` (onChainStatus=${concordium.onChainStatus})`
      : "";
    return {
      shouldTrip: true,
      reasonCode: "CIS8004_INACTIVE_OR_REVOKED",
      detail: `Concordium CIS-8004 trust plane returned ${concordium.status}${statusNote}.`,
    };
  }

  if (organizationLei && organizationLei.status !== "PASS") {
    const gleifNote = organizationLei.gleifSnapshotStatus
      ? ` (gleifSnapshotStatus=${organizationLei.gleifSnapshotStatus})`
      : "";
    return {
      shouldTrip: true,
      reasonCode: "LEI_NOT_ACTIVE_OR_MISMATCH",
      detail: `Organization LEI trust plane returned ${organizationLei.status}${gleifNote}.`,
    };
  }

  if (
    bidirectionalBinding &&
    bidirectionalBinding.status !== "PASS" &&
    bidirectionalBinding.status !== "SKIP"
  ) {
    const codeNote = bidirectionalBinding.errorCode
      ? ` (code=${bidirectionalBinding.errorCode})`
      : "";
    return {
      shouldTrip: true,
      reasonCode: "BIDIRECTIONAL_BINDING_BROKEN",
      detail: `DID <-> Concordium bidirectional binding check returned ${bidirectionalBinding.status}${codeNote}.`,
    };
  }

  return {
    shouldTrip: false,
    reasonCode: null,
    detail: "Evaluated trust planes passed with no kill-switch trigger.",
  };
}

function inspectWatchEventForDidChange(parsed: Record<string, unknown>): {
  did: string | null;
  shouldTrip: boolean;
  detail: string;
  eventId?: string;
} {
  const nestedWatch =
    parsed.watch && typeof parsed.watch === "object" && !Array.isArray(parsed.watch)
      ? (parsed.watch as Record<string, unknown>)
      : null;
  const nestedDiff =
    parsed.diff && typeof parsed.diff === "object" && !Array.isArray(parsed.diff)
      ? (parsed.diff as Record<string, unknown>)
      : null;

  const rawDid =
    typeof parsed.did === "string"
      ? parsed.did
      : nestedWatch && typeof nestedWatch.did === "string"
        ? nestedWatch.did
        : nestedDiff && typeof nestedDiff.did === "string"
          ? nestedDiff.did
          : null;

  const did = rawDid ? rawDid.trim() : null;
  const eventId =
    typeof parsed.eventId === "string" && parsed.eventId.trim().length > 0
      ? parsed.eventId.trim()
      : typeof parsed.id === "string" && parsed.id.trim().length > 0
        ? parsed.id.trim()
        : undefined;

  if (!did) {
    return {
      did: null,
      shouldTrip: false,
      detail: "DID.is watch notification did not contain a valid 'did' string.",
      ...(eventId ? { eventId } : {}),
    };
  }

  const eventLabel =
    typeof parsed.event === "string"
      ? parsed.event.trim().toLowerCase()
      : typeof parsed.type === "string"
        ? parsed.type.trim().toLowerCase()
        : "";

  if (
    eventLabel === "ping" ||
    eventLabel === "watch.ping" ||
    eventLabel === "heartbeat" ||
    parsed.changed === false
  ) {
    return {
      did,
      shouldTrip: false,
      detail: "DID.is watch ping/no-change notification acknowledged.",
      ...(eventId ? { eventId } : {}),
    };
  }

  const deactivated =
    parsed.deactivated === true ||
    parsed.outcome === "DEACTIVATED" ||
    (parsed.verdict &&
      typeof parsed.verdict === "object" &&
      (parsed.verdict as Record<string, unknown>).outcome === "DEACTIVATED");

  if (!deactivated && (parsed.identical === true || nestedDiff?.identical === true)) {
    return {
      did,
      shouldTrip: false,
      detail: "DID.is watch observation reported identical document state.",
      ...(eventId ? { eventId } : {}),
    };
  }

  const summaryParts: string[] = [];
  if (deactivated) {
    summaryParts.push("deactivated");
  }
  if (typeof parsed.detail === "string" && parsed.detail.trim().length > 0) {
    summaryParts.push(parsed.detail.trim());
  } else if (typeof parsed.headline === "string" && parsed.headline.trim().length > 0) {
    summaryParts.push(parsed.headline.trim());
  } else if (Array.isArray(parsed.summary) && parsed.summary.length > 0) {
    summaryParts.push(parsed.summary.map(String).join("; "));
  } else if (nestedDiff && Array.isArray(nestedDiff.summary) && nestedDiff.summary.length > 0) {
    summaryParts.push(nestedDiff.summary.map(String).join("; "));
  } else if (eventLabel) {
    summaryParts.push(`event=${eventLabel}`);
  }

  const detail =
    summaryParts.length > 0
      ? `DID.is watch change alert for ${did}: ${summaryParts.join(" | ")}`
      : `DID.is watch change alert triggered automatic kill-switch for ${did}.`;

  return {
    did,
    shouldTrip: true,
    detail,
    ...(eventId ? { eventId } : {}),
  };
}

/**
 * Counterparty Kill-Switch Webhook & Watch Controller.
 *
 * Enforces fail-closed blocking across global (`"*"`), `subjectDid`, and `tokenAddress` targets,
 * deduplicates replayed webhook `eventId`s, and processes signed `DID.is` `watch` notifications.
 */
export class CounterpartyKillSwitch {
  private readonly nowMs: () => number;
  private readonly webhookSecret?: string;
  private readonly states = new Map<string, KillSwitchSubjectState>();
  private readonly processedEventIds = new Set<string>();
  private readonly emittedWebhooks: SignedKillSwitchWebhook[] = [];
  private eventSeq = 0;

  constructor(options: CounterpartyKillSwitchOptions = {}) {
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.webhookSecret = options.webhookSecret;
  }

  private nextEventId(now: number): string {
    this.eventSeq += 1;
    return `ks_${now}_${this.eventSeq}`;
  }

  public getProcessedEventIds(): ReadonlySet<string> {
    return this.processedEventIds;
  }

  public getState(targetKey: string): KillSwitchSubjectState | null {
    const found = this.states.get(targetKey.trim());
    return found ? cloneState(found) : null;
  }

  public trip(input: KillSwitchTripInput): {
    state: KillSwitchSubjectState;
    signedWebhook: SignedKillSwitchWebhook | null;
  } {
    const targetKey = input.targetKey.trim();
    if (!targetKey) {
      throw new Error("CounterpartyKillSwitch.trip requires a non-empty targetKey.");
    }
    if (!isKillSwitchReasonCode(input.reasonCode)) {
      throw new Error(`Invalid KillSwitchReasonCode: ${String(input.reasonCode)}`);
    }

    const now = this.nowMs();
    const emittedAt = new Date(now).toISOString();
    const eventId =
      input.eventId && input.eventId.trim().length > 0
        ? input.eventId.trim()
        : this.nextEventId(now);

    const state: KillSwitchSubjectState = {
      targetKey,
      tripped: true,
      reasonCode: input.reasonCode,
      detail: input.detail,
      trippedAt: emittedAt,
      clearedAt: null,
      sourceEventId: eventId,
    };
    this.states.set(targetKey, state);

    let signedWebhook: SignedKillSwitchWebhook | null = null;
    if (this.webhookSecret) {
      signedWebhook = signKillSwitchWebhook(
        {
          eventId,
          emittedAt,
          action: "TRIP",
          targetKey,
          subjectDid: input.subjectDid ?? null,
          tokenAddress: input.tokenAddress ?? null,
          expectedLei: input.expectedLei ?? null,
          reasonCode: input.reasonCode,
          detail: input.detail,
        },
        this.webhookSecret,
        Math.floor(now / 1000),
      );
      this.emittedWebhooks.push(signedWebhook);
    }

    return {
      state: cloneState(state),
      signedWebhook,
    };
  }

  public clear(targetKey: string, detail?: string): KillSwitchSubjectState {
    const normalizedKey = targetKey.trim();
    if (!normalizedKey) {
      throw new Error("CounterpartyKillSwitch.clear requires a non-empty targetKey.");
    }

    const now = this.nowMs();
    const clearedAt = new Date(now).toISOString();
    const existing = this.states.get(normalizedKey);
    const clearDetail = detail ?? "Kill-switch cleared by operator.";
    const eventId = this.webhookSecret ? this.nextEventId(now) : (existing?.sourceEventId ?? null);

    const state: KillSwitchSubjectState = {
      targetKey: normalizedKey,
      tripped: false,
      reasonCode: null,
      detail: clearDetail,
      trippedAt: existing?.trippedAt ?? null,
      clearedAt,
      sourceEventId: eventId,
    };
    this.states.set(normalizedKey, state);

    if (this.webhookSecret && eventId) {
      const signedClear = signKillSwitchWebhook(
        {
          eventId,
          emittedAt: clearedAt,
          action: "CLEAR",
          targetKey: normalizedKey,
          reasonCode: existing?.reasonCode ?? "MANUAL_EMERGENCY_TRIP",
          detail: clearDetail,
        },
        this.webhookSecret,
        Math.floor(now / 1000),
      );
      this.emittedWebhooks.push(signedClear);
    }

    return cloneState(state);
  }

  public async ingestSignedWebhook(
    input: IngestSignedWebhookInput,
  ): Promise<IngestSignedWebhookResult> {
    const secret = input.secret ?? this.webhookSecret;
    if (!secret) {
      return {
        accepted: false,
        duplicate: false,
        error: "No webhook secret configured or supplied for kill-switch verification.",
      };
    }

    const verified = await verifyKillSwitchWebhook({
      secret,
      timestamp: input.timestamp,
      body: input.body,
      signatureHeader: input.signatureHeader,
      toleranceSeconds: input.toleranceSeconds,
      nowEpochSeconds: this.nowMs() / 1000,
    });

    if (!verified.valid || !verified.payload) {
      return {
        accepted: false,
        duplicate: false,
        error: verified.error ?? "Kill-switch webhook verification failed.",
      };
    }

    const { payload } = verified;
    const targetKey = payload.targetKey.trim();

    if (this.processedEventIds.has(payload.eventId)) {
      const currentState = this.states.get(targetKey);
      return {
        accepted: false,
        duplicate: true,
        error: `Duplicate kill-switch webhook eventId '${payload.eventId}' rejected.`,
        ...(currentState ? { state: cloneState(currentState) } : {}),
      };
    }

    this.processedEventIds.add(payload.eventId);

    if (payload.action === "TRIP") {
      const nextState: KillSwitchSubjectState = {
        targetKey,
        tripped: true,
        reasonCode: payload.reasonCode,
        detail: payload.detail,
        trippedAt: payload.emittedAt,
        clearedAt: null,
        sourceEventId: payload.eventId,
      };
      this.states.set(targetKey, nextState);
      return {
        accepted: true,
        duplicate: false,
        state: cloneState(nextState),
      };
    }

    const existing = this.states.get(targetKey);
    const clearedState: KillSwitchSubjectState = {
      targetKey,
      tripped: false,
      reasonCode: null,
      detail: payload.detail,
      trippedAt: existing?.trippedAt ?? null,
      clearedAt: payload.emittedAt,
      sourceEventId: payload.eventId,
    };
    this.states.set(targetKey, clearedState);
    return {
      accepted: true,
      duplicate: false,
      state: cloneState(clearedState),
    };
  }

  public async ingestDidisWatchNotification(
    input: IngestSignedWebhookInput,
  ): Promise<IngestDidisWatchNotificationResult> {
    const secret = input.secret ?? this.webhookSecret;
    if (!secret) {
      return {
        accepted: false,
        error: "No webhook secret configured or supplied for DID.is watch notification.",
      };
    }

    const toleranceSeconds = input.toleranceSeconds ?? 300;
    const tsNum = Number(input.timestamp);
    const nowSec = this.nowMs() / 1000;
    if (
      !Number.isFinite(tsNum) ||
      !Number.isFinite(toleranceSeconds) ||
      toleranceSeconds < 0 ||
      Math.abs(nowSec - tsNum) > toleranceSeconds
    ) {
      return {
        accepted: false,
        error: "DID.is watch webhook timestamp is invalid or outside freshness window.",
      };
    }

    const sdkToleranceSeconds = Math.ceil(Math.abs(Date.now() / 1000 - tsNum)) + 60;
    let sigOk = false;
    try {
      sigOk = await verifyWebhookSignature(
        secret,
        input.timestamp,
        input.body,
        input.signatureHeader,
        sdkToleranceSeconds,
      );
    } catch {
      sigOk = false;
    }

    if (!sigOk) {
      return {
        accepted: false,
        error: "DID.is watch webhook signature or timestamp verification failed.",
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(input.body);
    } catch {
      return {
        accepted: false,
        error: "DID.is watch notification body is not valid JSON.",
      };
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        accepted: false,
        error: "DID.is watch notification body must be a JSON object.",
      };
    }

    const inspected = inspectWatchEventForDidChange(parsed as Record<string, unknown>);
    if (!inspected.did) {
      return {
        accepted: false,
        error: inspected.detail,
      };
    }

    if (inspected.eventId) {
      if (this.processedEventIds.has(inspected.eventId)) {
        return {
          accepted: false,
          error: `Duplicate DID.is watch notification eventId '${inspected.eventId}' rejected.`,
        };
      }
      this.processedEventIds.add(inspected.eventId);
    }

    if (!inspected.shouldTrip) {
      return {
        accepted: true,
      };
    }

    this.trip({
      targetKey: inspected.did,
      subjectDid: inspected.did,
      reasonCode: "DID_WATCH_CHANGE_ALERT",
      detail: inspected.detail,
      ...(inspected.eventId ? { eventId: inspected.eventId } : {}),
    });

    return {
      accepted: true,
      trippedTargetKey: inspected.did,
    };
  }

  public assertAllowed(targets: KillSwitchTargets): KillSwitchAssertResult {
    const globalState = this.states.get("*");
    if (globalState?.tripped) {
      return {
        allowed: false,
        blockedBy: cloneState(globalState),
      };
    }

    if (typeof targets.subjectDid === "string" && targets.subjectDid.trim().length > 0) {
      const didState = this.states.get(targets.subjectDid.trim());
      if (didState?.tripped) {
        return {
          allowed: false,
          blockedBy: cloneState(didState),
        };
      }
    }

    if (typeof targets.tokenAddress === "string" && targets.tokenAddress.trim().length > 0) {
      const tokenState = this.states.get(targets.tokenAddress.trim());
      if (tokenState?.tripped) {
        return {
          allowed: false,
          blockedBy: cloneState(tokenState),
        };
      }
    }

    return { allowed: true };
  }

  public inspectAndAutoTrip(
    targets: KillSwitchInspectTargets,
    planes: Parameters<typeof evaluatePlanesForKillSwitch>[0],
  ): KillSwitchInspectResult {
    const preCheck = this.assertAllowed(targets);
    if (!preCheck.allowed) {
      return {
        allowed: false,
        trippedNow: false,
        state: preCheck.blockedBy,
        signedWebhook: null,
      };
    }

    const evaluation = evaluatePlanesForKillSwitch(planes);
    if (!evaluation.shouldTrip || !evaluation.reasonCode) {
      return {
        allowed: true,
        trippedNow: false,
        state: null,
        signedWebhook: null,
      };
    }

    const subjectDid =
      typeof targets.subjectDid === "string" && targets.subjectDid.trim().length > 0
        ? targets.subjectDid.trim()
        : null;
    const tokenAddress =
      typeof targets.tokenAddress === "string" && targets.tokenAddress.trim().length > 0
        ? targets.tokenAddress.trim()
        : null;

    const targetKey =
      evaluation.reasonCode === "LEI_NOT_ACTIVE_OR_MISMATCH" ||
      evaluation.reasonCode === "BIDIRECTIONAL_BINDING_BROKEN"
        ? (subjectDid ?? tokenAddress ?? "*")
        : (tokenAddress ?? subjectDid ?? "*");

    const tripped = this.trip({
      targetKey,
      reasonCode: evaluation.reasonCode,
      detail: evaluation.detail,
      subjectDid,
      tokenAddress,
      expectedLei: targets.expectedLei ?? null,
    });

    return {
      allowed: false,
      trippedNow: true,
      state: tripped.state,
      signedWebhook: tripped.signedWebhook,
    };
  }

  public snapshot(): KillSwitchSnapshot {
    const states = Array.from(this.states.values(), cloneState);
    const activeKillCount = states.filter((s) => s.tripped).length;
    return {
      activeKillCount,
      states,
      emittedWebhooks: [...this.emittedWebhooks],
    };
  }

  public reset(): void {
    this.states.clear();
    this.processedEventIds.clear();
    this.emittedWebhooks.length = 0;
    this.eventSeq = 0;
  }
}
