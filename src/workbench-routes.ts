import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  KILL_SWITCH_REASON_CODES,
  type KillSwitchReasonCode,
} from "./kill-switch.js";
import { PUBLIC_LEI_CREDENTIALS } from "./public-lei-fixtures.js";
import type { CustomGatewayRouteContext, CustomGatewayRouteHandler, GatewayDispatchResponse } from "./server.js";
import type { EvaluationMode } from "./types.js";
import { SCENARIO_VECTORS } from "./vectors.js";
import {
  WORKBENCH_BINDING_PRESETS,
  WORKBENCH_SPEND_ASSETS,
  WORKBENCH_TAMPER_MODES,
  WorkbenchSandboxManager,
  type ApprovalScopePreset,
  type InvokeTransportMode,
  type WorkbenchBindingPreset,
  type WorkbenchPayToAllowlistMode,
  type WorkbenchSpendAsset,
  type WorkbenchTamperSimulation,
} from "./workbench-sandbox.js";
import { renderShowcaseHomeHtml } from "./showcase-ui.js";
import { renderVerificationWorkbenchHtml } from "./workbench-ui.js";

const ALLOWED_FONT_FILES = new Set([
  "geist-sans-latin.woff2",
  "geist-mono-latin.woff2",
  "instrument-serif-latin.woff2",
  "instrument-serif-italic-latin.woff2",
]);

const LIVE_TESTNET_PROOF_PACK_FILE = "live-testnet-proof-pack.json";

function resolveAssetsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "assets");
}

function resolveFontsDir(explicitDir?: string): string {
  if (explicitDir) {
    return resolve(explicitDir);
  }
  return join(resolveAssetsDir(), "fonts");
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseJsonBody(ctx: CustomGatewayRouteContext): {
  ok: true;
  body: Record<string, unknown>;
} | {
  ok: false;
  detail: string;
} {
  if (ctx.parsedBody !== undefined) {
    if (!isObjectRecord(ctx.parsedBody)) {
      return { ok: false, detail: "Request body must be a JSON object." };
    }
    return { ok: true, body: ctx.parsedBody };
  }
  const raw =
    typeof ctx.rawBody === "string"
      ? ctx.rawBody
      : ctx.rawBody instanceof Uint8Array
        ? Buffer.from(ctx.rawBody).toString("utf8")
        : "";
  if (!raw.trim()) {
    return { ok: true, body: {} };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isObjectRecord(parsed)) {
      return { ok: false, detail: "Request body must be a JSON object." };
    }
    return { ok: true, body: parsed };
  } catch {
    return { ok: false, detail: "Malformed JSON request body." };
  }
}

function extractSessionId(
  ctx: CustomGatewayRouteContext,
  body?: Record<string, unknown>,
): string | null {
  if (body && typeof body.sessionId === "string" && body.sessionId.trim()) {
    return body.sessionId.trim();
  }
  const headerVal = ctx.headers["x-workbench-session"];
  if (typeof headerVal === "string" && headerVal.trim()) {
    return headerVal.trim();
  }
  const queryVal = ctx.searchParams.get("sessionId");
  if (queryVal && queryVal.trim()) {
    return queryVal.trim();
  }
  return null;
}

function jsonResponse(status: number, body: unknown): GatewayDispatchResponse {
  return {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
    body,
  };
}

function workbenchProblem(
  status: number,
  code: string,
  detail: string,
): GatewayDispatchResponse {
  return {
    status,
    headers: {
      "content-type": "application/problem+json; charset=utf-8",
      "cache-control": "no-store",
    },
    body: {
      type: "https://concordium.did.is/problems/workbench-request",
      title: "Invalid Workbench Request",
      status,
      code,
      detail,
      handlerExecutions: 0,
      x402Challenged: false,
    },
  };
}

export interface WorkbenchRouteHandlerOptions {
  sandboxManager?: WorkbenchSandboxManager;
  fontsDir?: string;
  gatewayTitle?: string;
  didisBaseUrl?: string;
  networkCaip2?: string;
  operatorRootDid?: string;
}

export function createWorkbenchRouteHandler(
  options?: WorkbenchRouteHandlerOptions,
): CustomGatewayRouteHandler {
  const manager = options?.sandboxManager ?? new WorkbenchSandboxManager();
  const fontsDir = resolveFontsDir(options?.fontsDir);
  const assetsDir = resolveAssetsDir();
  const fontCache = new Map<string, Uint8Array>();
  let liveProofPackCache: Uint8Array | null = null;

  return async function handleWorkbenchRoute(
    ctx: CustomGatewayRouteContext,
  ): Promise<GatewayDispatchResponse | null> {
    const { method, pathname } = ctx;

    if (method === "GET" && pathname === "/") {
      const html = renderShowcaseHomeHtml({
        gatewayTitle:
          options?.gatewayTitle ?? "Concordium × DID.is Trusted Agent Gateway",
        didisBaseUrl: options?.didisBaseUrl ?? "https://did.is/api",
        networkCaip2: options?.networkCaip2 ?? "ccd:4221332d34e1694168c2a0c0b3fd0f27",
        operatorRootDid: options?.operatorRootDid ?? "did:web:did.is",
      });
      return {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
        body: null,
        rawBody: html,
      };
    }

    if (method === "GET" && pathname === "/workbench") {
      const html = renderVerificationWorkbenchHtml({
        gatewayTitle:
          options?.gatewayTitle ?? "Concordium × DID.is Verification Workbench",
        didisBaseUrl: options?.didisBaseUrl ?? "https://did.is/api",
        networkCaip2: options?.networkCaip2 ?? "ccd:4221332d34e1694168c2a0c0b3fd0f27",
        operatorRootDid: options?.operatorRootDid ?? "did:web:did.is",
      });
      return {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
        body: null,
        rawBody: html,
      };
    }

    if (method === "GET" && pathname === "/favicon.ico") {
      return {
        status: 204,
        headers: {
          "cache-control": "public, max-age=86400",
        },
        body: null,
        rawBody: "",
      };
    }

    if (
      method === "GET" &&
      (pathname === "/assets/live-testnet-proof-pack.json" ||
        pathname === "/v1/workbench/live-proof-pack")
    ) {
      if (!liveProofPackCache) {
        try {
          const buf = await readFile(join(assetsDir, LIVE_TESTNET_PROOF_PACK_FILE));
          liveProofPackCache = new Uint8Array(buf);
        } catch {
          return workbenchProblem(
            404,
            "PROOF_PACK_NOT_FOUND",
            "Live Testnet proof pack artifact could not be loaded.",
          );
        }
      }
      return {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": `inline; filename="${LIVE_TESTNET_PROOF_PACK_FILE}"`,
          "cache-control": "public, max-age=300",
          "x-content-type-options": "nosniff",
        },
        body: null,
        rawBody: liveProofPackCache,
      };
    }

    if (method === "GET" && pathname.startsWith("/assets/fonts/")) {
      const fileName = pathname.slice("/assets/fonts/".length);
      if (!ALLOWED_FONT_FILES.has(fileName)) {
        return workbenchProblem(404, "FONT_NOT_FOUND", `Unknown font asset '${fileName}'.`);
      }
      let bytes = fontCache.get(fileName);
      if (!bytes) {
        try {
          const buf = await readFile(join(fontsDir, fileName));
          bytes = new Uint8Array(buf);
          fontCache.set(fileName, bytes);
        } catch {
          return workbenchProblem(
            404,
            "FONT_NOT_FOUND",
            `Font file '${fileName}' could not be loaded.`,
          );
        }
      }
      return {
        status: 200,
        headers: {
          "content-type": "font/woff2",
          "cache-control": "public, max-age=31536000, immutable",
          "x-content-type-options": "nosniff",
        },
        body: null,
        rawBody: bytes,
      };
    }

    if (method === "GET" && pathname === "/v1/workbench/session") {
      const sessionId = extractSessionId(ctx);
      const snapshot = await manager.hydrateSessionSnapshot(sessionId);
      return jsonResponse(200, {
        session: snapshot,
        vectors: SCENARIO_VECTORS,
      });
    }

    if (method === "POST" && pathname === "/v1/workbench/reset") {
      const parsed = parseJsonBody(ctx);
      if (!parsed.ok) {
        return workbenchProblem(400, "INVALID_WORKBENCH_BODY", parsed.detail);
      }
      const sessionId = extractSessionId(ctx, parsed.body);
      const resetSnap = manager.resetSession(sessionId);
      const hydrated = await manager.hydrateSessionSnapshot(resetSnap.sessionId);
      return jsonResponse(200, { session: hydrated });
    }

    if (method === "POST" && pathname === "/v1/workbench/approval") {
      const parsed = parseJsonBody(ctx);
      if (!parsed.ok) {
        return workbenchProblem(400, "INVALID_WORKBENCH_BODY", parsed.detail);
      }
      const scopeRaw = parsed.body.scope;
      if (scopeRaw !== "none" && scopeRaw !== "read_only" && scopeRaw !== "fx_quote") {
        return workbenchProblem(
          400,
          "INVALID_APPROVAL_SCOPE",
          "scope must be 'none', 'read_only', or 'fx_quote'.",
        );
      }
      const durationSeconds =
        typeof parsed.body.durationSeconds === "number" &&
        Number.isFinite(parsed.body.durationSeconds)
          ? parsed.body.durationSeconds
          : undefined;
      const sessionId = extractSessionId(ctx, parsed.body);
      const snapshot = manager.configureApproval({
        sessionId,
        scope: scopeRaw as ApprovalScopePreset,
        durationSeconds,
      });
      return jsonResponse(200, { session: snapshot });
    }

    if (method === "POST" && pathname === "/v1/workbench/evaluate") {
      const parsed = parseJsonBody(ctx);
      if (!parsed.ok) {
        return workbenchProblem(400, "INVALID_WORKBENCH_BODY", parsed.detail);
      }
      const evaluationMode: EvaluationMode =
        parsed.body.evaluationMode === "HISTORICAL_REPLAY"
          ? "HISTORICAL_REPLAY"
          : "LIVE_CURRENT_TIME";
      const includeToolCheck = Boolean(parsed.body.includeToolCheck);
      const rawPreset = parsed.body.leiPreset;
      const leiPreset =
        typeof rawPreset === "string" &&
        Object.prototype.hasOwnProperty.call(PUBLIC_LEI_CREDENTIALS, rawPreset)
          ? (rawPreset as keyof typeof PUBLIC_LEI_CREDENTIALS)
          : "lei-confirmed";
      const sessionId = extractSessionId(ctx, parsed.body);
      const report = await manager.runGuidedEvaluate({
        sessionId,
        evaluationMode,
        includeToolCheck,
        leiPreset,
      });
      return jsonResponse(200, report);
    }

    if (method === "POST" && pathname === "/v1/workbench/invoke") {
      const parsed = parseJsonBody(ctx);
      if (!parsed.ok) {
        return workbenchProblem(400, "INVALID_WORKBENCH_BODY", parsed.detail);
      }
      const evaluationMode: EvaluationMode =
        parsed.body.evaluationMode === "HISTORICAL_REPLAY"
          ? "HISTORICAL_REPLAY"
          : "LIVE_CURRENT_TIME";
      const rawTransport = parsed.body.transportMode;
      const transportMode: InvokeTransportMode =
        rawTransport === "unpaid_probe" ||
        rawTransport === "preattached_payment" ||
        rawTransport === "expired_sponsored_tx"
          ? rawTransport
          : "buyer_auto_x402";
      const rawPreset = parsed.body.leiPreset;
      const leiPreset =
        typeof rawPreset === "string" &&
        Object.prototype.hasOwnProperty.call(PUBLIC_LEI_CREDENTIALS, rawPreset)
          ? (rawPreset as keyof typeof PUBLIC_LEI_CREDENTIALS)
          : "lei-confirmed";
      const rawDrift = parsed.body.toolDrift;
      const toolDrift: "clean" | "static_drift" | "toctou_rugpull" =
        rawDrift === "static_drift" || rawDrift === "toctou_rugpull"
          ? rawDrift
          : "clean";
      const pair =
        typeof parsed.body.pair === "string" && parsed.body.pair.trim()
          ? parsed.body.pair.trim()
          : "EUR/USD";
      const notionalUsd =
        typeof parsed.body.notionalUsd === "number" &&
        Number.isFinite(parsed.body.notionalUsd)
          ? parsed.body.notionalUsd
          : 250_000;
      const tamperCard = parsed.body.tamperCard === true;
      const sessionId = extractSessionId(ctx, parsed.body);

      const report = await manager.runGuidedInvoke({
        sessionId,
        evaluationMode,
        transportMode,
        pair,
        notionalUsd,
        leiPreset,
        tamperCard,
        toolDrift,
      });
      return jsonResponse(200, report);
    }

    if (method === "POST" && pathname === "/v1/workbench/vector") {
      const parsed = parseJsonBody(ctx);
      if (!parsed.ok) {
        return workbenchProblem(400, "INVALID_WORKBENCH_BODY", parsed.detail);
      }
      const vectorId = typeof parsed.body.vectorId === "string" ? parsed.body.vectorId.trim() : "";
      if (!SCENARIO_VECTORS.some((v) => v.id === vectorId)) {
        return workbenchProblem(
          400,
          "UNKNOWN_VECTOR_ID",
          `Unknown scenario vector '${vectorId}'. Expected V01–V12.`,
        );
      }
      const sessionId = extractSessionId(ctx, parsed.body);
      const report = await manager.runVectorPreset({
        sessionId,
        vectorId,
      });
      return jsonResponse(200, report);
    }

    if (method === "POST" && pathname === "/v1/workbench/killswitch") {
      const parsed = parseJsonBody(ctx);
      if (!parsed.ok) {
        return workbenchProblem(400, "INVALID_WORKBENCH_BODY", parsed.detail);
      }
      const actionRaw = parsed.body.action;
      if (actionRaw !== "TRIP" && actionRaw !== "CLEAR") {
        return workbenchProblem(
          400,
          "INVALID_KILLSWITCH_ACTION",
          "action must be 'TRIP' or 'CLEAR'.",
        );
      }
      let reasonCode: KillSwitchReasonCode | undefined;
      if (parsed.body.reasonCode !== undefined) {
        if (
          typeof parsed.body.reasonCode !== "string" ||
          !(KILL_SWITCH_REASON_CODES as readonly string[]).includes(parsed.body.reasonCode)
        ) {
          return workbenchProblem(
            400,
            "INVALID_KILLSWITCH_REASON",
            `reasonCode must be one of: ${KILL_SWITCH_REASON_CODES.join(", ")}.`,
          );
        }
        reasonCode = parsed.body.reasonCode as KillSwitchReasonCode;
      }
      const targetKey =
        typeof parsed.body.targetKey === "string" && parsed.body.targetKey.trim().length > 0
          ? parsed.body.targetKey.trim()
          : undefined;
      const detail =
        typeof parsed.body.detail === "string" && parsed.body.detail.trim().length > 0
          ? parsed.body.detail.trim()
          : undefined;
      const sessionId = extractSessionId(ctx, parsed.body);
      const report = await manager.triggerKillSwitchEvent({
        sessionId,
        action: actionRaw,
        ...(reasonCode ? { reasonCode } : {}),
        ...(targetKey ? { targetKey } : {}),
        ...(detail ? { detail } : {}),
      });
      return jsonResponse(200, report);
    }

    if (method === "POST" && pathname === "/v1/workbench/spend-policy") {
      const parsed = parseJsonBody(ctx);
      if (!parsed.ok) {
        return workbenchProblem(400, "INVALID_WORKBENCH_BODY", parsed.detail);
      }
      let asset: WorkbenchSpendAsset | undefined;
      if (parsed.body.asset !== undefined) {
        if (typeof parsed.body.asset !== "string") {
          return workbenchProblem(
            400,
            "INVALID_SPEND_ASSET",
            "asset must be 'CCD', 'USDR', or 'EURR'.",
          );
        }
        const upper = parsed.body.asset.trim().toUpperCase();
        if (!(WORKBENCH_SPEND_ASSETS as readonly string[]).includes(upper)) {
          return workbenchProblem(
            400,
            "INVALID_SPEND_ASSET",
            `Unsupported asset '${parsed.body.asset}'. Expected CCD, USDR, or EURR.`,
          );
        }
        asset = upper as WorkbenchSpendAsset;
      }
      let payToAllowlistMode: WorkbenchPayToAllowlistMode | undefined;
      if (parsed.body.payToAllowlistMode !== undefined) {
        if (
          parsed.body.payToAllowlistMode !== "allow_sandbox" &&
          parsed.body.payToAllowlistMode !== "block_sandbox"
        ) {
          return workbenchProblem(
            400,
            "INVALID_PAYTO_MODE",
            "payToAllowlistMode must be 'allow_sandbox' or 'block_sandbox'.",
          );
        }
        payToAllowlistMode = parsed.body.payToAllowlistMode;
      }
      let allowedPayToAccounts: string[] | undefined;
      if (parsed.body.allowedPayToAccounts !== undefined) {
        if (
          !Array.isArray(parsed.body.allowedPayToAccounts) ||
          !parsed.body.allowedPayToAccounts.every((x) => typeof x === "string")
        ) {
          return workbenchProblem(
            400,
            "INVALID_SPEND_POLICY",
            "allowedPayToAccounts must be an array of strings.",
          );
        }
        allowedPayToAccounts = parsed.body.allowedPayToAccounts;
      }

      const pickStringOrNumber = (val: unknown): string | number | undefined =>
        typeof val === "string" || typeof val === "number" ? val : undefined;

      const sessionId = extractSessionId(ctx, parsed.body);
      try {
        const report = manager.configureSpendPolicy({
          sessionId,
          ...(asset ? { asset } : {}),
          ...(parsed.body.requestedAmount !== undefined
            ? { requestedAmount: pickStringOrNumber(parsed.body.requestedAmount) }
            : {}),
          ...(typeof parsed.body.requestedAmountAtomic === "string"
            ? { requestedAmountAtomic: parsed.body.requestedAmountAtomic }
            : {}),
          ...(parsed.body.maxPerTx !== undefined
            ? { maxPerTx: pickStringOrNumber(parsed.body.maxPerTx) }
            : {}),
          ...(typeof parsed.body.maxPerTxAtomic === "string"
            ? { maxPerTxAtomic: parsed.body.maxPerTxAtomic }
            : {}),
          ...(parsed.body.maxDaily !== undefined
            ? { maxDaily: pickStringOrNumber(parsed.body.maxDaily) }
            : {}),
          ...(typeof parsed.body.maxDailyAtomic === "string"
            ? { maxDailyAtomic: parsed.body.maxDailyAtomic }
            : {}),
          ...(parsed.body.payTo === null || typeof parsed.body.payTo === "string"
            ? { payTo: parsed.body.payTo }
            : {}),
          ...(payToAllowlistMode ? { payToAllowlistMode } : {}),
          ...(allowedPayToAccounts ? { allowedPayToAccounts } : {}),
          ...(parsed.body.resetLedger === true ? { resetLedger: true } : {}),
        });
        return jsonResponse(200, report);
      } catch (err) {
        return workbenchProblem(
          400,
          "INVALID_SPEND_POLICY",
          err instanceof Error ? err.message : "Invalid spend policy configuration.",
        );
      }
    }

    if (method === "POST" && pathname === "/v1/workbench/binding") {
      const parsed = parseJsonBody(ctx);
      if (!parsed.ok) {
        return workbenchProblem(400, "INVALID_WORKBENCH_BODY", parsed.detail);
      }
      let preset: WorkbenchBindingPreset | undefined;
      if (parsed.body.preset !== undefined) {
        if (
          typeof parsed.body.preset !== "string" ||
          !(WORKBENCH_BINDING_PRESETS as readonly string[]).includes(parsed.body.preset)
        ) {
          return workbenchProblem(
            400,
            "INVALID_BINDING_PRESET",
            `preset must be one of: ${WORKBENCH_BINDING_PRESETS.join(", ")}.`,
          );
        }
        preset = parsed.body.preset as WorkbenchBindingPreset;
      }
      const sessionId = extractSessionId(ctx, parsed.body);
      const report = await manager.evaluateBindingPreset({
        sessionId,
        ...(preset ? { preset } : {}),
      });
      return jsonResponse(200, report);
    }

    if (method === "POST" && pathname === "/v1/workbench/proof-pack") {
      const parsed = parseJsonBody(ctx);
      if (!parsed.ok) {
        return workbenchProblem(400, "INVALID_WORKBENCH_BODY", parsed.detail);
      }
      let tamperSimulation: WorkbenchTamperSimulation = "none";
      if (parsed.body.tamperSimulation !== undefined) {
        if (
          typeof parsed.body.tamperSimulation !== "string" ||
          !(WORKBENCH_TAMPER_MODES as readonly string[]).includes(parsed.body.tamperSimulation)
        ) {
          return workbenchProblem(
            400,
            "INVALID_TAMPER_SIMULATION",
            `tamperSimulation must be one of: ${WORKBENCH_TAMPER_MODES.join(", ")}.`,
          );
        }
        tamperSimulation = parsed.body.tamperSimulation as WorkbenchTamperSimulation;
      }
      const sessionId = extractSessionId(ctx, parsed.body);
      const report = await manager.buildAndVerifyProofPack({
        sessionId,
        tamperSimulation,
      });
      return jsonResponse(200, report);
    }

    return null;
  };
}
