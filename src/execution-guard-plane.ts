import { createHash } from "node:crypto";
import {
  canonicalJson,
  createDidisGuard,
  DidisGuardError,
  type DidisClient,
  type GuardCallOptions,
} from "@didis/client";
import type {
  EvaluationMode,
  ExecutionGuardPlaneResult,
  ToolCallInput,
} from "./types.js";

export type GuardToolDefinition = Record<string, unknown>;
export type ToolDefinitionProvider = NonNullable<GuardCallOptions["definition"]>;

export interface ExecutionGuardPlaneOptions {
  client: Pick<DidisClient, "verifyTool" | "evaluatePolicy">;
  agentDid: string;
  operatorRootDid: string;
  pins: Record<string, string>;
  definitions: Record<string, ToolDefinitionProvider>;
  nowMs?: () => number;
}

export interface PreparedExecutionTicket {
  planeResult: ExecutionGuardPlaneResult;
  /**
   * Executes the wrapped domain handler ONLY after synchronous post-await
   * RFC 8785 JCS tool definition re-verification and finite `approvalDeadline`
   * freshness verification inside `createDidisGuard().wrap(...)`.
   */
  executeWrapped: <T>(handler: () => Promise<T> | T) => Promise<T>;
}

function computeCanonicalSha256Hex(value: unknown): string {
  const canonical = canonicalJson(value);
  return createHash("sha256").update(Buffer.from(canonical, "utf8")).digest("hex");
}

function parseFiniteIsoUtcDeadline(deadlineIso: string): number | null {
  if (typeof deadlineIso !== "string" || deadlineIso.trim().length === 0) {
    return null;
  }
  const trimmed = deadlineIso.trim();
  // Require explicit timezone offset or Z so local-clock ambiguity is impossible.
  if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(trimmed)) {
    return null;
  }
  const epochMs = Date.parse(trimmed);
  return Number.isFinite(epochMs) ? epochMs : null;
}

async function inspectCurrentDefinitionSha256(
  provider: ToolDefinitionProvider | undefined,
): Promise<string | null> {
  if (!provider) return null;
  try {
    const def = typeof provider === "function" ? await provider() : provider;
    if (!def || typeof def !== "object") return null;
    return computeCanonicalSha256Hex(def);
  } catch {
    return null;
  }
}

/**
 * Evaluates Plane G (Pinned MCP/Agent Tool Definition + DID.is Delegation + Finite Lease)
 * and returns a `PreparedExecutionTicket` backed by `@didis/client`'s `createDidisGuard`.
 */
export async function prepareExecutionGuardPlane(
  toolCall: ToolCallInput | undefined,
  evaluationMode: EvaluationMode,
  options: ExecutionGuardPlaneOptions,
): Promise<PreparedExecutionTicket> {
  const now = options.nowMs ?? (() => Date.now());

  if (!toolCall) {
    const skipResult: ExecutionGuardPlaneResult = {
      status: "SKIP",
      operatorRootDid: options.operatorRootDid,
      tool: null,
      capability: null,
      pinnedDefinitionSha256: null,
      observedDefinitionSha256: null,
      approvalDeadline: null,
      delegationDecision: "NOT_EVALUATED",
      detail: "No toolCall supplied; execution guard plane skipped for read-only evaluation.",
    };
    return {
      planeResult: skipResult,
      async executeWrapped() {
        throw new Error("Cannot execute handler when toolCall was not evaluated.");
      },
    };
  }

  const toolName = typeof toolCall.tool === "string" ? toolCall.tool.trim() : "";
  const capability =
    typeof toolCall.capability === "string" && toolCall.capability.trim().length > 0
      ? toolCall.capability.trim()
      : toolName;
  const pinnedSha256 = Object.prototype.hasOwnProperty.call(options.pins, toolName)
    ? (options.pins[toolName] ?? null)
    : null;
  const definitionProvider = Object.prototype.hasOwnProperty.call(options.definitions, toolName)
    ? options.definitions[toolName]
    : undefined;

  if (evaluationMode !== "LIVE_CURRENT_TIME") {
    const replayBlocked: ExecutionGuardPlaneResult = {
      status: "FAIL",
      operatorRootDid: options.operatorRootDid,
      tool: toolName || null,
      capability: capability || null,
      pinnedDefinitionSha256: pinnedSha256,
      observedDefinitionSha256: await inspectCurrentDefinitionSha256(definitionProvider),
      approvalDeadline: toolCall.approvalDeadline ?? null,
      delegationDecision: "NOT_EVALUATED",
      errorCode: "REPLAY_NOT_ALLOWED_FOR_EXECUTION",
      detail:
        "Tool execution authorization requires evaluationMode=LIVE_CURRENT_TIME; historical replay never grants execution rights.",
    };
    return {
      planeResult: replayBlocked,
      async executeWrapped() {
        throw new Error(replayBlocked.detail);
      },
    };
  }

  const parsedDeadlineMs = parseFiniteIsoUtcDeadline(toolCall.approvalDeadline);
  if (parsedDeadlineMs === null) {
    const invalidDeadline: ExecutionGuardPlaneResult = {
      status: "FAIL",
      operatorRootDid: options.operatorRootDid,
      tool: toolName || null,
      capability: capability || null,
      pinnedDefinitionSha256: pinnedSha256,
      observedDefinitionSha256: await inspectCurrentDefinitionSha256(definitionProvider),
      approvalDeadline: toolCall.approvalDeadline ?? null,
      delegationDecision: "NOT_EVALUATED",
      errorCode: "APPROVAL_DEADLINE_INVALID",
      detail: "approvalDeadline must be a finite ISO-8601 timestamp with explicit UTC/offset.",
    };
    return {
      planeResult: invalidDeadline,
      async executeWrapped() {
        throw new Error(invalidDeadline.detail);
      },
    };
  }

  const normalizedDeadlineIso = new Date(parsedDeadlineMs).toISOString();
  if (parsedDeadlineMs <= now()) {
    const expiredResult: ExecutionGuardPlaneResult = {
      status: "FAIL",
      operatorRootDid: options.operatorRootDid,
      tool: toolName || null,
      capability: capability || null,
      pinnedDefinitionSha256: pinnedSha256,
      observedDefinitionSha256: await inspectCurrentDefinitionSha256(definitionProvider),
      approvalDeadline: normalizedDeadlineIso,
      delegationDecision: "NOT_EVALUATED",
      errorCode: "APPROVAL_EXPIRED",
      detail: `Finite approvalDeadline (${normalizedDeadlineIso}) has already expired under LIVE_CURRENT_TIME.`,
    };
    return {
      planeResult: expiredResult,
      async executeWrapped() {
        throw new Error(expiredResult.detail);
      },
    };
  }

  let observedDecision: "ALLOW" | "DENY" | "NOT_EVALUATED" = "NOT_EVALUATED";

  let guard: ReturnType<typeof createDidisGuard>;
  try {
    guard = createDidisGuard({
      client: options.client as DidisClient,
      agent: options.agentDid,
      root: options.operatorRootDid,
      pins: options.pins,
      requirePins: true,
      allowCacheMs: 0,
      onDecision(event) {
        observedDecision = event.allowed ? "ALLOW" : "DENY";
      },
    });
  } catch (err) {
    const code = err instanceof DidisGuardError ? err.code : "GUARD_MISCONFIGURED";
    const failResult: ExecutionGuardPlaneResult = {
      status: "FAIL",
      operatorRootDid: options.operatorRootDid,
      tool: toolName || null,
      capability: capability || null,
      pinnedDefinitionSha256: pinnedSha256,
      observedDefinitionSha256: await inspectCurrentDefinitionSha256(definitionProvider),
      approvalDeadline: normalizedDeadlineIso,
      delegationDecision: "NOT_EVALUATED",
      errorCode: code,
      detail: err instanceof Error ? err.message : "Guard configuration failed.",
    };
    return {
      planeResult: failResult,
      async executeWrapped() {
        throw new Error(failResult.detail);
      },
    };
  }

  try {
    await guard.check({
      tool: toolName,
      capability,
      definition: definitionProvider,
    });
  } catch (err) {
    const observedSha = await inspectCurrentDefinitionSha256(definitionProvider);
    if (err instanceof DidisGuardError) {
      const status = err.code === "GUARD_UNAVAILABLE" ? "INDETERMINATE" : "FAIL";
      const delegationDecision =
        err.code === "TOOL_NOT_AUTHORIZED" ? "DENY" : observedDecision;
      const failResult: ExecutionGuardPlaneResult = {
        status,
        operatorRootDid: options.operatorRootDid,
        tool: toolName || null,
        capability: capability || null,
        pinnedDefinitionSha256: pinnedSha256,
        observedDefinitionSha256: observedSha,
        approvalDeadline: normalizedDeadlineIso,
        delegationDecision,
        errorCode: err.code,
        detail: err.message,
      };
      return {
        planeResult: failResult,
        async executeWrapped() {
          throw err;
        },
      };
    }
    const unknownFail: ExecutionGuardPlaneResult = {
      status: "INDETERMINATE",
      operatorRootDid: options.operatorRootDid,
      tool: toolName || null,
      capability: capability || null,
      pinnedDefinitionSha256: pinnedSha256,
      observedDefinitionSha256: observedSha,
      approvalDeadline: normalizedDeadlineIso,
      delegationDecision: observedDecision,
      errorCode: "GUARD_UNAVAILABLE",
      detail: err instanceof Error ? err.message : "Unexpected execution guard error.",
    };
    return {
      planeResult: unknownFail,
      async executeWrapped() {
        throw new Error(unknownFail.detail);
      },
    };
  }

  // Re-verify finite approvalDeadline after async delegation check.
  if (parsedDeadlineMs <= now()) {
    const expiredAfterAwait: ExecutionGuardPlaneResult = {
      status: "FAIL",
      operatorRootDid: options.operatorRootDid,
      tool: toolName,
      capability,
      pinnedDefinitionSha256: pinnedSha256,
      observedDefinitionSha256: await inspectCurrentDefinitionSha256(definitionProvider),
      approvalDeadline: normalizedDeadlineIso,
      delegationDecision: "DENY",
      errorCode: "APPROVAL_EXPIRED",
      detail: `Finite approvalDeadline (${normalizedDeadlineIso}) expired during authorization verification.`,
    };
    return {
      planeResult: expiredAfterAwait,
      async executeWrapped() {
        throw new DidisGuardError(
          "TOOL_NOT_AUTHORIZED",
          toolName,
          expiredAfterAwait.detail,
        );
      },
    };
  }

  const observedSha = await inspectCurrentDefinitionSha256(definitionProvider);
  const passResult: ExecutionGuardPlaneResult = {
    status: "PASS",
    operatorRootDid: options.operatorRootDid,
    tool: toolName,
    capability,
    pinnedDefinitionSha256: pinnedSha256,
    observedDefinitionSha256: observedSha,
    approvalDeadline: normalizedDeadlineIso,
    delegationDecision: "ALLOW",
    detail: `Pinned tool '${toolName}' (${capability}) verified against RFC 8785 JCS SHA-256 and operator root '${options.operatorRootDid}'.`,
  };

  return {
    planeResult: passResult,
    async executeWrapped<T>(handler: () => Promise<T> | T): Promise<T> {
      const wrapped = guard.wrap(
        {
          tool: toolName,
          capability,
          definition: definitionProvider,
        },
        async () => {
          // Synchronous finite approvalDeadline check immediately prior to domain handler invocation
          if (parsedDeadlineMs <= now()) {
            throw new DidisGuardError(
              "TOOL_NOT_AUTHORIZED",
              toolName,
              `approvalDeadline (${normalizedDeadlineIso}) expired before handler execution`,
            );
          }
          return await handler();
        },
      );
      return await wrapped();
    },
  };
}

export { computeCanonicalSha256Hex };
