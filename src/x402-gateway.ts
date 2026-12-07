import {
  ExactConcordiumScheme as FacilitatorConcordiumScheme,
} from "@x402/concordium/exact/facilitator";
import {
  ExactConcordiumScheme as ServerConcordiumScheme,
} from "@x402/concordium/exact/server";
import {
  toConcordiumFacilitatorSigner,
  type FacilitatorConcordiumSigner,
  getConcordiumGrpcUrl,
  parseGrpcUrl,
} from "@x402/concordium";
import { x402Facilitator } from "@x402/core/facilitator";
import {
  HTTPFacilitatorClient,
  type FacilitatorClient,
  type HTTPAdapter,
  type HTTPProcessResult,
  type ProcessSettleResultResponse,
  x402HTTPResourceServer,
  x402ResourceServer,
} from "@x402/core/server";
import type { Network } from "@x402/core/types";
import {
  CCD_ASSET_IDENTIFIER,
  CONCORDIUM_CHAIN_PROFILES,
  type ConcordiumNetworkName,
} from "./constants.js";

export interface ConcordiumPaymentConfig {
  network: ConcordiumNetworkName;
  payTo: string;
  asset?: string;
  /** Atomic units string (e.g. `"100000"` = 0.1 CCD when `asset === "CCD"`). */
  amount: string;
  maxTimeoutSeconds?: number;
  /**
   * Either inject a custom `FacilitatorClient`, an in-process `FacilitatorConcordiumSigner`,
   * an external facilitator URL, or sponsor credentials (`sponsorAddress` + `sponsorPrivateKeyHex`).
   */
  facilitatorClient?: FacilitatorClient;
  facilitatorSigner?: FacilitatorConcordiumSigner;
  facilitatorUrl?: string;
  sponsorAddress?: string;
  sponsorPrivateKeyHex?: string;
  grpcHost?: string;
  grpcPort?: number;
  grpcUseTls?: boolean;
  requireFinalization?: boolean;
  finalizationTimeoutMs?: number;
}

export interface InitializedConcordiumX402Gate {
  readonly networkCaip2: Network;
  readonly asset: string;
  readonly amount: string;
  readonly payTo: string;
  readonly feePayer: string;
  readonly httpResourceServer: x402HTTPResourceServer;
  processInvokePayment(adapter: HTTPAdapter): Promise<HTTPProcessResult>;
  settleInvokePayment(
    verified: Extract<HTTPProcessResult, { type: "payment-verified" }>,
    adapter: HTTPAdapter,
  ): Promise<ProcessSettleResultResponse>;
}

/**
 * Wraps an in-process `x402Facilitator` instance so `x402ResourceServer` can invoke
 * `verify`, `settle`, and `getSupported` directly without an extra network hop.
 */
export function createLocalFacilitatorClient(facilitator: x402Facilitator): FacilitatorClient {
  return {
    async verify(paymentPayload, paymentRequirements) {
      return await facilitator.verify(paymentPayload, paymentRequirements);
    },
    async settle(paymentPayload, paymentRequirements) {
      return await facilitator.settle(paymentPayload, paymentRequirements);
    },
    async getSupported() {
      const supported = facilitator.getSupported();
      return {
        kinds: supported.kinds.map((k) => ({
          x402Version: k.x402Version,
          scheme: k.scheme,
          network: k.network as Network,
          ...(k.extra ? { extra: k.extra } : {}),
        })),
        extensions: supported.extensions,
        signers: supported.signers,
      };
    },
  };
}

export async function createConcordiumX402Gate(
  config: ConcordiumPaymentConfig,
): Promise<InitializedConcordiumX402Gate> {
  const profile = CONCORDIUM_CHAIN_PROFILES[config.network];
  const networkCaip2 = profile.caip2 as Network;
  const asset = config.asset ?? CCD_ASSET_IDENTIFIER;
  const maxTimeoutSeconds = config.maxTimeoutSeconds ?? 300;

  let facilitatorClient: FacilitatorClient;
  let resolvedFeePayer = config.sponsorAddress ?? "";

  if (config.facilitatorClient) {
    facilitatorClient = config.facilitatorClient;
  } else if (config.facilitatorSigner) {
    resolvedFeePayer = config.facilitatorSigner.getAddress();
    const localFacilitator = new x402Facilitator().register(
      networkCaip2,
      new FacilitatorConcordiumScheme({
        signer: config.facilitatorSigner,
        requireFinalization: config.requireFinalization ?? true,
        finalizationTimeoutMs: config.finalizationTimeoutMs,
      }),
    );
    facilitatorClient = createLocalFacilitatorClient(localFacilitator);
  } else if (config.facilitatorUrl) {
    facilitatorClient = new HTTPFacilitatorClient({ url: config.facilitatorUrl });
  } else if (config.sponsorAddress && config.sponsorPrivateKeyHex) {
    const defaultGrpcUrl = getConcordiumGrpcUrl(networkCaip2);
    const [defaultHost, defaultPort] = parseGrpcUrl(defaultGrpcUrl);
    const signer = toConcordiumFacilitatorSigner(
      config.sponsorAddress,
      config.sponsorPrivateKeyHex,
      {
        host: config.grpcHost ?? defaultHost,
        port: config.grpcPort ?? defaultPort,
        useTls: config.grpcUseTls ?? true,
        network: networkCaip2,
      },
    );
    resolvedFeePayer = signer.getAddress();
    const localFacilitator = new x402Facilitator().register(
      networkCaip2,
      new FacilitatorConcordiumScheme({
        signer,
        requireFinalization: config.requireFinalization ?? true,
        finalizationTimeoutMs: config.finalizationTimeoutMs,
      }),
    );
    facilitatorClient = createLocalFacilitatorClient(localFacilitator);
  } else {
    throw new Error(
      "Concordium x402 configuration requires one of: facilitatorClient, facilitatorSigner, facilitatorUrl, or (sponsorAddress + sponsorPrivateKeyHex).",
    );
  }

  const supported = await facilitatorClient.getSupported();
  if (!resolvedFeePayer) {
    const matchingKind = supported.kinds.find(
      (k) => k.scheme === "exact" && (k.network === networkCaip2 || k.network === "ccd:*"),
    );
    const extraFeePayer = matchingKind?.extra?.feePayer;
    if (typeof extraFeePayer === "string" && extraFeePayer.length > 0) {
      resolvedFeePayer = extraFeePayer;
    } else {
      const wildcardSigners =
        supported.signers[networkCaip2] ?? supported.signers["ccd:*"] ?? [];
      resolvedFeePayer = wildcardSigners[0] ?? "";
    }
  }

  const resourceServer = new x402ResourceServer(facilitatorClient).register(
    networkCaip2,
    new ServerConcordiumScheme(),
  );

  const routes = {
    "POST /v1/agent/invoke": {
      accepts: {
        scheme: "exact",
        network: networkCaip2,
        payTo: config.payTo,
        price: {
          asset,
          amount: config.amount,
        },
        maxTimeoutSeconds,
        ...(resolvedFeePayer ? { extra: { feePayer: resolvedFeePayer } } : {}),
      },
      description:
        "Concordium CIS-8004 + DID.is LEI x5c verified agent tool execution (post-trust x402 V2 settlement)",
      mimeType: "application/json",
    },
  };

  const httpResourceServer = new x402HTTPResourceServer(resourceServer, routes);
  await httpResourceServer.initialize();

  return {
    networkCaip2,
    asset,
    amount: config.amount,
    payTo: config.payTo,
    feePayer: resolvedFeePayer,
    httpResourceServer,
    async processInvokePayment(adapter: HTTPAdapter): Promise<HTTPProcessResult> {
      return await httpResourceServer.processHTTPRequest({
        adapter,
        path: "/v1/agent/invoke",
        method: "POST",
      });
    },
    async settleInvokePayment(
      verified: Extract<HTTPProcessResult, { type: "payment-verified" }>,
      adapter: HTTPAdapter,
    ): Promise<ProcessSettleResultResponse> {
      return await httpResourceServer.processSettlement(
        verified.paymentPayload,
        verified.paymentRequirements,
        verified.declaredExtensions,
        {
          request: {
            adapter,
            path: "/v1/agent/invoke",
            method: "POST",
          },
        },
        undefined,
        verified.beforeHandlerSettlement,
      );
    },
  };
}

/**
 * Builds a ` HTTPAdapter` from a Node `IncomingMessage` or Web `Request`-like structure.
 */
export function createNodeHttpAdapter(params: {
  method: string;
  path: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}): HTTPAdapter {
  const normalizedHeaders = new Map<string, string>();
  for (const [k, v] of Object.entries(params.headers)) {
    if (typeof v === "string") {
      normalizedHeaders.set(k.toLowerCase(), v);
    } else if (Array.isArray(v) && v.length > 0) {
      normalizedHeaders.set(k.toLowerCase(), v.join(", "));
    }
  }
  const parsedUrl = new URL(params.url, "http://127.0.0.1");
  return {
    getHeader(name: string) {
      return normalizedHeaders.get(name.toLowerCase());
    },
    getMethod() {
      return params.method.toUpperCase();
    },
    getPath() {
      return params.path;
    },
    getUrl() {
      return parsedUrl.toString();
    },
    getAcceptHeader() {
      return normalizedHeaders.get("accept") ?? "application/json";
    },
    getUserAgent() {
      return normalizedHeaders.get("user-agent") ?? "";
    },
    getQueryParams() {
      const out: Record<string, string> = {};
      for (const [key, val] of parsedUrl.searchParams.entries()) {
        out[key] = val;
      }
      return out;
    },
    getQueryParam(name: string) {
      return parsedUrl.searchParams.get(name) ?? undefined;
    },
    getBody() {
      return params.body;
    },
  };
}
