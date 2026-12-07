import { DidisError, type DidisClient, type PolicyResponse } from "@didis/client";
import type { CategoricalVerdict, IdentityTrustInput, OrganizationLeiPlaneResult } from "./types.js";

const LEI_REGEX = /^[A-Z0-9]{20}$/;
const DID_REGEX = /^did:[a-z0-9]+:\S+$/;

export interface OrganizationLeiPlaneOptions {
  client: Pick<DidisClient, "evaluatePolicy">;
  /**
   * Operator-pinned X.509 trust anchor PEMs.
   * On protected execution routes (`/v1/agent/invoke`), external callers can NEVER override this.
   */
  operatorTrustedIssuerCertificates: readonly string[];
  /**
   * Explicitly enables `overrideTrustedIssuerCertificatesForPreview` ONLY on unpaid `/v1/trust/evaluate`.
   */
  allowPreviewTrustOverride?: boolean;
}

/**
 * Evaluates Plane L (Organization LEI via X.509 `x5c` + GLEIF status through `@didis/client`).
 *
 * Enforces strict anti-spoofing rules:
 *  - Plain JSON string claims (`credentialSubject.lei`) without an X.509 carrier -> `INDETERMINATE`
 *  - Valid leaf signature on `x5c` not anchored to operator trust store (`UNANCHORED`) -> `INDETERMINATE`
 *  - Anchored certificate whose GLEIF registration is `LAPSED` / `INACTIVE` -> `FAIL`
 *  - Only `CALLER_ANCHORED` + `CONFIRMED` + `MATCHED` + `ACTIVE` + `ISSUED` + `evaluation.status === "PASS"` -> `PASS`
 */
export async function evaluateOrganizationLeiPlane(
  input: IdentityTrustInput,
  options: OrganizationLeiPlaneOptions,
): Promise<OrganizationLeiPlaneResult> {
  const subjectDid = typeof input.subjectDid === "string" ? input.subjectDid.trim() : "";
  const expectedLei =
    typeof input.expectedOrganizationLei === "string"
      ? input.expectedOrganizationLei.trim().toUpperCase()
      : "";

  if (!DID_REGEX.test(subjectDid)) {
    return {
      status: "FAIL",
      subjectDid,
      expectedLei,
      policyStatus: "FAIL",
      issuerAnchor: "NONE",
      issuerTrustResult: "NOT_ESTABLISHED",
      carrier: null,
      organizationStatus: null,
      gleifSnapshotStatus: null,
      entityStatus: null,
      registrationStatus: null,
      sourceAsOf: null,
      leafCertSha256: null,
      detail: "subjectDid must be a syntactically valid W3C DID.",
    };
  }

  if (!LEI_REGEX.test(expectedLei)) {
    return {
      status: "FAIL",
      subjectDid,
      expectedLei,
      policyStatus: "FAIL",
      issuerAnchor: "NONE",
      issuerTrustResult: "NOT_ESTABLISHED",
      carrier: null,
      organizationStatus: null,
      gleifSnapshotStatus: null,
      entityStatus: null,
      registrationStatus: null,
      sourceAsOf: null,
      leafCertSha256: null,
      detail: "expectedOrganizationLei must be an exact 20-character uppercase ISO 17442-1 LEI.",
    };
  }

  if (input.credential === undefined || input.credential === null || input.credential === "") {
    return {
      status: "INDETERMINATE",
      subjectDid,
      expectedLei,
      policyStatus: "INDETERMINATE",
      issuerAnchor: "NONE",
      issuerTrustResult: "NOT_ESTABLISHED",
      carrier: null,
      organizationStatus: null,
      gleifSnapshotStatus: null,
      entityStatus: null,
      registrationStatus: null,
      sourceAsOf: null,
      leafCertSha256: null,
      detail: "No verifiable credential supplied for organizationLei verification.",
    };
  }

  const effectiveTrustedCerts =
    options.allowPreviewTrustOverride === true &&
    Array.isArray(input.overrideTrustedIssuerCertificatesForPreview)
      ? [...input.overrideTrustedIssuerCertificatesForPreview]
      : [...options.operatorTrustedIssuerCertificates];

  let response: PolicyResponse;
  try {
    response = await options.client.evaluatePolicy(
      subjectDid,
      {
        name: "concordium-trusted-agent-lei-gate",
        rules: {
          didResolution: "required",
          organizationLei: expectedLei,
        },
      },
      input.credential,
      {
        trustedIssuerCertificates: effectiveTrustedCerts,
      },
    );
  } catch (err) {
    const detail =
      err instanceof DidisError
        ? `DID.is policy evaluation error (HTTP ${err.status}): ${err.problem.detail || err.problem.title}`
        : err instanceof Error
          ? `DID.is policy evaluation network/client error: ${err.message}`
          : "DID.is policy evaluation failed.";
    return {
      status: "INDETERMINATE",
      subjectDid,
      expectedLei,
      policyStatus: "ERROR",
      issuerAnchor: "NONE",
      issuerTrustResult: "NOT_ESTABLISHED",
      carrier: null,
      organizationStatus: null,
      gleifSnapshotStatus: null,
      entityStatus: null,
      registrationStatus: null,
      sourceAsOf: null,
      leafCertSha256: null,
      detail,
    };
  }

  const evaluation = response.evaluation;
  const issuerTrust = response.credential?.issuerTrust;
  const org = issuerTrust?.organization;

  const policyStatus = evaluation?.status ?? "INDETERMINATE";
  const issuerAnchor = issuerTrust?.anchor ?? "NONE";
  const issuerTrustResult = issuerTrust?.result ?? "NOT_ESTABLISHED";
  const carrier = org?.carrier ?? null;
  const organizationStatus = org?.status ?? null;
  const gleifSnapshotStatus = org?.snapshotStatus ?? null;
  const entityStatus = org?.entityStatus ?? null;
  const registrationStatus = org?.registrationStatus ?? null;
  const sourceAsOf = org?.sourceAsOf ?? null;
  const leafCertSha256 = issuerTrust?.chain?.[0]?.sha256 ?? null;

  const leiRuleEval = evaluation?.evaluations?.find((e) => e.rule === "organizationLei");
  const didRuleEval = evaluation?.evaluations?.find((e) => e.rule === "didResolution");

  let status: CategoricalVerdict;
  let detail: string;

  const strictPass =
    policyStatus === "PASS" &&
    evaluation?.did === subjectDid &&
    issuerAnchor === "X509_CERTIFICATE" &&
    issuerTrustResult === "CALLER_ANCHORED" &&
    organizationStatus === "CONFIRMED" &&
    org?.lei === expectedLei &&
    gleifSnapshotStatus === "MATCHED" &&
    (!entityStatus || entityStatus === "ACTIVE") &&
    (!registrationStatus || registrationStatus === "ISSUED");

  if (strictPass) {
    status = "PASS";
    detail =
      leiRuleEval?.message ||
      org?.detail ||
      `LEI ${expectedLei} verified via caller-anchored X.509 certificate (${carrier}).`;
  } else if (
    policyStatus === "FAIL" ||
    organizationStatus === "INACTIVE" ||
    organizationStatus === "INVALID" ||
    issuerTrustResult === "CHAIN_INVALID" ||
    registrationStatus === "LAPSED" ||
    registrationStatus === "RETIRED" ||
    registrationStatus === "ANNULLED" ||
    entityStatus === "INACTIVE" ||
    (org?.lei !== undefined && org.lei !== expectedLei) ||
    didRuleEval?.status === "FAIL"
  ) {
    status = "FAIL";
    detail =
      leiRuleEval?.message ||
      org?.detail ||
      evaluation?.headline ||
      `Organization LEI policy check failed (organizationStatus=${organizationStatus ?? "none"}, registrationStatus=${registrationStatus ?? "none"}).`;
  } else {
    status = "INDETERMINATE";
    if (issuerAnchor !== "X509_CERTIFICATE" || !carrier) {
      detail =
        leiRuleEval?.message ||
        "Unverified string claim or non-X.509 credential: an operator-anchored X.509 LEI carrier (ISO 17442-2 OID or ETSI organizationIdentifier) is required.";
    } else if (organizationStatus === "UNANCHORED" || issuerTrustResult !== "CALLER_ANCHORED") {
      detail =
        org?.detail ||
        leiRuleEval?.message ||
        "X.509 certificate chain is not anchored to any operator-configured trusted root CA (UNANCHORED).";
    } else {
      detail =
        leiRuleEval?.message ||
        org?.detail ||
        evaluation?.headline ||
        "Organization LEI evidence is indeterminate.";
    }
  }

  return {
    status,
    subjectDid,
    expectedLei,
    policyStatus,
    issuerAnchor,
    issuerTrustResult,
    carrier,
    organizationStatus,
    gleifSnapshotStatus,
    entityStatus,
    registrationStatus,
    sourceAsOf,
    leafCertSha256,
    detail,
  };
}
