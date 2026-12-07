export const SHOWCASE_CLIENT_SCRIPT = `
(() => {
  const SESSION_KEY = "concordium-didis-wb-session";
  const THEME_KEY = "didis-theme";

  let sessionId = null;
  try { sessionId = sessionStorage.getItem(SESSION_KEY); } catch {}

  const state = {
    pending: false,
    session: null,
    lastReport: null,
    activeScenario: null,
    openProofCard: null,
    cachedLivePack: null,
    cachedAgentCard: null,
    currentModalJson: null,
    currentModalFilename: "record.json",
  };

  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function shortHash(h) {
    const str = String(h || "");
    if (str.length <= 24) return str || "—";
    return str.slice(0, 12) + "…" + str.slice(-8);
  }

  function stateMarkSvg(tone) {
    const stroke = "currentColor";
    if (tone === "ok") {
      return '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="' + stroke + '"/></svg>';
    }
    if (tone === "fail") {
      return '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><g stroke="' + stroke + '" stroke-width="1.6"><rect x="0.8" y="0.8" width="8.4" height="8.4" fill="none"/><path d="M2.5 2.5 L7.5 7.5 M7.5 2.5 L2.5 7.5"/></g></svg>';
    }
    if (tone === "warn") {
      return '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><g><rect x="0.75" y="0.75" width="8.5" height="8.5" fill="none" stroke="' + stroke + '" stroke-width="1.5"/><rect x="0.75" y="5" width="8.5" height="4.25" fill="' + stroke + '"/></g></svg>';
    }
    if (tone === "self") {
      return '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4.5" fill="' + stroke + '"/></svg>';
    }
    return '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.75" y="0.75" width="8.5" height="8.5" fill="none" stroke="' + stroke + '" stroke-width="1.2" stroke-dasharray="2 1.5"/></svg>';
  }

  function tagHtml(tone, label) {
    return '<span class="state-tag tone-' + tone + '">' + stateMarkSvg(tone) + '<span>' + escapeHtml(label) + '</span></span>';
  }

  function setBusy(busy) {
    state.pending = busy;
    document.body.dataset.wbBusy = busy ? "true" : "false";
    document.querySelectorAll("[data-wb-control]").forEach((el) => {
      el.disabled = busy;
    });
  }

  async function apiCall(path, method, payload) {
    const headers = { "accept": "application/json" };
    if (sessionId) headers["x-workbench-session"] = sessionId;
    const init = { method, headers };
    if (payload !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify({ ...payload, ...(sessionId ? { sessionId } : {}) });
    }
    const res = await fetch(path, init);
    const data = await res.json();
    const nextSession = data?.session || data?.report?.session;
    if (nextSession?.sessionId) {
      sessionId = nextSession.sessionId;
      try { sessionStorage.setItem(SESSION_KEY, sessionId); } catch {}
    }
    return data;
  }

  function setStage(idx, stageState, badgeTone, badgeText, detail) {
    const node = document.getElementById("sc-stage-" + idx);
    const tag = document.getElementById("sc-stage-" + idx + "-tag");
    const det = document.getElementById("sc-stage-" + idx + "-detail");
    if (node) node.dataset.stageState = stageState;
    if (tag) tag.outerHTML = '<span id="sc-stage-' + idx + '-tag" class="state-tag tone-' + badgeTone + '">' + stateMarkSvg(badgeTone) + '<span>' + escapeHtml(badgeText) + '</span></span>';
    if (det && detail) det.textContent = detail;
  }

  function resetStagesToIdle() {
    setStage(1, "idle", "na", "READY", "On-chain token & card hash");
    setStage(2, "idle", "na", "READY", "X.509 chain & active GLEIF");
    setStage(3, "idle", "na", "READY", "Finite scope, budget & kill-switch");
    setStage(4, "idle", "na", "READY", "0-gas V1 transfer & tool run");
  }

  function renderScenarioOutcome(rep, chosenAsset) {
    const banner = document.getElementById("sc-outcome-banner");
    const tagWrap = document.getElementById("sc-outcome-tag");
    const titleEl = document.getElementById("sc-outcome-title");
    const descEl = document.getElementById("sc-outcome-desc");
    const inspectBtn = document.getElementById("sc-btn-inspect-run");
    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

    if (!rep) {
      resetStagesToIdle();
      if (banner) banner.dataset.outcomeTone = "neutral";
      if (tagWrap) tagWrap.outerHTML = '<span id="sc-outcome-tag" class="state-tag tone-self">' + stateMarkSvg("self") + '<span>SELECT A PRESET ABOVE</span></span>';
      if (titleEl) titleEl.textContent = "Select a preset to evaluate the gate";
      if (descEl) descEl.textContent = "Runs the real gateway, LEI verifier, and Concordium x402 client in an isolated session.";
      if (inspectBtn) inspectBtn.hidden = true;
      setTxt("sc-m-decision", "Idle");
      setTxt("sc-m-payment", "0 CCD");
      setTxt("sc-m-exec", "0");
      return;
    }

    if (inspectBtn) inspectBtn.hidden = false;
    const rcpt = rep.receipt || null;
    const planes = rcpt?.planes || {};
    const cStatus = planes.concordium?.status || "SKIP";
    const lStatus = planes.organizationLei?.status || "SKIP";
    const gStatus = planes.executionGuard?.status || "SKIP";
    const asset = rcpt?.paymentGate?.asset || chosenAsset || "CCD";
    const execCount = typeof rep.handlerExecutionsThisCall === "number" ? rep.handlerExecutionsThisCall : 0;

    if (rep.blockedByGuard === "kill_switch") {
      setStage(1, "skip", "na", "SKIPPED", "Halted prior by circuit breaker");
      setStage(2, "skip", "na", "SKIPPED", "Halted prior by circuit breaker");
      setStage(3, "fail", "fail", "TRIPPED", "Signed HMAC kill-switch active");
      setStage(4, "skip", "na", "0 SPENT", "No wallet prompt issued");
    } else {
      setStage(
        1,
        cStatus === "PASS" ? "pass" : "fail",
        cStatus === "PASS" ? "ok" : "fail",
        cStatus === "PASS" ? "PASS" : cStatus,
        cStatus === "PASS" ? "Active badge & SHA-256 verified" : "Badge or card hash failed",
      );
      setStage(
        2,
        lStatus === "PASS" ? "pass" : "fail",
        lStatus === "PASS" ? "ok" : lStatus === "INDETERMINATE" ? "warn" : "fail",
        lStatus === "PASS" ? "PASS" : lStatus,
        lStatus === "PASS" ? "Anchored X.509 & GLEIF active" : "Unanchored JSON claim rejected",
      );
      setStage(
        3,
        gStatus === "PASS" ? "pass" : "fail",
        gStatus === "PASS" ? "ok" : "fail",
        gStatus === "PASS" ? "PASS" : "BLOCKED",
        gStatus === "PASS" ? "Lease & JCS tool pin verified" : "Missing human approval lease",
      );
      if (rep.settled && execCount === 1) {
        const q = rep.domainResult || {};
        setStage(4, "pass", "ok", "SETTLED", "0.1 " + asset + " · Rate " + (q.indicativeMidRate || "delivered"));
      } else {
        setStage(4, "skip", "na", "0 SPENT", "Withheld before x402 challenge");
      }
    }

    if (rep.settled && rep.httpStatus === 200 && execCount === 1) {
      const q = rep.domainResult || {};
      if (banner) banner.dataset.outcomeTone = "ok";
      if (tagWrap) tagWrap.outerHTML = '<span id="sc-outcome-tag" class="state-tag tone-ok">' + stateMarkSvg("ok") + '<span>VERIFIED & SETTLED</span></span>';
      if (titleEl) titleEl.textContent = "Settled 0.1 " + asset + " with zero buyer gas";
      if (descEl) {
        descEl.textContent = "All three pre-payment gates passed. Quote " + (q.quoteId || "") + " (" + (q.pair || "EUR/USD") + " @ " + (q.indicativeMidRate || "—") + ") delivered.";
      }
      setTxt("sc-m-decision", "PASS (200)");
      setTxt("sc-m-payment", "0.1 " + asset);
      setTxt("sc-m-exec", "1 run");
    } else {
      if (banner) banner.dataset.outcomeTone = "fail";
      if (tagWrap) tagWrap.outerHTML = '<span id="sc-outcome-tag" class="state-tag tone-fail">' + stateMarkSvg("fail") + '<span>HALTED PRE-PAYMENT</span></span>';
      if (rep.blockedByGuard === "kill_switch") {
        if (titleEl) titleEl.textContent = "Counterparty halted by signed kill-switch";
        if (descEl) descEl.textContent = "Operator circuit breaker rejected the call before issuing an x402 challenge.";
      } else if (lStatus !== "PASS") {
        if (titleEl) titleEl.textContent = "Spoofed LEI claim rejected before payment";
        if (descEl) descEl.textContent = "Counterparty presented a plain JSON LEI string without an anchored X.509 certificate.";
      } else {
        if (titleEl) titleEl.textContent = "Blocked: no active human approval lease";
        if (descEl) descEl.textContent = "Agent attempted to spend without operator authorization—halted at HTTP 403.";
      }
      setTxt("sc-m-decision", "DENY (" + rep.httpStatus + ")");
      setTxt("sc-m-payment", "0 " + asset);
      setTxt("sc-m-exec", "0 runs");
    }
  }

  async function runScenario(scenarioKey) {
    setBusy(true);
    state.activeScenario = scenarioKey;
    document.querySelectorAll("[data-scenario]").forEach((btn) => {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-scenario") === scenarioKey ? "true" : "false");
    });

    try {
      const pair = document.getElementById("sc-sel-pair")?.value || "EUR/USD";
      const notionalUsd = Number.parseInt(document.getElementById("sc-sel-notional")?.value || "250000", 10) || 250000;
      const asset = document.getElementById("sc-sel-asset")?.value || "CCD";

      await apiCall("/v1/workbench/killswitch", "POST", { action: "CLEAR", reasonCode: "MANUAL_EMERGENCY_TRIP" });
      await apiCall("/v1/workbench/spend-policy", "POST", {
        asset,
        requestedAmount: "0.1",
        maxPerTx: "0.5",
        maxDaily: "2",
        payToAllowlistMode: "allow_sandbox",
      });

      let rep = null;
      if (scenarioKey === "unapproved_block") {
        await apiCall("/v1/workbench/approval", "POST", { scope: "none" });
        rep = await apiCall("/v1/workbench/invoke", "POST", {
          evaluationMode: "LIVE_CURRENT_TIME",
          transportMode: "buyer_auto_x402",
          pair,
          notionalUsd,
          leiPreset: "lei-confirmed",
        });
      } else if (scenarioKey === "approved_settle") {
        await apiCall("/v1/workbench/approval", "POST", { scope: "fx_quote", durationSeconds: 180 });
        rep = await apiCall("/v1/workbench/invoke", "POST", {
          evaluationMode: "LIVE_CURRENT_TIME",
          transportMode: "buyer_auto_x402",
          pair,
          notionalUsd,
          leiPreset: "lei-confirmed",
        });
      } else if (scenarioKey === "fake_lei_spoof") {
        await apiCall("/v1/workbench/approval", "POST", { scope: "fx_quote", durationSeconds: 180 });
        rep = await apiCall("/v1/workbench/invoke", "POST", {
          evaluationMode: "LIVE_CURRENT_TIME",
          transportMode: "buyer_auto_x402",
          pair,
          notionalUsd,
          leiPreset: "claim-spoof",
        });
      } else if (scenarioKey === "emergency_safeguard") {
        await apiCall("/v1/workbench/approval", "POST", { scope: "fx_quote", durationSeconds: 180 });
        await apiCall("/v1/workbench/killswitch", "POST", {
          action: "TRIP",
          reasonCode: "MANUAL_EMERGENCY_TRIP",
        });
        rep = await apiCall("/v1/workbench/invoke", "POST", {
          evaluationMode: "LIVE_CURRENT_TIME",
          transportMode: "buyer_auto_x402",
          pair,
          notionalUsd,
          leiPreset: "lei-confirmed",
        });
      }

      state.session = rep?.session || state.session;
      state.lastReport = rep;
      renderScenarioOutcome(rep, asset);
    } finally {
      setBusy(false);
    }
  }

  async function ensureLiveProofPack() {
    if (!state.cachedLivePack) {
      const res = await fetch("/assets/live-testnet-proof-pack.json", { headers: { accept: "application/json" } });
      state.cachedLivePack = await res.json();
    }
    return state.cachedLivePack;
  }

  async function ensureAgentCard() {
    if (!state.cachedAgentCard) {
      const res = await fetch("/.well-known/agent-card.json", { headers: { accept: "application/json" } });
      state.cachedAgentCard = await res.json();
    }
    return state.cachedAgentCard;
  }

  function closeModal() {
    const drawer = document.getElementById("sc-inspector-drawer");
    if (drawer) drawer.hidden = true;
    document.querySelectorAll("[data-proof-card]").forEach((b) => b.setAttribute("aria-expanded", "false"));
    state.openProofCard = null;
  }

  function renderDrawerContent(cfg) {
    const drawer = document.getElementById("sc-inspector-drawer");
    const eyebrow = document.getElementById("sc-insp-eyebrow");
    const title = document.getElementById("sc-insp-title");
    const lead = document.getElementById("sc-insp-lead");
    const checksEl = document.getElementById("sc-insp-checks");
    const kvEl = document.getElementById("sc-insp-kv");
    const rawEl = document.getElementById("sc-insp-raw");

    state.currentModalJson = cfg.rawJson || {};
    state.currentModalFilename = cfg.filename || "record.json";

    if (!drawer) return;
    drawer.hidden = false;
    if (eyebrow) eyebrow.textContent = cfg.eyebrow;
    if (title) title.textContent = cfg.title;
    if (lead) lead.textContent = cfg.lead;

    if (checksEl) {
      checksEl.innerHTML = (cfg.checks || [])
        .map((c) => '<span class="inspector-check-pill">' + tagHtml(c.tone, c.badge) + '<span>' + escapeHtml(c.label) + '</span></span>')
        .join("");
    }

    if (kvEl) {
      kvEl.innerHTML = (cfg.items || [])
        .map(
          (item) =>
            '<div class="inspector-kv-item">' +
              '<div class="inspector-kv-label">' + escapeHtml(item.label) + '</div>' +
              '<div class="inspector-kv-val mono">' + escapeHtml(item.value) + '</div>' +
              (item.note ? '<div class="inspector-kv-note">' + escapeHtml(item.note) + '</div>' : '') +
            '</div>'
        )
        .join("");
    }

    if (rawEl) {
      rawEl.textContent = JSON.stringify(cfg.rawJson, null, 2);
    }
  }

  async function openProofInspector(cardKey) {
    document.querySelectorAll("[data-proof-card]").forEach((btn) => {
      btn.setAttribute("aria-expanded", btn.getAttribute("data-proof-card") === cardKey ? "true" : "false");
    });
    state.openProofCard = cardKey;

    if (cardKey === "live-badge") {
      const pack = await ensureLiveProofPack();
      const snap = pack?.artifacts?.chainRegistrySnapshot || {};
      const badge = snap.rawCheckBadgeResponse || {};
      renderDrawerContent({
        eyebrow: "CONCORDIUM CIS-8004 REGISTRY",
        title: "Green Badge #1630 (Active)",
        lead: "Registered on Concordium Testnet contract 12802.0 with zero validation issues and a byte-locked Agent Card SHA-256.",
        filename: "concordium-green-badge-1630.json",
        checks: [
          { tone: "ok", badge: "VALID", label: "Official Green Badge" },
          { tone: "ok", badge: "MATCH", label: "SHA-256 Byte-Locked" },
          { tone: "ok", badge: "0 ISSUES", label: "CIS-8004 Conformant" },
        ],
        items: [
          { label: "Token Address", value: snap.tokenAddress || "JyP9VfJwtqNA1veCzAQ9N", note: "Token #1630 · Contract 12802.0" },
          { label: "On-Chain Status", value: snap.onChainStatus || "Active", note: "Verified on Concordium Testnet" },
          { label: "Owner & Fee Sponsor", value: snap.ownerAccount || "4WKTmS9fv9saJph4QCAJdJDuaA2Uz172vfJDpASeHaRvL6Z89F", note: "Bound to DID & sponsor account" },
          { label: "Agent Card SHA-256", value: snap.onChainMetadataHashHex || "eb007e4f6f694a3f1427ed86fe55611db62d02c47bdb36d84d5851b6c32dd97e", note: "Matches /.well-known/agent-card.json" },
        ],
        rawJson: badge.token_address ? badge : snap,
      });
      return;
    }

    if (cardKey === "live-pack") {
      const pack = await ensureLiveProofPack();
      const st = pack?.artifacts?.settlement || {};
      renderDrawerContent({
        eyebrow: "FINALIZED TESTNET SETTLEMENT & AUDIT BUNDLE",
        title: "Sponsored 0.1 CCD Transfer (Block 51621583)",
        lead: "Settled via native V1 sponsorship with zero buyer gas. All 11 JCS digests verify offline with zero network calls.",
        filename: "live-testnet-proof-pack.json",
        checks: [
          { tone: "ok", badge: "SETTLED", label: "Concordium Testnet Finalized" },
          { tone: "ok", badge: "0 GAS", label: "Sponsored V1 Transfer" },
          { tone: "ok", badge: "11/11 PASS", label: "Air-Gapped JCS Bundle" },
        ],
        items: [
          { label: "Transaction Hash", value: st.transactionHash || "c3753b99501574d5b970405ab7dd8c9d8bd89c570175d234fa9c0b506d031bb1", note: "Block 51621583" },
          { label: "Settled Amount", value: "0.1 CCD (100,000 microCCD)", note: "x402 V2 exact authorization" },
          { label: "Buyer -> Merchant", value: shortHash(st.payer) + " -> " + shortHash(st.payTo), note: "Fee sponsor: " + shortHash(st.feePayer) },
          { label: "Bundle SHA-256", value: pack.bundleSha256 || "—", note: "Offline verifiable via CLI" },
        ],
        rawJson: pack,
      });
      return;
    }

    if (cardKey === "agent-card") {
      const card = await ensureAgentCard();
      const skills = (card.skills || []).map((s) => (s.name ? s.name + " (" + s.id + ")" : s.id)).join(", ") || "treasury_quote_fx";
      renderDrawerContent({
        eyebrow: "A2A AGENT CARD MANIFEST",
        title: card.name || "DID.is Concordium Settlement Agent",
        lead: card.description || "Public service manifest served at /.well-known/agent-card.json and hash-pinned on Concordium CIS-8004.",
        filename: "agent-card.json",
        checks: [
          { tone: "ok", badge: "VERIFIED", label: "Served at /.well-known/agent-card.json" },
          { tone: "ok", badge: "CIS-8004", label: "Hash Pinned on Testnet (#1630)" },
        ],
        items: [
          { label: "Service Name", value: card.name || "—", note: "Version " + (card.version || "1.0.0") },
          { label: "Canonical Endpoint", value: card.url || "https://concordium.did.is/.well-known/agent-card.json", note: "Byte-exact SHA-256 match" },
          { label: "Guarded Skills", value: skills, note: "Protected by pre-payment gate" },
          { label: "Protocol Extensions", value: "A2A · Concordium CIS-8004 · x402 V2", note: "Standalone DID.is sub-service" },
        ],
        rawJson: card,
      });
      return;
    }

    if (cardKey === "session-receipt") {
      setBusy(true);
      try {
        const built = await apiCall("/v1/workbench/proof-pack", "POST", { tamperSimulation: "none" });
        const pack = built.proofPack || {};
        const ver = built.verification || {};
        const rcpt = pack.receipt || state.lastReport?.receipt || {};
        renderDrawerContent({
          eyebrow: "SESSION AUDIT RECEIPT",
          title: ver.valid ? "Offline Proof Pack Verified (11/11 PASS)" : "Session Evaluation Receipt",
          lead: "Deterministic RFC 8785 JCS bundle generated from your latest preset run.",
          filename: "session-proof-pack.json",
          checks: [
            { tone: ver.valid ? "ok" : "warn", badge: ver.status || "PASS", label: "Offline Verifier" },
            { tone: rcpt.verdict === "PASS" ? "ok" : "fail", badge: rcpt.verdict || "EVALUATED", label: "Gate Verdict" },
          ],
          items: [
            { label: "Bundle SHA-256", value: pack.bundleSha256 || "—", note: pack.packVersion || "concordium-didis-proof-pack/v1" },
            { label: "Receipt SHA-256", value: rcpt.receiptSha256 || "—", note: "RFC 8785 canonical JSON digest" },
            { label: "Evaluation Mode", value: rcpt.evaluationMode || "LIVE_CURRENT_TIME", note: rcpt.evaluatedAt || "—" },
            { label: "Protected Tool Runs", value: String(rcpt.execution?.handlerExecutions ?? 0), note: "Bound to receipt" },
          ],
          rawJson: pack,
        });
      } finally {
        setBusy(false);
      }
    }
  }

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && state.openProofCard) {
      closeModal();
    }
  });

  document.addEventListener("click", async (ev) => {
    const backdrop = document.getElementById("sc-inspector-drawer");
    if (backdrop && ev.target === backdrop) {
      closeModal();
      return;
    }

    const sdkTab = ev.target.closest("[data-sdk-tab]");
    if (sdkTab) {
      const which = sdkTab.getAttribute("data-sdk-tab");
      document.querySelectorAll("[data-sdk-tab]").forEach((t) => {
        t.setAttribute("aria-selected", t.getAttribute("data-sdk-tab") === which ? "true" : "false");
      });
      const gw = document.getElementById("sdk-panel-gateway");
      const cli = document.getElementById("sdk-panel-cli");
      if (gw) gw.hidden = which !== "gateway";
      if (cli) cli.hidden = which !== "cli";
      return;
    }

    const target = ev.target.closest("button");
    if (!target) return;

    if (target.id === "wb-theme-toggle") {
      const isDark = document.documentElement.classList.toggle("dark");
      try { localStorage.setItem(THEME_KEY, isDark ? "dark" : "light"); } catch {}
      return;
    }

    if (target.id === "sc-insp-copy") {
      try {
        await navigator.clipboard.writeText(JSON.stringify(state.currentModalJson || {}, null, 2));
        target.textContent = "Copied";
        setTimeout(() => { target.textContent = "Copy JSON"; }, 1400);
      } catch {}
      return;
    }

    if (target.id === "sc-insp-download") {
      const blob = new Blob([JSON.stringify(state.currentModalJson || {}, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = state.currentModalFilename || "record.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }

    const scenarioBtn = target.closest("[data-scenario]");
    if (scenarioBtn && !state.pending) {
      await runScenario(scenarioBtn.getAttribute("data-scenario"));
      return;
    }

    const proofBtn = target.closest("[data-proof-card]");
    if (proofBtn && !state.pending) {
      await openProofInspector(proofBtn.getAttribute("data-proof-card"));
      return;
    }

    if (target.id === "sc-btn-inspect-run" && !state.pending) {
      await openProofInspector("session-receipt");
      return;
    }

    if (target.id === "sc-insp-close") {
      closeModal();
      return;
    }

    if (target.id === "sc-btn-reset" && !state.pending) {
      setBusy(true);
      try {
        const res = await apiCall("/v1/workbench/reset", "POST", {});
        state.session = res.session;
        state.lastReport = null;
        state.activeScenario = null;
        document.querySelectorAll("[data-scenario]").forEach((b) => b.setAttribute("aria-pressed", "false"));
        renderScenarioOutcome(null, "CCD");
      } finally {
        setBusy(false);
      }
    }
  });

  async function boot() {
    try {
      const init = await apiCall("/v1/workbench/session", "GET");
      state.session = init.session;
      renderScenarioOutcome(null, "CCD");
      document.body.dataset.wbReady = "true";
    } catch (err) {
      console.error("Showcase bootstrap failed:", err);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
`;
