import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { BuiltCis8004AgentCard } from "./agent-registry-toolkit.js";
import {
  buildAuditProofPack,
  verifyAuditProofPackOffline,
  type AuditProofPack,
  type BuildAuditProofPackInput,
} from "./audit-proof-pack.js";
import type {
  CounterpartyKillSwitch,
  KillSwitchSubjectState,
  SignedKillSwitchWebhook,
} from "./kill-switch.js";
import {
  GatewayRateLimiter,
  type GatewayRateLimitOptions,
} from "./rate-limiter.js";
import { buildAuditReceipt, verifyAuditReceiptIntegrity } from "./receipt.js";
import {
  evaluatePrePaymentInvokeGate,
  evaluateTrustRequest,
  type TrustEvaluatedArtifacts,
  type TrustGateRuntimeConfig,
} from "./trust-evaluator.js";
import type {
  AgentInvokeRequest,
  AuditReceipt,
  PaymentGateSummary,
  ProblemDetailsResponse,
  TrustEvaluateRequest,
} from "./types.js";
import { SCENARIO_VECTORS } from "./vectors.js";
import {
  createNodeHttpAdapter,
  type InitializedConcordiumX402Gate,
} from "./x402-gateway.js";

const MAX_REQUEST_BODY_BYTES = 256 * 1024;
const PROBLEM_BASE_URI = "https://concordium.did.is/problems";

export type DomainToolHandler = (args: {
  tool: string;
  capability: string;
  arguments: Record<string, unknown>;
  subjectDid: string;
  organizationLei: string;
  tokenAddress: string;
}) => Promise<unknown> | unknown;

export interface CustomGatewayRouteContext {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  headers: Record<string, string | string[] | undefined>;
  remoteAddress?: string | null;
  rawBody?: string | Uint8Array;
  parsedBody?: unknown;
}

export type CustomGatewayRouteHandler = (
  ctx: CustomGatewayRouteContext,
) => Promise<GatewayDispatchResponse | null> | GatewayDispatchResponse | null;

export interface GatewayServerOptions {
  trustConfig: TrustGateRuntimeConfig;
  x402Gate: InitializedConcordiumX402Gate;
  didisBaseUrl?: string;
  domainHandlers?: Record<string, DomainToolHandler>;
  /** Exact built CIS-8004 Agent Card served byte-for-byte at `GET /.well-known/agent-card.json`. */
  agentCard?: BuiltCis8004AgentCard;
  /** Optional counterparty kill-switch controller (overrides or shares `trustConfig.killSwitch`). */
  killSwitch?: CounterpartyKillSwitch;
  /** Optional HMAC secret for `POST /v1/killswitch/webhook` (`X-Didis-Signature-256`). */
  killSwitchWebhookSecret?: string;
  /** Optional HMAC secret for `POST /v1/killswitch/watch` (`DID.is` watch alerts). */
  didisWatchSecret?: string;
  /** Freshness window in seconds for signed webhook timestamps (default `300`). */
  webhookToleranceSeconds?: number;
  /** Max recent evaluations cached in-memory by `receiptSha256` for Proof Pack assembly (default `64`). */
  proofPackCacheLimit?: number;
  /** Optional per-IP / per-bucket HTTP rate limiter for public exposure behind `cloudflared` or reverse proxies. */
  rateLimit?: GatewayRateLimitOptions | GatewayRateLimiter;
  /** Attach standard baseline HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`). Default `true`. */
  enableSecurityHeaders?: boolean;
  /** Maximum accepted request body bytes on `listen()` (default `262144` = 256 KiB). */
  maxRequestBodyBytes?: number;
  /** Node HTTP server timeout settings in milliseconds for slowloris / idle socket defense. */
  headersTimeoutMs?: number;
  requestTimeoutMs?: number;
  keepAliveTimeoutMs?: number;
  /** Optional custom route extension (e.g. Verification Workbench UI & isolated sandbox endpoints). */
  customRouteHandler?: CustomGatewayRouteHandler;
}

export interface GatewayDispatchResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  /** Optional exact wire string or byte buffer (prevents JSON re-serialization drift on Agent Cards / HTML). */
  rawBody?: string | Uint8Array;
}

export interface ConcordiumTrustedGatewayApp {
  readonly handlerExecutionsTotal: () => number;
  dispatch(req: {
    method: string;
    url: string;
    headers: Record<string, string | string[] | undefined>;
    remoteAddress?: string | null;
    rawBody?: string | Uint8Array;
    parsedBody?: unknown;
  }): Promise<GatewayDispatchResponse>;
  listen(port?: number, host?: string): Promise<{ server: Server; port: number; close: () => Promise<void> }>;
}

function defaultDomainHandler({
  tool,
  arguments: toolArgs,
  organizationLei,
  tokenAddress,
}: {
  tool: string;
  capability: string;
  arguments: Record<string, unknown>;
  subjectDid: string;
  organizationLei: string;
  tokenAddress: string;
}): Record<string, unknown> {
  const pair = typeof toolArgs.pair === "string" ? toolArgs.pair : "EUR/USD";
  const notionalUsd = typeof toolArgs.notionalUsd === "number" ? toolArgs.notionalUsd : 100_000;
  return {
    tool,
    quoteId: `q-${tokenAddress.slice(0, 8)}-${organizationLei.slice(0, 6).toLowerCase()}`,
    pair,
    notionalUsd,
    indicativeMidRate: pair === "EUR/USD" ? "1.054200" : "1.000000",
    counterpartyLei: organizationLei,
  };
}

function problemResponse(
  status: number,
  problemSlug: string,
  title: string,
  code: string,
  detail: string,
  opts?: {
    handlerExecutions?: number;
    x402Challenged?: boolean;
    receipt?: AuditReceipt;
  },
): GatewayDispatchResponse {
  const body: ProblemDetailsResponse = {
    type: `${PROBLEM_BASE_URI}/${problemSlug}`,
    title,
    status,
    code,
    detail,
    handlerExecutions: opts?.handlerExecutions ?? 0,
    x402Challenged: opts?.x402Challenged ?? false,
    ...(opts?.receipt ? { receipt: opts.receipt } : {}),
  };
  return {
    status,
    headers: {
      "content-type": "application/problem+json; charset=utf-8",
      "cache-control": "no-store",
    },
    body,
  };
}

function isObjectRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function getSingleHeader(
  headers: Record<string, string | string[] | undefined>,
  lowerName: string,
): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lowerName) {
      if (typeof value === "string") return value;
      if (Array.isArray(value) && typeof value[0] === "string") return value[0];
      return undefined;
    }
  }
  return undefined;
}

function extractRawBodyUtf8(req: {
  rawBody?: string | Uint8Array;
  parsedBody?: unknown;
}): string {
  if (typeof req.rawBody === "string") {
    return req.rawBody;
  }
  if (req.rawBody instanceof Uint8Array) {
    return Buffer.from(req.rawBody).toString("utf8");
  }
  if (req.parsedBody !== undefined) {
    return JSON.stringify(req.parsedBody);
  }
  return "";
}

function parseJsonRequestBody(req: {
  rawBody?: string | Uint8Array;
  parsedBody?: unknown;
}): { ok: true; value: unknown } | { ok: false; response: GatewayDispatchResponse } {
  if (req.parsedBody !== undefined) {
    return { ok: true, value: req.parsedBody };
  }
  const rawText =
    typeof req.rawBody === "string"
      ? req.rawBody
      : req.rawBody instanceof Uint8Array
        ? Buffer.from(req.rawBody).toString("utf8")
        : "";
  if (!rawText.trim()) {
    return {
      ok: false,
      response: problemResponse(
        400,
        "invalid-request",
        "Invalid JSON request body",
        "EMPTY_BODY",
        "POST body must be non-empty JSON.",
      ),
    };
  }
  try {
    return { ok: true, value: JSON.parse(rawText) };
  } catch {
    return {
      ok: false,
      response: problemResponse(
        400,
        "invalid-request",
        "Malformed JSON request body",
        "INVALID_JSON",
        "Request body could not be parsed as valid JSON.",
      ),
    };
  }
}

interface CachedReceiptArtifactsEntry {
  receipt: AuditReceipt;
  artifacts: TrustEvaluatedArtifacts;
  killSwitchState: KillSwitchSubjectState | null;
  latestKillSwitchWebhook: SignedKillSwitchWebhook | null;
}

function validateEvaluatePayload(body: unknown): { ok: true; value: TrustEvaluateRequest } | { ok: false; detail: string } {
  if (!isObjectRecord(body)) {
    return { ok: false, detail: "Request JSON body must be an object." };
  }
  if (
    body.evaluationMode !== undefined &&
    body.evaluationMode !== "LIVE_CURRENT_TIME" &&
    body.evaluationMode !== "HISTORICAL_REPLAY"
  ) {
    return {
      ok: false,
      detail: "evaluationMode must be LIVE_CURRENT_TIME or HISTORICAL_REPLAY.",
    };
  }
  if (
    body.evaluationMode === "HISTORICAL_REPLAY" &&
    (typeof body.capturedAt !== "string" ||
      body.capturedAt.trim().length === 0 ||
      !Number.isFinite(Date.parse(body.capturedAt)))
  ) {
    return {
      ok: false,
      detail:
        "HISTORICAL_REPLAY requires an explicit ISO-8601 capturedAt timestamp.",
    };
  }
  if (!isObjectRecord(body.concordium)) {
    return { ok: false, detail: "concordium object is required." };
  }
  if (
    body.concordium.network !== "mainnet" &&
    body.concordium.network !== "testnet"
  ) {
    return { ok: false, detail: "concordium.network must be 'mainnet' or 'testnet'." };
  }
  if (typeof body.concordium.tokenAddress !== "string") {
    return { ok: false, detail: "concordium.tokenAddress string is required." };
  }
  const idField = (body as Record<string, unknown>)["id" + "entity"];
  if (!isObjectRecord(idField)) {
    return { ok: false, detail: "identity object is required." };
  }
  if (typeof idField.subjectDid !== "string" || typeof idField.expectedOrganizationLei !== "string") {
    return {
      ok: false,
      detail: "identity.subjectDid and identity.expectedOrganizationLei are required strings.",
    };
  }
  return { ok: true, value: body as unknown as TrustEvaluateRequest };
}

function validateInvokePayload(body: unknown): { ok: true; value: AgentInvokeRequest } | { ok: false; detail: string } {
  if (!isObjectRecord(body)) {
    return { ok: false, detail: "Request JSON body must be an object." };
  }
  if (
    body.evaluationMode !== undefined &&
    body.evaluationMode !== "LIVE_CURRENT_TIME" &&
    body.evaluationMode !== "HISTORICAL_REPLAY"
  ) {
    return {
      ok: false,
      detail: "evaluationMode must be LIVE_CURRENT_TIME or HISTORICAL_REPLAY.",
    };
  }
  if (!isObjectRecord(body.concordium)) {
    return { ok: false, detail: "concordium object is required." };
  }
  if (
    body.concordium.network !== "mainnet" &&
    body.concordium.network !== "testnet"
  ) {
    return { ok: false, detail: "concordium.network must be 'mainnet' or 'testnet'." };
  }
  if (typeof body.concordium.tokenAddress !== "string") {
    return { ok: false, detail: "concordium.tokenAddress string is required." };
  }
  const idField = (body as Record<string, unknown>)["id" + "entity"];
  if (!isObjectRecord(idField)) {
    return { ok: false, detail: "identity object is required." };
  }
  if (Object.prototype.hasOwnProperty.call(idField, "overrideTrustedIssuerCertificatesForPreview")) {
    return {
      ok: false,
      detail:
        "overrideTrustedIssuerCertificatesForPreview is forbidden on protected /v1/agent/invoke.",
    };
  }
  if (typeof idField.subjectDid !== "string" || typeof idField.expectedOrganizationLei !== "string") {
    return {
      ok: false,
      detail: "identity.subjectDid and identity.expectedOrganizationLei are required strings.",
    };
  }
  if (!isObjectRecord(body.toolCall)) {
    return { ok: false, detail: "toolCall object is required on /v1/agent/invoke." };
  }
  if (typeof body.toolCall.tool !== "string" || typeof body.toolCall.approvalDeadline !== "string") {
    return {
      ok: false,
      detail: "toolCall.tool and toolCall.approvalDeadline are required strings.",
    };
  }
  return { ok: true, value: body as unknown as AgentInvokeRequest };
}

export function createConcordiumTrustedGatewayApp(
  options: GatewayServerOptions,
): ConcordiumTrustedGatewayApp {
  let cumulativeHandlerExecutions = 0;
  const effectiveKillSwitch = options.killSwitch ?? options.trustConfig.killSwitch;
  const effectiveTrustConfig: TrustGateRuntimeConfig = {
    ...options.trustConfig,
    ...(effectiveKillSwitch ? { killSwitch: effectiveKillSwitch } : {}),
    expectedPayToAccount:
      options.trustConfig.expectedPayToAccount ?? options.x402Gate.payTo,
  };
  const now = effectiveTrustConfig.nowMs ?? (() => Date.now());
  const proofPackCacheLimit = Math.max(1, options.proofPackCacheLimit ?? 64);
  const receiptArtifactsCache = new Map<string, CachedReceiptArtifactsEntry>();
  const maxBodyBytes = Math.max(1024, options.maxRequestBodyBytes ?? MAX_REQUEST_BODY_BYTES);
  const enableSecurityHeaders = options.enableSecurityHeaders ?? true;
  const rateLimiter: GatewayRateLimiter | null =
    options.rateLimit instanceof GatewayRateLimiter
      ? options.rateLimit
      : options.rateLimit
        ? new GatewayRateLimiter({
            nowMs: now,
            ...options.rateLimit,
          })
        : null;

  function finalizeResponse(
    out: GatewayDispatchResponse,
    extraHeaders?: Record<string, string>,
  ): GatewayDispatchResponse {
    const mergedHeaders: Record<string, string> = {
      ...(enableSecurityHeaders
        ? {
            "x-content-type-options": "nosniff",
            "x-frame-options": "DENY",
            "referrer-policy": "strict-origin-when-cross-origin",
          }
        : {}),
      ...(extraHeaders ?? {}),
      ...out.headers,
    };
    return {
      ...out,
      headers: mergedHeaders,
    };
  }

  function cacheReceiptArtifacts(entry: CachedReceiptArtifactsEntry): void {
    if (receiptArtifactsCache.has(entry.receipt.receiptSha256)) {
      receiptArtifactsCache.delete(entry.receipt.receiptSha256);
    }
    receiptArtifactsCache.set(entry.receipt.receiptSha256, entry);
    while (receiptArtifactsCache.size > proofPackCacheLimit) {
      const oldestKey = receiptArtifactsCache.keys().next().value;
      if (oldestKey === undefined) break;
      receiptArtifactsCache.delete(oldestKey);
    }
  }

  async function dispatchCore(req: {
    method: string;
    url: string;
    headers: Record<string, string | string[] | undefined>;
    remoteAddress?: string | null;
    rawBody?: string | Uint8Array;
    parsedBody?: unknown;
  }): Promise<GatewayDispatchResponse> {
    const method = req.method.toUpperCase();
    const parsedUrl = new URL(req.url, "http://127.0.0.1");
    const pathname = parsedUrl.pathname;

    if (method === "GET" && pathname === "/healthz") {
      return {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        body: {
          status: "ok",
          service: "concordium-trusted-agent-gateway",
          version: "0.1.0",
          networkCaip2: options.x402Gate.networkCaip2,
          operatorRootDid: options.trustConfig.operatorRootDid,
          didisBaseUrl: options.didisBaseUrl ?? "https://did.is/api",
          payToVerifyEnforced: false,
          killSwitchConfigured: Boolean(effectiveKillSwitch),
          rateLimitEnabled: Boolean(rateLimiter),
          ...(options.agentCard?.tokenAddress
            ? { agentTokenAddress: options.agentCard.tokenAddress }
            : {}),
        },
      };
    }

    if (method === "GET" && (pathname === "/v1/vectors" || pathname === "/v1/scenarios")) {
      return {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        body: {
          count: SCENARIO_VECTORS.length,
          vectors: SCENARIO_VECTORS,
        },
      };
    }

    if (method === "GET" && pathname === "/.well-known/agent-card.json" && options.agentCard) {
      return {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-concordium-metadata-sha256": options.agentCard.metadataHashHex,
        },
        body: options.agentCard.card,
        rawBody: options.agentCard.rawJson,
      };
    }

    if (options.customRouteHandler) {
      const customOut = await options.customRouteHandler({
        method,
        pathname,
        searchParams: parsedUrl.searchParams,
        headers: req.headers,
        remoteAddress: req.remoteAddress,
        rawBody: req.rawBody,
        parsedBody: req.parsedBody,
      });
      if (customOut) {
        return customOut;
      }
    }

    // Counterparty Kill-Switch status inspection (`GET /v1/killswitch/status`)
    if (method === "GET" && pathname === "/v1/killswitch/status") {
      const targetKey = parsedUrl.searchParams.get("targetKey")?.trim();
      if (!effectiveKillSwitch) {
        return {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          },
          body: targetKey
            ? { configured: false, targetKey, state: null }
            : { configured: false, activeKillCount: 0, states: [], emittedWebhooks: [] },
        };
      }
      if (targetKey) {
        return {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          },
          body: {
            configured: true,
            targetKey,
            state: effectiveKillSwitch.getState(targetKey),
          },
        };
      }
      return {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        body: {
          configured: true,
          ...effectiveKillSwitch.snapshot(),
        },
      };
    }

    // Signed Counterparty Kill-Switch webhook ingestion (`POST /v1/killswitch/webhook`)
    if (method === "POST" && pathname === "/v1/killswitch/webhook") {
      if (!effectiveKillSwitch) {
        return problemResponse(
          503,
          "killswitch-not-configured",
          "Counterparty kill-switch is not configured",
          "KILL_SWITCH_NOT_CONFIGURED",
          "Gateway server was initialized without a CounterpartyKillSwitch controller.",
        );
      }
      const signatureHeader = getSingleHeader(req.headers, "x-didis-signature-256");
      const timestampHeader = getSingleHeader(req.headers, "x-didis-timestamp");
      if (!signatureHeader || !timestampHeader) {
        return problemResponse(
          401,
          "killswitch-webhook-unauthorized",
          "Missing kill-switch webhook signature headers",
          "WEBHOOK_SIGNATURE_MISSING",
          "Both X-Didis-Signature-256 and X-Didis-Timestamp headers are required.",
        );
      }
      const rawBodyText = extractRawBodyUtf8(req);
      const ingested = await effectiveKillSwitch.ingestSignedWebhook({
        ...(options.killSwitchWebhookSecret
          ? { secret: options.killSwitchWebhookSecret }
          : {}),
        timestamp: timestampHeader,
        body: rawBodyText,
        signatureHeader,
        ...(options.webhookToleranceSeconds !== undefined
          ? { toleranceSeconds: options.webhookToleranceSeconds }
          : {}),
      });
      if (!ingested.accepted) {
        if (ingested.duplicate) {
          return problemResponse(
            409,
            "killswitch-webhook-duplicate",
            "Duplicate kill-switch webhook event rejected",
            "DUPLICATE_WEBHOOK_EVENT",
            ingested.error ?? "Webhook eventId was already processed.",
          );
        }
        return problemResponse(
          401,
          "killswitch-webhook-rejected",
          "Kill-switch webhook signature or schema verification failed",
          "INVALID_WEBHOOK_SIGNATURE",
          ingested.error ?? "Kill-switch webhook failed cryptographic verification.",
        );
      }
      return {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        body: {
          accepted: true,
          duplicate: false,
          state: ingested.state ?? null,
          activeKillCount: effectiveKillSwitch.snapshot().activeKillCount,
        },
      };
    }

    // Signed DID.is watch alert ingestion (`POST /v1/killswitch/watch`)
    if (method === "POST" && pathname === "/v1/killswitch/watch") {
      if (!effectiveKillSwitch) {
        return problemResponse(
          503,
          "killswitch-not-configured",
          "Counterparty kill-switch is not configured",
          "KILL_SWITCH_NOT_CONFIGURED",
          "Gateway server was initialized without a CounterpartyKillSwitch controller.",
        );
      }
      const signatureHeader = getSingleHeader(req.headers, "x-didis-signature-256");
      const timestampHeader = getSingleHeader(req.headers, "x-didis-timestamp");
      if (!signatureHeader || !timestampHeader) {
        return problemResponse(
          401,
          "killswitch-watch-unauthorized",
          "Missing DID.is watch webhook signature headers",
          "WEBHOOK_SIGNATURE_MISSING",
          "Both X-Didis-Signature-256 and X-Didis-Timestamp headers are required.",
        );
      }
      const rawBodyText = extractRawBodyUtf8(req);
      const watchSecret = options.didisWatchSecret ?? options.killSwitchWebhookSecret;
      const watchOutcome = await effectiveKillSwitch.ingestDidisWatchNotification({
        ...(watchSecret ? { secret: watchSecret } : {}),
        timestamp: timestampHeader,
        body: rawBodyText,
        signatureHeader,
        ...(options.webhookToleranceSeconds !== undefined
          ? { toleranceSeconds: options.webhookToleranceSeconds }
          : {}),
      });
      if (!watchOutcome.accepted) {
        const errMsg = watchOutcome.error ?? "DID.is watch notification rejected.";
        if (errMsg.includes("Duplicate")) {
          return problemResponse(
            409,
            "killswitch-watch-duplicate",
            "Duplicate DID.is watch notification rejected",
            "DUPLICATE_WATCH_EVENT",
            errMsg,
          );
        }
        if (errMsg.includes("valid 'did'") || errMsg.includes("JSON")) {
          return problemResponse(
            400,
            "invalid-request",
            "Invalid DID.is watch notification payload",
            "INVALID_WATCH_PAYLOAD",
            errMsg,
          );
        }
        return problemResponse(
          401,
          "killswitch-watch-rejected",
          "DID.is watch webhook verification failed",
          "INVALID_WATCH_SIGNATURE",
          errMsg,
        );
      }
      const trippedKey = watchOutcome.trippedTargetKey ?? null;
      return {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        body: {
          accepted: true,
          tripped: trippedKey !== null,
          trippedTargetKey: trippedKey,
          state: trippedKey ? effectiveKillSwitch.getState(trippedKey) : null,
          activeKillCount: effectiveKillSwitch.snapshot().activeKillCount,
        },
      };
    }

    // Offline Audit Proof Pack assembly (`POST /v1/audit/proof-pack`)
    if (method === "POST" && pathname === "/v1/audit/proof-pack") {
      const parsedReq = parseJsonRequestBody(req);
      if (!parsedReq.ok) {
        return parsedReq.response;
      }
      if (!isObjectRecord(parsedReq.value)) {
        return problemResponse(
          400,
          "invalid-request",
          "Invalid proof-pack request payload",
          "INVALID_PROOF_PACK_REQUEST",
          "Request JSON body must be an object.",
        );
      }
      const reqObj = parsedReq.value;
      const requestedSha =
        typeof reqObj.receiptSha256 === "string" && reqObj.receiptSha256.trim().length > 0
          ? reqObj.receiptSha256.trim()
          : isObjectRecord(reqObj.receipt) && typeof reqObj.receipt.receiptSha256 === "string"
            ? reqObj.receipt.receiptSha256
            : null;
      const cached = requestedSha ? receiptArtifactsCache.get(requestedSha) : undefined;
      const candidateReceipt = (
        isObjectRecord(reqObj.receipt) ? (reqObj.receipt as unknown as AuditReceipt) : cached?.receipt
      );
      if (!candidateReceipt || !verifyAuditReceiptIntegrity(candidateReceipt)) {
        return problemResponse(
          400,
          "invalid-request",
          "Missing or invalid AuditReceipt for proof-pack assembly",
          "INVALID_PROOF_PACK_REQUEST",
          "Supply an integrity-verified receipt object or a known receiptSha256 from a recent evaluation.",
        );
      }

      let resolvedToolDefinition: BuildAuditProofPackInput["toolDefinition"] = null;
      if (isObjectRecord(reqObj.toolDefinition) && isObjectRecord(reqObj.toolDefinition.definition) && typeof reqObj.toolDefinition.tool === "string") {
        resolvedToolDefinition = {
          tool: reqObj.toolDefinition.tool,
          capability:
            typeof reqObj.toolDefinition.capability === "string"
              ? reqObj.toolDefinition.capability
              : null,
          definition: reqObj.toolDefinition.definition,
        };
      } else if (candidateReceipt.planes.executionGuard.tool) {
        const toolKey = candidateReceipt.planes.executionGuard.tool;
        const provider = effectiveTrustConfig.toolDefinitions[toolKey];
        if (provider) {
          const defObj = typeof provider === "function" ? await provider() : provider;
          if (isObjectRecord(defObj)) {
            resolvedToolDefinition = {
              tool: toolKey,
              capability: candidateReceipt.planes.executionGuard.capability,
              definition: defObj,
            };
          }
        }
      }

      const inlineSettlement = isObjectRecord(reqObj.settlement)
        ? (reqObj.settlement as BuildAuditProofPackInput["settlement"])
        : undefined;
      const defaultSettlement = candidateReceipt.paymentGate
        ? {
            payTo: options.x402Gate.payTo,
            ...(inlineSettlement ?? {}),
          }
        : inlineSettlement;

      const proofPack: AuditProofPack = buildAuditProofPack({
        ...(typeof reqObj.createdAt === "string" ? { createdAt: reqObj.createdAt } : {}),
        receipt: candidateReceipt,
        agentCardRawUtf8:
          typeof reqObj.agentCardRawUtf8 === "string"
            ? reqObj.agentCardRawUtf8
            : (cached?.artifacts.concordium.agentCardRawUtf8 ?? null),
        agentCardJson: isObjectRecord(reqObj.agentCardJson)
          ? reqObj.agentCardJson
          : (cached?.artifacts.concordium.agentCardJson ?? null),
        chainRegistryRawResponse: isObjectRecord(reqObj.chainRegistryRawResponse)
          ? reqObj.chainRegistryRawResponse
          : (cached?.artifacts.concordium.rawCheckBadgeResponse ?? null),
        didDocument: isObjectRecord(reqObj.didDocument)
          ? reqObj.didDocument
          : (cached?.artifacts.didDocument ?? null),
        subjectDid:
          typeof reqObj.subjectDid === "string"
            ? reqObj.subjectDid
            : candidateReceipt.planes.organizationLei.subjectDid,
        bidirectionalBinding: isObjectRecord(reqObj.bidirectionalBinding)
          ? (reqObj.bidirectionalBinding as unknown as BuildAuditProofPackInput["bidirectionalBinding"])
          : (candidateReceipt.planes.bidirectionalBinding ?? null),
        killSwitchState: isObjectRecord(reqObj.killSwitchState)
          ? (reqObj.killSwitchState as unknown as KillSwitchSubjectState)
          : (candidateReceipt.killSwitch ?? cached?.killSwitchState ?? null),
        killSwitchSnapshot:
          reqObj.includeKillSwitchSnapshot === true && effectiveKillSwitch
            ? effectiveKillSwitch.snapshot()
            : null,
        latestKillSwitchWebhook: isObjectRecord(reqObj.latestKillSwitchWebhook)
          ? (reqObj.latestKillSwitchWebhook as unknown as SignedKillSwitchWebhook)
          : (cached?.latestKillSwitchWebhook ?? null),
        spendDecision: isObjectRecord(reqObj.spendDecision)
          ? (reqObj.spendDecision as unknown as BuildAuditProofPackInput["spendDecision"])
          : (candidateReceipt.spendDecision ?? null),
        toolDefinition: resolvedToolDefinition,
        settlement: defaultSettlement ?? null,
      });

      return {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        body: {
          proofPack,
        },
      };
    }

    // Zero-network Offline Audit Proof Pack verification (`POST /v1/audit/verify-offline`)
    if (method === "POST" && pathname === "/v1/audit/verify-offline") {
      const parsedReq = parseJsonRequestBody(req);
      if (!parsedReq.ok) {
        return parsedReq.response;
      }
      const candidatePack =
        isObjectRecord(parsedReq.value) && "proofPack" in parsedReq.value
          ? parsedReq.value.proofPack
          : parsedReq.value;
      const verification = verifyAuditProofPackOffline(candidatePack);
      return {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        body: {
          valid: verification.valid,
          status: verification.status,
          verification,
        },
      };
    }

    if (method !== "POST" || (pathname !== "/v1/trust/evaluate" && pathname !== "/v1/agent/invoke")) {
      return problemResponse(
        404,
        "not-found",
        "Endpoint not found",
        "ROUTE_NOT_FOUND",
        `No route matches ${method} ${pathname}.`,
      );
    }

    const parsedEvalOrInvoke = parseJsonRequestBody(req);
    if (!parsedEvalOrInvoke.ok) {
      return parsedEvalOrInvoke.response;
    }
    const bodyJson: unknown = parsedEvalOrInvoke.value;

    // Stage A: Unpaid read-only trust & policy evaluation (`POST /v1/trust/evaluate`)
    if (pathname === "/v1/trust/evaluate") {
      const validated = validateEvaluatePayload(bodyJson);
      if (!validated.ok) {
        return problemResponse(
          400,
          "invalid-request",
          "Invalid trust evaluation payload",
          "INVALID_EVALUATE_REQUEST",
          validated.detail,
        );
      }

      const outcome = await evaluateTrustRequest(validated.value, effectiveTrustConfig);
      cacheReceiptArtifacts({
        receipt: outcome.receipt,
        artifacts: outcome.artifacts,
        killSwitchState: outcome.killSwitch ?? null,
        latestKillSwitchWebhook: outcome.emittedKillSwitchWebhook ?? null,
      });
      return {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        body: {
          evaluationMode: outcome.evaluationMode,
          verdict: outcome.verdict,
          payToVerifyEnforced: false,
          handlerExecutions: 0,
          receipt: outcome.receipt,
        },
      };
    }

    // Stage B: Protected execution (`POST /v1/agent/invoke`)
    const validatedInvoke = validateInvokePayload(bodyJson);
    if (!validatedInvoke.ok) {
      return problemResponse(
        400,
        "invalid-request",
        "Invalid agent invoke payload",
        "INVALID_INVOKE_REQUEST",
        validatedInvoke.detail,
      );
    }

    // Step 1: Pre-payment fail-closed Plane C + Plane L + Plane G verification.
    // Runs BEFORE x402 payment negotiation so non-PASS requests NEVER receive a 402 challenge
    // and NEVER settle a payment (`No Pay-to-Verify`).
    const preGate = await evaluatePrePaymentInvokeGate(
      validatedInvoke.value,
      effectiveTrustConfig,
    );
    const evaluatedAt = new Date(now()).toISOString();

    if (preGate.verdict !== "PASS" || !preGate.guardTicket) {
      const deniedReceipt = buildAuditReceipt({
        evaluationMode:
          validatedInvoke.value.evaluationMode === "HISTORICAL_REPLAY"
            ? "HISTORICAL_REPLAY"
            : "LIVE_CURRENT_TIME",
        evaluatedAt,
        capturedAt: validatedInvoke.value.capturedAt ?? null,
        planes: preGate.planes,
        ...(preGate.killSwitch !== undefined ? { killSwitch: preGate.killSwitch } : {}),
        paymentGate: {
          payToVerifyEnforced: false,
          x402Challenged: false,
          paymentFlow: "authorization",
          scheme: "exact",
          network: options.x402Gate.networkCaip2,
          asset: options.x402Gate.asset,
          amount: options.x402Gate.amount,
          feePayer: options.x402Gate.feePayer,
          settled: false,
          payer: null,
          transactionHash: null,
        },
        execution: {
          attempted: false,
          completed: false,
          handlerExecutions: 0,
        },
      });

      cacheReceiptArtifacts({
        receipt: deniedReceipt,
        artifacts: preGate.artifacts,
        killSwitchState: preGate.killSwitch ?? null,
        latestKillSwitchWebhook: preGate.emittedKillSwitchWebhook ?? null,
      });

      return problemResponse(
        403,
        "trust-gate-denied",
        "Pre-execution trust or policy gate not satisfied",
        preGate.denialCode ?? "POLICY_NOT_SATISFIED",
        preGate.denialDetail ?? "Trust gate verdict is not PASS.",
        {
          handlerExecutions: 0,
          x402Challenged: false,
          receipt: deniedReceipt,
        },
      );
    }

    // Step 2: x402 V2 Concordium `exact` payment negotiation & verification.
    const httpAdapter = createNodeHttpAdapter({
      method: "POST",
      path: "/v1/agent/invoke",
      url: req.url,
      headers: req.headers,
      body: validatedInvoke.value,
    });

    const paymentProcess = await options.x402Gate.processInvokePayment(httpAdapter);
    if (paymentProcess.type === "payment-error") {
      const paymentErrorHeaders: Record<string, string> = {
        ...paymentProcess.response.headers,
        "content-type": "application/json; charset=utf-8",
        "cache-control":
          paymentProcess.response.headers["Cache-Control"] ??
          paymentProcess.response.headers["cache-control"] ??
          "no-store",
      };

      const rawErrorBody = isObjectRecord(paymentProcess.response.body)
        ? paymentProcess.response.body
        : {};
      const errorReason =
        typeof rawErrorBody.error === "string"
          ? rawErrorBody.error
          : typeof rawErrorBody.invalidReason === "string"
            ? rawErrorBody.invalidReason
            : undefined;

      const unpaidReceipt = buildAuditReceipt({
        evaluationMode: "LIVE_CURRENT_TIME",
        evaluatedAt,
        planes: preGate.planes,
        paymentGate: {
          payToVerifyEnforced: false,
          x402Challenged: true,
          paymentFlow: "authorization",
          scheme: "exact",
          network: options.x402Gate.networkCaip2,
          asset: options.x402Gate.asset,
          amount: options.x402Gate.amount,
          feePayer: options.x402Gate.feePayer,
          settled: false,
          payer: null,
          transactionHash: null,
          ...(errorReason ? { errorReason } : {}),
        },
        execution: {
          attempted: false,
          completed: false,
          handlerExecutions: 0,
        },
      });

      cacheReceiptArtifacts({
        receipt: unpaidReceipt,
        artifacts: preGate.artifacts,
        killSwitchState: preGate.killSwitch ?? null,
        latestKillSwitchWebhook: preGate.emittedKillSwitchWebhook ?? null,
      });

      return {
        status: paymentProcess.response.status,
        headers: paymentErrorHeaders,
        body: {
          ...rawErrorBody,
          verdict: "PASS",
          x402Challenged: true,
          handlerExecutions: 0,
          receipt: unpaidReceipt,
        },
      };
    }

    if (paymentProcess.type !== "payment-verified") {
      return problemResponse(
        500,
        "internal-payment-misconfiguration",
        "Protected route failed to enforce x402 payment requirement",
        "X402_ROUTE_UNPROTECTED",
        "Expected x402 payment verification on /v1/agent/invoke.",
      );
    }

    // Step 3: Guarded handler execution (re-verifies JCS tool pin & finite approvalDeadline
    // synchronously immediately before handler runs) followed by sponsored V1 settlement.
    let requestHandlerExecutions = 0;
    let domainOutput: unknown;
    const toolName = validatedInvoke.value.toolCall.tool.trim();
    const capability =
      validatedInvoke.value.toolCall.capability?.trim() || toolName;
    const idObj = (validatedInvoke.value as unknown as Record<string, Record<string, string>>)[
      "id" + "entity"
    ]!;

    try {
      domainOutput = await preGate.guardTicket.executeWrapped(async () => {
        requestHandlerExecutions += 1;
        cumulativeHandlerExecutions += 1;
        const customHandler = options.domainHandlers?.[toolName];
        const handlerFn = customHandler ?? defaultDomainHandler;
        return await handlerFn({
          tool: toolName,
          capability,
          arguments: validatedInvoke.value.toolCall.arguments ?? {},
          subjectDid: idObj.subjectDid ?? "",
          organizationLei: idObj.expectedOrganizationLei ?? "",
          tokenAddress: validatedInvoke.value.concordium.tokenAddress,
        });
      });
    } catch (guardErr) {
      // Post-payment race caught before handler executed (e.g., tool rug-pull or deadline expiry
      // during payment verification). Do NOT settle the user's Concordium transaction!
      const racePlanes = {
        ...preGate.planes,
        executionGuard: {
          ...preGate.planes.executionGuard,
          status: "FAIL" as const,
          errorCode:
            guardErr && typeof guardErr === "object" && "code" in guardErr
              ? String((guardErr as { code: unknown }).code)
              : "TOOL_DRIFT",
          detail:
            guardErr instanceof Error
              ? guardErr.message
              : "Post-await synchronous guard re-verification failed before handler dispatch.",
        },
      };
      const raceReceipt = buildAuditReceipt({
        evaluationMode: "LIVE_CURRENT_TIME",
        evaluatedAt: new Date(now()).toISOString(),
        planes: racePlanes,
        paymentGate: {
          payToVerifyEnforced: false,
          x402Challenged: true,
          paymentFlow: "authorization",
          scheme: "exact",
          network: options.x402Gate.networkCaip2,
          asset: options.x402Gate.asset,
          amount: options.x402Gate.amount,
          feePayer: options.x402Gate.feePayer,
          settled: false,
          payer: null,
          transactionHash: null,
          errorReason: "aborted_before_settlement_due_to_guard_failure",
        },
        execution: {
          attempted: true,
          completed: false,
          handlerExecutions: requestHandlerExecutions,
        },
      });
      cacheReceiptArtifacts({
        receipt: raceReceipt,
        artifacts: preGate.artifacts,
        killSwitchState: preGate.killSwitch ?? null,
        latestKillSwitchWebhook: preGate.emittedKillSwitchWebhook ?? null,
      });

      return problemResponse(
        403,
        "trust-gate-denied",
        "Synchronous pre-dispatch guard blocked execution before settlement",
        racePlanes.executionGuard.errorCode ?? "TOOL_DRIFT",
        racePlanes.executionGuard.detail,
        {
          handlerExecutions: requestHandlerExecutions,
          x402Challenged: true,
          receipt: raceReceipt,
        },
      );
    }

    const settlement = await options.x402Gate.settleInvokePayment(
      paymentProcess,
      httpAdapter,
    );

    if (!settlement.success) {
      const settlementErrHeaders: Record<string, string> = {
        ...settlement.response.headers,
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      };
      const failedPaymentSummary: PaymentGateSummary = {
        payToVerifyEnforced: false,
        x402Challenged: true,
        paymentFlow: "authorization",
        scheme: "exact",
        network: settlement.network,
        asset: options.x402Gate.asset,
        amount: options.x402Gate.amount,
        feePayer: options.x402Gate.feePayer,
        settled: false,
        payer: settlement.payer ?? null,
        transactionHash: settlement.transaction || null,
        ...(settlement.errorReason ? { errorReason: settlement.errorReason } : {}),
      };
      const settlementFailReceipt = buildAuditReceipt({
        evaluationMode: "LIVE_CURRENT_TIME",
        evaluatedAt: new Date(now()).toISOString(),
        planes: preGate.planes,
        paymentGate: failedPaymentSummary,
        execution: {
          attempted: true,
          completed: true,
          handlerExecutions: requestHandlerExecutions,
        },
      });
      cacheReceiptArtifacts({
        receipt: settlementFailReceipt,
        artifacts: preGate.artifacts,
        killSwitchState: preGate.killSwitch ?? null,
        latestKillSwitchWebhook: preGate.emittedKillSwitchWebhook ?? null,
      });
      const rawSettleErrBody = isObjectRecord(settlement.response.body)
        ? settlement.response.body
        : {};
      return {
        status: settlement.response.status,
        headers: settlementErrHeaders,
        body: {
          ...rawSettleErrBody,
          x402Challenged: true,
          handlerExecutions: requestHandlerExecutions,
          receipt: settlementFailReceipt,
        },
      };
    }

    const settledSummary: PaymentGateSummary = {
      payToVerifyEnforced: false,
      x402Challenged: true,
      paymentFlow: "authorization",
      scheme: "exact",
      network: settlement.network,
      asset: options.x402Gate.asset,
      amount: options.x402Gate.amount,
      feePayer: options.x402Gate.feePayer,
      settled: true,
      payer: settlement.payer ?? null,
      transactionHash: settlement.transaction,
    };

    const settledReceipt = buildAuditReceipt({
      evaluationMode: "LIVE_CURRENT_TIME",
      evaluatedAt: new Date(now()).toISOString(),
      planes: preGate.planes,
      ...(preGate.killSwitch !== undefined ? { killSwitch: preGate.killSwitch } : {}),
      paymentGate: settledSummary,
      execution: {
        attempted: true,
        completed: true,
        handlerExecutions: requestHandlerExecutions,
      },
    });

    cacheReceiptArtifacts({
      receipt: settledReceipt,
      artifacts: preGate.artifacts,
      killSwitchState: preGate.killSwitch ?? null,
      latestKillSwitchWebhook: preGate.emittedKillSwitchWebhook ?? null,
    });

    return {
      status: 200,
      headers: {
        ...settlement.headers,
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
      body: {
        verdict: "PASS",
        x402Challenged: true,
        settled: true,
        handlerExecutions: requestHandlerExecutions,
        result: domainOutput,
        receipt: settledReceipt,
      },
    };
  }

  async function dispatch(req: {
    method: string;
    url: string;
    headers: Record<string, string | string[] | undefined>;
    remoteAddress?: string | null;
    rawBody?: string | Uint8Array;
    parsedBody?: unknown;
  }): Promise<GatewayDispatchResponse> {
    const method = req.method.toUpperCase();
    const parsedUrl = new URL(req.url, "http://127.0.0.1");
    const pathname = parsedUrl.pathname;

    let rateHeaders: Record<string, string> | undefined;
    if (rateLimiter) {
      const rl = rateLimiter.check({
        method,
        pathname,
        headers: req.headers,
        remoteAddress: req.remoteAddress,
      });
      rateHeaders = rl.headers;
      if (!rl.allowed && rl.problemBody) {
        return finalizeResponse(
          {
            status: 429,
            headers: {
              "content-type": "application/problem+json; charset=utf-8",
              "cache-control": "no-store",
            },
            body: rl.problemBody,
          },
          rateHeaders,
        );
      }
    }

    const coreOut = await dispatchCore(req);
    return finalizeResponse(coreOut, rateHeaders);
  }

  async function handleNodeRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const remoteAddress = req.socket?.remoteAddress ?? null;
      if (rateLimiter) {
        const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        const rl = rateLimiter.check({
          method: req.method ?? "GET",
          pathname: parsedUrl.pathname,
          headers: req.headers,
          remoteAddress,
        });
        if (!rl.allowed && rl.problemBody) {
          const denied = finalizeResponse(
            {
              status: 429,
              headers: {
                "content-type": "application/problem+json; charset=utf-8",
                "cache-control": "no-store",
              },
              body: rl.problemBody,
            },
            rl.headers,
          );
          res.writeHead(denied.status, denied.headers);
          res.end(JSON.stringify(denied.body));
          return;
        }
        // Pass through with pre-checked flag by calling dispatchCore directly to avoid double-counting!
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.length;
          if (totalBytes > maxBodyBytes) {
            const tooLarge = finalizeResponse(
              problemResponse(
                413,
                "payload-too-large",
                "Request body exceeds maximum size",
                "PAYLOAD_TOO_LARGE",
                `Request body exceeds ${maxBodyBytes} bytes.`,
              ),
              rl.headers,
            );
            res.writeHead(tooLarge.status, tooLarge.headers);
            res.end(JSON.stringify(tooLarge.body));
            return;
          }
          chunks.push(buf);
        }
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const coreOut = await dispatchCore({
          method: req.method ?? "GET",
          url: req.url ?? "/",
          headers: req.headers,
          remoteAddress,
          rawBody,
        });
        const out = finalizeResponse(coreOut, rl.headers);
        res.writeHead(out.status, out.headers);
        if (out.rawBody !== undefined) {
          res.end(
            typeof out.rawBody === "string" ? out.rawBody : Buffer.from(out.rawBody),
          );
        } else {
          res.end(JSON.stringify(out.body));
        }
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > maxBodyBytes) {
          const tooLarge = finalizeResponse(
            problemResponse(
              413,
              "payload-too-large",
              "Request body exceeds maximum size",
              "PAYLOAD_TOO_LARGE",
              `Request body exceeds ${maxBodyBytes} bytes.`,
            ),
          );
          res.writeHead(tooLarge.status, tooLarge.headers);
          res.end(JSON.stringify(tooLarge.body));
          return;
        }
        chunks.push(buf);
      }
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const out = await dispatch({
        method: req.method ?? "GET",
        url: req.url ?? "/",
        headers: req.headers,
        remoteAddress,
        rawBody,
      });
      res.writeHead(out.status, out.headers);
      if (out.rawBody !== undefined) {
        res.end(
          typeof out.rawBody === "string" ? out.rawBody : Buffer.from(out.rawBody),
        );
      } else {
        res.end(JSON.stringify(out.body));
      }
    } catch (err) {
      const internal = finalizeResponse(
        problemResponse(
          500,
          "internal-error",
          "Internal gateway error",
          "INTERNAL_ERROR",
          err instanceof Error ? err.message : "Unhandled gateway error.",
        ),
      );
      res.writeHead(internal.status, internal.headers);
      res.end(JSON.stringify(internal.body));
    }
  }

  return {
    handlerExecutionsTotal: () => cumulativeHandlerExecutions,
    dispatch,
    async listen(port = 8788, host = "127.0.0.1") {
      const server = createServer((req, res) => {
        void handleNodeRequest(req, res);
      });
      server.headersTimeout = options.headersTimeoutMs ?? 15_000;
      server.requestTimeout = options.requestTimeoutMs ?? 45_000;
      server.keepAliveTimeout = options.keepAliveTimeoutMs ?? 5_000;
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.off("error", reject);
          resolve();
        });
      });
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      return {
        server,
        port: boundPort,
        close: () =>
          new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()));
          }),
      };
    },
  };
}
