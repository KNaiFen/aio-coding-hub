// GitHub Actions installs Playwright in an isolated runner directory.
import "./require-github-actions.mjs";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve, extname } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const { chromium } = await import(process.env.AIO_PLAYWRIGHT_MODULE ? pathToFileURL(process.env.AIO_PLAYWRIGHT_MODULE).href : "playwright");
const root = resolve("src-tauri/crates/aio-float/web");
const output = process.env.AIO_VISUAL_OUTPUT || "output/playwright/float";
await mkdir(output, { recursive: true });

const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname;
    const target = resolve(root, `.${pathname}`);
    if (!target.startsWith(`${root}/`) && !target.startsWith(`${root}\\`)) {
      response.writeHead(403).end();
      return;
    }
    const mime = {
      ".js": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".html": "text/html; charset=utf-8",
      ".ttf": "font/ttf",
      ".svg": "image/svg+xml",
      ".png": "image/png",
    }[extname(target)];
    const content = await readFile(target);
    response.writeHead(200, { "Content-Type": mime || "application/octet-stream" });
    response.end(content);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.AIO_CHROME_PATH || undefined, headless: true });

function installMockTauri() {
  const defaultFields = {
    headConcurrency: true, headCli: true, headCost: true, headTokens: true,
    capCli: true, capStrip: true, capSpeed: true, capCost: true,
    provStrip: true, provDual: true, provIqBadge: true, provMeter: true,
    provBalance: true, provOauth: true, provCircuit: true, provRank: false,
    reqRewrite: true, reqCompaction: true, reqRoute: true, reqSpeed: true,
    reqCost: true, reqFolder: false, reqTokens: false,
  };
  const config = {
    ip: "127.0.0.1",
    port: 13799,
    fontSize: 12,
    background: "#12161e",
    surface: "dark",
    opacity: 0.76,
    alwaysOnTop: true,
    clickThrough: false,
    locked: false,
    capsule: false,
    viewMode: "stack",
    reversed: false,
    sideRatio: 0.52,
    scope: "codex",
    bucketCount: 36,
    providerCount: 4,
    stripRatioPct: 52,
    pinAbnormal: false,
    requestCount: 5,
    width: 356,
    height: 540,
    x: 100,
    y: 100,
    capsuleWidth: 320,
    capsuleHeight: 44,
    capsuleX: 100,
    capsuleY: 60,
    fields: { ...defaultFields },
    hotkeys: {
      toggleVisible: null,
      toggleClickThrough: null,
      toggleCapsule: null,
      toggleLock: null,
    },
  };

  const hotkeysStatus = () => {
    const out = {};
    for (const k of ["toggleVisible", "toggleClickThrough", "toggleCapsule", "toggleLock"]) {
      out[k] = { registered: Boolean(config.hotkeys?.[k]) && !window.hotkeysSuspended, error: null };
    }
    return out;
  };

  const now = Date.now();
  const makeBuckets = (av12, iq12, count = 36, quarantined = false) => {
    const hours = 12;
    const stepMs = (hours * 3600_000) / count;
    const startBase = now - hours * 3600_000;
    const avBuckets = [];
    const iqBuckets = [];
    let okSum = 0;
    let failSum = 0;
    for (let i = 0; i < count; i += 1) {
      const idx = Math.min(11, Math.floor((i * 12) / count));
      const av = av12[idx];
      const iq = iq12[idx];
      const ok = av === "no_data" ? 0 : av === "healthy" ? 15 : av === "degraded" ? 8 : 2;
      const fail = av === "no_data" ? 0 : av === "healthy" ? 0 : av === "degraded" ? 2 : 6;
      okSum += ok;
      failSum += fail;
      const s = Math.round(startBase + i * stepMs);
      const e = Math.round(startBase + (i + 1) * stepMs);
      avBuckets.push({ startAtMs: s, endAtMs: e, successCount: ok, failureCount: fail, state: av });
      iqBuckets.push({
        startAtMs: s,
        endAtMs: e,
        effectiveVerdict: iq.replace("-cf", ""),
        isCarryForward: iq.endsWith("-cf"),
        latestScore: iq.startsWith("pass") ? 95 : iq.startsWith("degraded") ? 66 : iq.startsWith("fail") ? 42 : null,
        latestRunId: iq === "no_data" ? null : (quarantined ? 401 : 301),
      });
    }
    const runId = quarantined ? 401 : 301;
    const cases = quarantined
      ? [
          { caseName: "可选形状的糖果（原题 · 答案 21）", verdict: "fail", score: 0, judgeMode: "none", reason: "规则校验未通过", finishReason: "stop", responseModel: "gpt-4o-mini" },
          {
            caseName: "模型指纹验真（3 采样）",
            verdict: "fail",
            score: 0,
            judgeMode: "none",
            reason: "预期目标 model:gpt-5.4，实际判定为 gpt-4o-mini / gpt-4o，置信度 94.2%",
            fingerprint: {
              decision: "scored",
              expectedTarget: "model:gpt-5.4",
              minConfidence: 85,
              matchedExpected: false,
              predictedModel: "GPT-4o Mini",
              predictedFamily: "GPT-4o",
              confidence: 0.942,
              validSamples: 3,
              totalSamples: 3,
              topK: [
                { modelId: "gpt-4o-mini", modelName: "GPT-4o Mini", familyName: "GPT-4o", score: 0.98, probability: 0.942 },
                { modelId: "gpt-5.4-mini", modelName: "GPT-5.4 Mini", familyName: "GPT-5", score: 0.42, probability: 0.041 },
              ],
            },
          },
        ]
      : [
          { caseName: "糖果分配逻辑测试", verdict: "pass", score: 100, judgeMode: "none", reason: "规则校验通过", finishReason: "stop", responseModel: "gpt-5.4-high" },
          { caseName: "鹈鹕骑自行车", verdict: "pass", score: 92, judgeMode: "visual", reason: "构图完整，车轮与脚踏平滑循环动画" },
          {
            caseName: "模型指纹验真（3 采样）",
            verdict: "pass",
            score: 100,
            judgeMode: "none",
            reason: "指纹与预期模型匹配",
            fingerprint: {
              decision: "scored",
              expectedTarget: "model:gpt-5.4",
              minConfidence: 85,
              matchedExpected: true,
              predictedModel: "GPT-5.4",
              predictedFamily: "GPT-5",
              confidence: 0.968,
              validSamples: 3,
              totalSamples: 3,
              topK: [
                { modelId: "gpt-5.4", modelName: "GPT-5.4", familyName: "GPT-5", score: 0.99, probability: 0.968 },
                { modelId: "gpt-5.3", modelName: "GPT-5.3", familyName: "GPT-5", score: 0.61, probability: 0.024 },
              ],
            },
          },
        ];
    return {
      availability: { hours, bucketMinutes: Math.round((hours * 60) / count), successCount: okSum, failureCount: failSum, buckets: avBuckets },
      iq: {
        hours,
        bucketMinutes: Math.round((hours * 60) / count),
        activeIntervalMinutes: 20,
        isQuarantined: quarantined,
        quarantineExpiresAtUnix: quarantined ? Math.floor(now / 1000) + 720 : null,
        latestVerdict: quarantined ? "fail" : iqBuckets[iqBuckets.length - 1].effectiveVerdict,
        latestScore: quarantined ? 42 : iqBuckets[iqBuckets.length - 1].latestScore,
        latestModel: "gpt-5.4-high",
        latestRunId: runId,
        latestFinishedAtMs: now - 360_000,
        activeRun: null,
        buckets: iqBuckets,
        runs: [
          {
            runId,
            finishedAtMs: now - 360_000,
            testedModel: "gpt-5.4-high",
            cases,
          },
        ],
      },
    };
  };

  const b1 = makeBuckets(
    ["healthy", "healthy", "healthy", "healthy", "healthy", "degraded", "healthy", "healthy", "healthy", "healthy", "healthy", "healthy"],
    ["pass-cf", "pass-cf", "pass", "pass-cf", "pass-cf", "pass", "pass-cf", "pass-cf", "pass", "pass-cf", "pass-cf", "pass"],
  );
  const b2 = makeBuckets(
    ["healthy", "healthy", "healthy", "healthy", "healthy", "healthy", "healthy", "healthy", "healthy", "healthy", "healthy", "healthy"],
    ["pass-cf", "pass", "pass-cf", "pass-cf", "pass-cf", "pass", "pass-cf", "pass-cf", "pass-cf", "pass", "pass-cf", "pass-cf"],
  );
  const b3 = makeBuckets(
    ["healthy", "healthy", "degraded", "healthy", "healthy", "unhealthy", "degraded", "healthy", "healthy", "degraded", "unhealthy", "no_data"],
    ["pass", "pass-cf", "pass-cf", "degraded", "degraded-cf", "degraded-cf", "pass", "pass-cf", "truncated", "degraded-cf", "review", "judge_error"],
  );
  const b4 = makeBuckets(
    ["healthy", "healthy", "healthy", "degraded", "healthy", "healthy", "unhealthy", "healthy", "healthy", "healthy", "healthy", "healthy"],
    ["pass", "pass-cf", "degraded", "degraded-cf", "fail", "fail-cf", "fail", "fail-cf", "fail", "fail-cf", "fail", "fail-cf"],
    36,
    true,
  );
  b3.iq.activeRun = { phase: "testing", stepIndex: 1, stepTotal: 3, testedModel: "gpt-5.4-high", startedAtMs: now - 4000 };

  const snapshot = {
    protocolVersion: 1,
    generatedAtMs: now,
    scope: "codex",
    gateway: { running: true, port: 37123 },
    preferredProvider: { available: true, value: { cliKey: "codex", providerName: "主力中转", circuitState: "closed" } },
    activeInferenceCount: 2,
    today: { available: true, value: { totalTokens: 4_200_000, costUsd: 1.84 } },
    activeRequests: {
      available: true,
      value: [
        {
          key: "req-active-1",
          state: "active",
          cliKey: "codex",
          method: "POST",
          path: "/v1/responses",
          model: "gpt-5.4-high",
          providerName: "主力中转",
          status: null,
          errorCode: null,
          interrupted: false,
          createdAtMs: now - 3400,
          lastActivityMs: now - 100,
          durationMs: 3400,
          ttfbMs: 410,
          livePhase: "streaming",
          attemptCount: 1,
          retryCount: 0,
          providerSwitchCount: 0,
          hasFailover: false,
          sessionReuse: true,
          folderName: "aio-coding-hub",
          usage: { inputTokens: 32400, outputTokens: 230, totalTokens: 32630, cacheReadTokens: 118000, cacheCreationTokens: null },
          costUsd: null,
          route: [{ providerName: "主力中转", attempts: 1, skipped: false, ok: false, status: null, errorCode: null }],
          contextCompaction: null,
          requestedReasoningEffort: "high",
          configuredModelRoute: null,
        },
      ],
    },
    recentRequests: {
      available: true,
      value: [
        {
          key: "req-term-1",
          state: "terminal",
          cliKey: "codex",
          method: "POST",
          path: "/v1/responses",
          model: "gpt-5.4",
          providerName: "主力中转",
          status: 200,
          errorCode: null,
          interrupted: false,
          createdAtMs: now - 14000,
          lastActivityMs: now - 11600,
          durationMs: 2400,
          ttfbMs: 620,
          finalUpstreamAttemptDurationMs: 25600,
          finalUpstreamAttemptTimingVersion: 1,
          attemptCount: 1,
          retryCount: 0,
          providerSwitchCount: 0,
          hasFailover: false,
          sessionReuse: true,
          folderName: "aio-coding-hub",
          usage: { inputTokens: 48200, outputTokens: 1900, totalTokens: 50100, cacheReadTokens: 182000, cacheCreationTokens: 4100 },
          costUsd: 0.031,
          route: [{ providerName: "主力中转", attempts: 1, skipped: false, ok: true, status: 200, errorCode: null }],
          contextCompaction: { mode: "local", implementation: "auto", trigger: "threshold", reason: "tokens", phase: "pre", strategy: "trim" },
          requestedReasoningEffort: "high",
          configuredModelRoute: { sourceModel: "gpt-5.4", effectiveModel: "gpt-5.4-codex", reasoningEffort: "xhigh", policySource: "provider", modelApplied: true, reasoningEffortApplied: true },
        },
        {
          key: "req-term-2",
          state: "terminal",
          cliKey: "codex",
          method: "POST",
          path: "/v1/responses",
          model: "gpt-5.4",
          providerName: "官方 Codex",
          status: 200,
          errorCode: null,
          interrupted: false,
          createdAtMs: now - 62000,
          lastActivityMs: now - 58000,
          durationMs: 4100,
          ttfbMs: 1800,
          upstreamStreamDurationMs: 1280,
          upstreamStreamTimingVersion: 1,
          timing: {
            gatewayPrepareMs: 12,
            finalAttemptSendOffsetMs: 740,
            connectWaitMs: 95,
            uploadMs: 140,
            responseHeadersMs: 1450,
            firstOutputMs: 1980,
            requestWireBytes: 24576,
          },
          finalUpstreamAttemptDurationMs: 16150,
          finalUpstreamAttemptTimingVersion: 1,
          attemptCount: 2,
          retryCount: 1,
          providerSwitchCount: 1,
          hasFailover: true,
          sessionReuse: false,
          folderName: "web-client",
          usage: { inputTokens: 22100, outputTokens: 840, totalTokens: 22940, cacheReadTokens: 64000, cacheCreationTokens: null },
          costUsd: 0.018,
          route: [
            { providerName: "公益节点", attempts: 1, skipped: true, ok: false, status: null, errorCode: "IQ_QUARANTINE" },
            { providerName: "备用中转站·亚洲专线", attempts: 2, skipped: false, ok: false, status: 502, errorCode: "BAD_GATEWAY" },
            { providerName: "官方 Codex", attempts: 1, skipped: false, ok: true, status: 200, errorCode: null },
          ],
          contextCompaction: null,
          requestedReasoningEffort: null,
          configuredModelRoute: null,
        },
        {
          key: "req-term-3",
          state: "terminal",
          cliKey: "codex",
          method: "POST",
          path: "/v1/responses",
          model: "gpt-5.4-mini",
          providerName: "公益节点",
          status: 429,
          errorCode: "RATE_LIMIT",
          interrupted: false,
          createdAtMs: now - 180000,
          lastActivityMs: now - 179690,
          durationMs: 310,
          ttfbMs: null,
          attemptCount: 1,
          retryCount: 0,
          providerSwitchCount: 0,
          hasFailover: false,
          sessionReuse: false,
          folderName: "scripts",
          usage: null,
          costUsd: null,
          route: [
            { providerName: "备用中转站·亚洲专线", attempts: 1, skipped: true, ok: false, status: null, errorCode: "COOLDOWN" },
            { providerName: "公益节点", attempts: 1, skipped: false, ok: false, status: 429, errorCode: "RATE_LIMIT" },
          ],
          contextCompaction: null,
          requestedReasoningEffort: null,
          configuredModelRoute: null,
        },
        ...Array.from({ length: 8 }, (_, idx) => ({
          key: `req-term-extra-${idx + 4}`,
          state: "terminal",
          cliKey: "codex",
          method: "POST",
          path: "/v1/responses",
          model: idx % 2 === 0 ? "gpt-5.4" : "gpt-5.4-mini",
          providerName: idx % 2 === 0 ? "主力中转" : "官方 Codex",
          status: 200,
          errorCode: null,
          interrupted: false,
          createdAtMs: now - (240 + idx * 45) * 1000,
          lastActivityMs: now - (238 + idx * 45) * 1000,
          durationMs: 1800 + idx * 120,
          ttfbMs: 420 + idx * 30,
          upstreamStreamDurationMs: 1100 + idx * 60,
          upstreamStreamTimingVersion: 1,
          finalUpstreamAttemptDurationMs: 14000,
          finalUpstreamAttemptTimingVersion: 1,
          attemptCount: 1,
          retryCount: 0,
          providerSwitchCount: 0,
          hasFailover: false,
          sessionReuse: true,
          folderName: "aio-coding-hub",
          usage: { inputTokens: 16000, outputTokens: 640, totalTokens: 16640, cacheReadTokens: 42000, cacheCreationTokens: null },
          costUsd: 0.012,
          route: [{ providerName: idx % 2 === 0 ? "主力中转" : "官方 Codex", attempts: 1, skipped: false, ok: true, status: 200, errorCode: null }],
          contextCompaction: null,
          requestedReasoningEffort: null,
          configuredModelRoute: null,
        })),
      ],
    },
    providers: {
      available: true,
      value: {
        truncated: false,
        items: [
          {
            providerId: 1, cliKey: "codex", providerName: "主力中转", routeRank: 1,
            providerEnabled: true, routeEnabled: true, authKind: "api_key", preferred: true,
            eligibility: "ready", circuitState: "closed", circuitFailureCount: 0, circuitFailureThreshold: 5,
            recoverAtUnix: null,
            spendWindows: [
              { window: "5h", usageUsd: 6.4, limitUsd: 15 },
              { window: "daily", usageUsd: 18.2, limitUsd: 30 },
              { window: "monthly", usageUsd: 142, limitUsd: 300 },
            ],
            oauthQuota: null,
            accountUsage: { state: "available", amount: 42.5, unit: "USD", lastFetchedAtUnix: Math.floor(now / 1000) - 300 },
            ...b1,
          },
          {
            providerId: 2, cliKey: "codex", providerName: "官方 Codex", routeRank: 2,
            providerEnabled: true, routeEnabled: true, authKind: "oauth", preferred: false,
            eligibility: "ready", circuitState: "closed", circuitFailureCount: 0, circuitFailureThreshold: 5,
            recoverAtUnix: null,
            spendWindows: [],
            oauthQuota: {
              shortLabel: "OAuth",
              fiveHourText: "剩64%",
              weeklyText: "剩81%",
              fiveHourResetAtUnix: Math.floor(now / 1000) + 8040,
              weeklyResetAtUnix: Math.floor(now / 1000) + 345600,
              checkedAtUnix: Math.floor(now / 1000) - 120,
            },
            accountUsage: null,
            ...b2,
          },
          {
            providerId: 3, cliKey: "codex", providerName: "备用中转站·亚洲专线", routeRank: 3,
            providerEnabled: true, routeEnabled: true, authKind: "api_key", preferred: false,
            eligibility: "cooldown", circuitState: "half_open", circuitFailureCount: 2, circuitFailureThreshold: 5,
            recoverAtUnix: Math.floor(now / 1000) + 38,
            spendWindows: [
              { window: "5h", usageUsd: 1.9, limitUsd: 8 },
              { window: "daily", usageUsd: 4.1, limitUsd: 20 },
              { window: "monthly", usageUsd: 88.4, limitUsd: 120 },
            ],
            oauthQuota: {
              shortLabel: "OAuth",
              fiveHourText: "剩12%",
              weeklyText: "剩45%",
              fiveHourResetAtUnix: Math.floor(now / 1000) + 2700,
              weeklyResetAtUnix: Math.floor(now / 1000) + 259200,
              checkedAtUnix: Math.floor(now / 1000) - 60,
            },
            accountUsage: { state: "available", amount: 12.8, unit: "USD", lastFetchedAtUnix: Math.floor(now / 1000) - 180 },
            ...b3,
          },
          {
            providerId: 4, cliKey: "codex", providerName: "公益节点", routeRank: 4,
            providerEnabled: true, routeEnabled: true, authKind: "api_key", preferred: false,
            eligibility: "ready", circuitState: "closed", circuitFailureCount: 1, circuitFailureThreshold: 5,
            recoverAtUnix: null,
            spendWindows: [],
            oauthQuota: null,
            accountUsage: null,
            ...b4,
          },
        ],
      },
    },
  };

  const probeStates = {
    "1": { probePending: false, probeOk: true, probeLatencyMs: 298, probeStatus: 200, probeError: null, probeAtMs: now - 720_000, iqPending: false, iqError: null, iqMessage: null },
    "3": { probePending: false, probeOk: false, probeLatencyMs: null, probeStatus: 502, probeError: "Bad Gateway: upstream reset connection unexpectedly", probeAtMs: now - 180_000, iqPending: false, iqError: null, iqMessage: "已触发检测" },
  };

  const listeners = new Map();
  const statePayload = () => ({
    snapshot,
    config,
    connected: true,
    hasToken: true,
    error: window.floatError ?? null,
    probeStates,
    generation: window.floatGeneration,
    macos: false,
  });

  window.floatCalls = [];
  window.floatConfig = config;
  window.floatSnapshot = snapshot;
  window.floatProbeStates = probeStates;
  window.floatGeneration = 7;
  window.floatError = null;
  window.connectionFailure = null;
  window.hotkeysSuspended = false;
  window.__emitFloatEvent = (name, payload) => {
    const arr = listeners.get(name) || [];
    for (const fn of arr) fn({ event: name, payload });
  };

  function applyPatch(patch) {
    if (!patch || typeof patch !== "object") return config;
    const { fields, hotkeys, ...rest } = patch;
    Object.assign(config, rest);
    if (fields && typeof fields === "object") Object.assign(config.fields, fields);
    if (hotkeys && typeof hotkeys === "object") Object.assign(config.hotkeys, hotkeys);
    return structuredClone(config);
  }

  window.__TAURI__ = {
    core: {
      invoke: async (command, args) => {
        window.floatCalls.push({ command, args });
        if (command === "float_state") return statePayload();
        if (command === "float_settings") {
          return {
            config: structuredClone(config),
            hasToken: true,
            error: window.floatError,
            hotkeysStatus: hotkeysStatus(),
            macos: false,
          };
        }
        if (command === "float_connect") {
          if (window.connectionFailure) throw window.connectionFailure;
          return undefined;
        }
        if (command === "float_update_config") {
          const updated = applyPatch(args?.patch);
          window.__emitFloatEvent("float-config", updated);
          window.__emitFloatEvent("float-hotkeys", hotkeysStatus());
          window.__emitFloatEvent("float-state", statePayload());
          return updated;
        }
        if (command === "float_hotkeys_suspend") {
          window.hotkeysSuspended = Boolean(args?.suspended);
          const status = hotkeysStatus();
          window.__emitFloatEvent("float-hotkeys", status);
          return status;
        }
        if (command === "float_set_content_bounds") {
          return undefined;
        }
        if (command === "float_toggle_capsule") {
          config.capsule = !config.capsule;
          window.__emitFloatEvent("float-state", statePayload());
          return structuredClone(config);
        }
        if (command === "float_set_scope") {
          config.scope = args.scope;
          snapshot.scope = args.scope;
          window.__emitFloatEvent("float-state", statePayload());
          return structuredClone(config);
        }
        if (command === "float_toggle_lock") {
          config.locked = !config.locked;
          window.__emitFloatEvent("float-state", statePayload());
          return structuredClone(config);
        }
        if (command === "float_probe_provider") {
          probeStates[String(args.providerId)] = { ...probeStates[String(args.providerId)], probePending: true };
          window.__emitFloatEvent("float-state", statePayload());
          return undefined;
        }
        if (command === "float_test_iq_provider") {
          probeStates[String(args.providerId)] = { ...probeStates[String(args.providerId)], iqPending: true, iqMessage: null };
          window.__emitFloatEvent("float-state", statePayload());
          return undefined;
        }
        if (["float_menu", "float_open_settings", "float_popover_show", "float_popover_resize", "float_popover_hide", "float_popover_pin"].includes(command)) {
          return undefined;
        }
        throw new Error(`Unexpected command: ${command}`);
      },
    },
    window: {
      getCurrentWindow: () => ({
        startDragging: async () => { window.floatCalls.push({ command: "drag" }); },
        startResizeDragging: async (edge) => { window.floatCalls.push({ command: "resize", edge }); },
      }),
    },
    event: {
      listen: async (name, handler) => {
        if (!listeners.has(name)) listeners.set(name, []);
        listeners.get(name).push(handler);
        return () => {};
      },
    },
  };
}

try {
  const errors = [];
  const consoleErrors = [];
  const attachErrorGuards = (page) => {
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
  };

  // ── 1) Main Float Window: Multi-viewport, DPI, Materials, Layouts, Buckets & Hover Preservation ──
  for (const [width, height, scale] of [[356, 540, 1], [260, 420, 1], [640, 460, 2]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
    attachErrorGuards(page);
    await page.addInitScript(installMockTauri);
    await page.goto(`${baseUrl}/index.html`);
    await page.waitForFunction(() => document.querySelectorAll(".prov-tile").length === 4 && document.fonts.check("12px Cascadia"));
    await page.waitForTimeout(260);

    // Zero horizontal overflow check
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `main overflow at ${width}x${height}`);
    // Default 36 buckets on expanded view
    assert.equal(await page.evaluate(() => document.querySelector(".prov-tile .dual-strip")?.children.length), 36, "expanded default must have 36 buckets");
    // No bare monospace font in computed styles
    assert.equal(await page.evaluate(() => /,\s*monospace\b/i.test(getComputedStyle(document.querySelector(".num")).fontFamily)), false, "must not fall back to bare monospace");
    // Active request rail shimmer must stay clipped inside the 2px .req-rail container
    assert.equal(await page.evaluate(() => {
      const row = document.querySelector(".req-row.is-active");
      const rail = row?.querySelector(":scope > .req-rail");
      if (!row || !rail) return false;
      const rowRect = row.getBoundingClientRect();
      const railRect = rail.getBoundingClientRect();
      const cs = getComputedStyle(rail);
      return (
        cs.overflow === "hidden" &&
        cs.contain.includes("paint") &&
        railRect.width > 0 &&
        railRect.top >= rowRect.top &&
        railRect.bottom <= rowRect.bottom
      );
    }), true, "active request rail must clip shimmer inside row bounds");

    await page.screenshot({ path: `${output}/dashboard-dark-${width}-${scale}x.png`, omitBackground: true });

    // Requests card must render all snapshot items & scroll smoothly without ugly scrollbar chrome,
    // and dashboard must report bounded content size via float_set_content_bounds.
    if (width === 356) {
      const scrollMetrics = await page.evaluate(() => {
        const zone = document.querySelector(".zone-requests");
        const count = document.querySelectorAll(".req-row").length;
        const canScroll = zone && zone.scrollHeight > zone.clientHeight;
        const cs = zone ? getComputedStyle(zone) : null;
        if (zone) zone.scrollTop = 60;
        const moved = zone ? zone.scrollTop > 0 : false;
        if (zone) zone.scrollTop = 0;
        const boundsCall = window.floatCalls.find((c) => c.command === "float_set_content_bounds");
        return {
          count,
          canScroll,
          moved,
          scrollbarWidth: cs?.scrollbarWidth,
          maxWidth: boundsCall?.args?.maxWidth,
          maxHeight: boundsCall?.args?.maxHeight,
        };
      });
      assert.equal(scrollMetrics.count, 12, "all 12 mock requests should be rendered for scrolling");
      assert.equal(scrollMetrics.canScroll && scrollMetrics.moved, true, "requests zone must scroll vertically");
      assert.equal(scrollMetrics.scrollbarWidth, "none", "requests scrollbar must be hidden");
      assert.equal(scrollMetrics.maxWidth <= 560 && scrollMetrics.maxHeight > 200, true, "content bounds must clamp window resize");

      // New request arrival: prepends cleanly, pushes old rows down, and clears compositor styles after animation.
      await page.evaluate(() => {
        const fresh = structuredClone(window.floatSnapshot.activeRequests.value[0]);
        fresh.key = "req-active-pushed-new";
        fresh.model = "gpt-5.4-xhigh";
        window.floatSnapshot.activeRequests.value.unshift(fresh);
        window.__emitFloatEvent("float-state", {
          snapshot: window.floatSnapshot,
          config: window.floatConfig,
          connected: true,
          hasToken: true,
          error: null,
          probeStates: window.floatProbeStates,
          generation: window.floatGeneration,
          macos: false,
        });
      });
      await page.waitForTimeout(340);
      const pushedTopKey = await page.evaluate(() => {
        const first = document.querySelector(".req-row");
        return {
          key: first?.getAttribute("data-req-key"),
          transform: first?.style.transform,
          opacity: first?.style.opacity,
        };
      });
      assert.equal(pushedTopKey.key, "req-active-pushed-new", "new request must prepend at top");
      assert.equal(pushedTopKey.transform === "" && pushedTopKey.opacity === "", true, "FLIP inline styles must clean up after animation");
      await page.evaluate(() => {
        window.floatSnapshot.activeRequests.value.shift();
      });
    }

    // Light & HUD materials (including auto-HUD on clickThrough)
    await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { surface: "light" } }));
    await page.waitForFunction(() => document.getElementById("prov-card").classList.contains("surf-light"));
    await page.waitForTimeout(200);
    if (width === 356) await page.screenshot({ path: `${output}/dashboard-light-${width}-${scale}x.png`, omitBackground: true });

    await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { surface: "dark", clickThrough: true } }));
    await page.waitForFunction(() => document.getElementById("prov-card").classList.contains("surf-hud"));
    await page.waitForTimeout(160);
    if (width === 356) await page.screenshot({ path: `${output}/dashboard-hud-${width}-${scale}x.png`, omitBackground: true });
    await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { clickThrough: false } }));

    // 12 vs 36 buckets switching
    await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { bucketCount: 12 } }));
    await page.waitForFunction(() => document.querySelector(".prov-tile .dual-strip")?.children.length === 12);
    if (width === 356) await page.screenshot({ path: `${output}/dashboard-12b-${width}-${scale}x.png`, omitBackground: true });
    await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { bucketCount: 36 } }));

    // Pin abnormal ordering
    await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { pinAbnormal: true } }));
    await page.waitForFunction(() => document.querySelector(".prov-tile")?.getAttribute("data-pid") === "3");
    await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { pinAbnormal: false } }));

    // Side, providers-only, requests-only & reversed layouts
    if (width === 640) {
      await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { viewMode: "side", sideRatio: 0.56 } }));
      await page.waitForFunction(() => document.getElementById("hud-group").classList.contains("layout-side"));
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "side layout overflow");
      await page.screenshot({ path: `${output}/side-${width}-${scale}x.png`, omitBackground: true });

      await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { reversed: true } }));
      await page.waitForFunction(() => document.getElementById("hud-group").children[0].id === "req-card");
      await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { viewMode: "providers", reversed: false } }));
      await page.waitForFunction(() => document.getElementById("req-card").hidden && !document.getElementById("prov-card").hidden);
      await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { viewMode: "requests" } }));
      await page.waitForFunction(() => document.getElementById("prov-card").hidden && !document.getElementById("req-card").hidden);
      await page.evaluate(() => window.__TAURI__.core.invoke("float_update_config", { patch: { viewMode: "stack" } }));
    }

    // Dynamic float-state push preserves hovered DOM node identity
    if (width === 356) {
      await page.hover('.prov-tile[data-pid="1"]');
      await page.waitForFunction(() => document.querySelector('.prov-tile[data-pid="1"]').classList.contains("is-hovered"));
      const sameNode = await page.evaluate(() => {
        const before = document.querySelector('.prov-tile[data-pid="1"]');
        window.floatSnapshot.activeInferenceCount = 5;
        window.__emitFloatEvent("float-state", {
          snapshot: window.floatSnapshot,
          config: window.floatConfig,
          connected: true,
          hasToken: true,
          error: null,
          probeStates: window.floatProbeStates,
          generation: window.floatGeneration,
          macos: false,
        });
        const after = document.querySelector('.prov-tile[data-pid="1"]');
        return before === after && after.classList.contains("is-hovered");
      });
      assert.equal(sameNode, true, "float-state push must preserve hovered provider node");
      assert.equal(await page.evaluate(() => window.floatCalls.some((c) => c.command === "float_popover_show")), true, "hover must call float_popover_show");
    }

    // Offline/stale retention bar
    await page.evaluate(() => {
      window.floatError = "连接失败：无法访问提供数据的电脑";
      window.__emitFloatEvent("float-state", { error: window.floatError });
    });
    await page.waitForFunction(() => !document.getElementById("status-bar").hidden && document.querySelectorAll(".prov-tile").length === 4);
    if (width === 356) await page.screenshot({ path: `${output}/offline-${width}-${scale}x.png`, omitBackground: true });
    await page.evaluate(() => {
      window.floatError = null;
      window.__emitFloatEvent("float-state", { error: null });
    });

    // Keyboard shortcuts & lock disabling drag/resize
    await page.keyboard.press("l");
    await page.waitForFunction(() => document.body.classList.contains("locked"));
    await page.evaluate(() => {
      window.floatCalls = [];
      document.querySelector(".hud-head").dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true }));
      document.querySelector("[data-edge]").dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true }));
    });
    assert.equal(await page.evaluate(() => window.floatCalls.some((c) => c.command === "drag" || c.command === "resize")), false, "locked window must disable drag/resize");
    await page.keyboard.press("l");
    await page.waitForFunction(() => !document.body.classList.contains("locked"));
    await page.evaluate(() => {
      window.floatCalls = [];
      document.querySelector(".hud-head").dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true }));
      document.querySelector("[data-edge]").dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true }));
    });
    await page.waitForFunction(() => window.floatCalls.some((c) => c.command === "drag") && window.floatCalls.some((c) => c.command === "resize"));

    await page.keyboard.press("Tab");
    await page.waitForFunction(() => window.floatConfig.scope === "claude");
    await page.keyboard.press("Control+=");
    await page.waitForFunction(() => window.floatConfig.fontSize === 13);
    await page.keyboard.press("m");
    await page.waitForFunction(() => window.floatConfig.viewMode === "side");
    await page.keyboard.press("s");
    await page.waitForFunction(() => window.floatConfig.reversed === true);
    await page.keyboard.press("c");
    await page.waitForFunction(() => window.floatConfig.capsule === true && !document.getElementById("capsule").hidden);
    await page.mouse.click(width / 2, height / 2, { button: "right" });
    await page.waitForFunction(() => window.floatCalls.some((c) => c.command === "float_menu"));

    await page.close();
  }

  // ── 2) Capsule Viewport: FIXED 12 buckets even when expanded bucketCount === 36 ──
  {
    const page = await browser.newPage({ viewport: { width: 320, height: 44 }, deviceScaleFactor: 1 });
    attachErrorGuards(page);
    await page.addInitScript(installMockTauri);
    await page.addInitScript(() => {
      window.floatConfig.capsule = true;
      window.floatConfig.bucketCount = 36;
    });
    await page.goto(`${baseUrl}/index.html`);
    await page.waitForFunction(() => !document.getElementById("capsule").hidden && document.fonts.check("12px Cascadia"));
    await page.waitForTimeout(220);
    assert.equal(await page.evaluate(() => document.querySelectorAll("#capsule .dual-cell").length), 12, "capsule must always stay fixed at 12 buckets");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "capsule overflow");
    await page.screenshot({ path: `${output}/capsule-320-1x.png`, omitBackground: true });
    await page.close();
  }

  // ── 3) External Popover: Strict 0px Horizontal Overflow + Action Wing Probe/IQ + Three Views ──
  {
    const page = await browser.newPage({ viewport: { width: 292, height: 420 }, deviceScaleFactor: 1 });
    attachErrorGuards(page);
    await page.addInitScript(installMockTauri);
    await page.goto(`${baseUrl}/popover.html`);
    await page.waitForFunction(() => document.fonts.check("12px Cascadia"));

    const assertNoPopoverOverflow = async (label) => {
      const metrics = await page.evaluate(() => {
        const card = document.getElementById("inspector");
        const cardRect = card.getBoundingClientRect();
        const docOverflow = document.documentElement.scrollWidth > innerWidth;
        const cardOverflow = card.scrollWidth > card.clientWidth;
        const offenders = [];
        for (const node of card.querySelectorAll(".ins-row, .ins-v, .ins-seg, .ins-row-split, .ins-hop, .ins-note, .iq-case-item, .iq-case-hd, .iq-case-reason, .iq-fp-box, .wf-wrap, .wf-item")) {
          const rect = node.getBoundingClientRect();
          if (rect.width > 0 && rect.right > cardRect.right + 0.5) {
            offenders.push(`${node.className}: right=${rect.right.toFixed(1)} > ${cardRect.right.toFixed(1)}`);
          }
        }
        return { docOverflow, cardOverflow, offenders };
      });
      assert.equal(metrics.docOverflow, false, `${label}: doc horizontal overflow`);
      assert.equal(metrics.cardOverflow, false, `${label}: card horizontal overflow`);
      assert.deepEqual(metrics.offenders, [], `${label}: clipped/overflowing elements`);
    };

    const syncViewportToMeasuredHeight = async (seq, label, expectFullFit = true) => {
      await page.waitForFunction((targetSeq) => window.floatCalls.some((c) => c.command === "float_popover_resize" && c.args.seq === targetSeq && c.args.height > 40), seq);
      const measuredHeight = await page.evaluate((targetSeq) => {
        const calls = window.floatCalls.filter((c) => c.command === "float_popover_resize" && c.args.seq === targetSeq);
        return calls[calls.length - 1]?.args?.height || 0;
      }, seq);
      assert.equal(measuredHeight > 40, true, `${label}: invalid measured height ${measuredHeight}`);
      await page.setViewportSize({ width: 292, height: measuredHeight });
      await page.waitForTimeout(80);
      if (expectFullFit) {
        const fit = await page.evaluate(() => {
          const card = document.getElementById("inspector");
          const cardRect = card.getBoundingClientRect();
          const lastHop = card.querySelector(".ins-hop:last-of-type");
          const lastHopBottom = lastHop ? lastHop.getBoundingClientRect().bottom : cardRect.bottom;
          return {
            scrollHeight: card.scrollHeight,
            clientHeight: card.clientHeight,
            cardBottom: cardRect.bottom,
            innerHeight: window.innerHeight,
            lastHopBottom,
          };
        });
        assert.equal(
          fit.scrollHeight <= fit.clientHeight,
          true,
          `${label}: popover must show full content without vertical scroll (scrollHeight=${fit.scrollHeight} > clientHeight=${fit.clientHeight}, viewport=${fit.innerHeight})`,
        );
        assert.equal(
          fit.cardBottom <= fit.innerHeight + 0.5 && fit.lastHopBottom <= fit.cardBottom + 0.5,
          true,
          `${label}: bottom content clipped (lastHop=${fit.lastHopBottom.toFixed(1)}, card=${fit.cardBottom.toFixed(1)}, vh=${fit.innerHeight})`,
        );
      }
      return measuredHeight;
    };

    // Provider detail view (heaviest case: long name + 3 spend windows + OAuth 5h/weekly + cooldown + 502 error)
    await page.evaluate(() => {
      const p = window.floatSnapshot.providers.value.items[2];
      window.__emitFloatEvent("float-popover-update", {
        seq: 1,
        generation: 7,
        side: "left",
        surface: "dark",
        opacity: 0.76,
        fontSize: 12,
        probeStates: window.floatProbeStates,
        payload: { kind: "provider", provider: p, bucketCount: 36, nowMs: window.floatSnapshot.generatedAtMs },
      });
    });
    await page.waitForFunction(() => !document.getElementById("popover-stack").hidden && !document.getElementById("outer-wing").hidden);
    await page.waitForTimeout(220);
    await syncViewportToMeasuredHeight(1, "popover-provider", true);
    await assertNoPopoverOverflow("popover-provider");
    assert.equal(await page.evaluate(() => {
      const text = document.getElementById("inspector").textContent || "";
      return (
        document.querySelectorAll(".iq-case-item").length === 3 &&
        document.querySelectorAll(".iq-fp-box").length === 1 &&
        !text.includes("代码与推理均达标") &&
        !text.includes("延续最近一次")
      );
    }), true, "provider popover must show raw IQ case results without synthetic summaries");
    await page.screenshot({ path: `${output}/popover-provider-1x.png`, omitBackground: true });

    // Constrained screen-height fallback: wing stays visible and inspector scrolls inside viewport
    await page.setViewportSize({ width: 292, height: 180 });
    await page.waitForTimeout(60);
    assert.equal(await page.evaluate(() => {
      const wing = document.getElementById("outer-wing").getBoundingClientRect();
      const card = document.getElementById("inspector");
      const cardRect = card.getBoundingClientRect();
      return wing.height >= 20 && cardRect.bottom <= window.innerHeight + 0.5 && card.scrollHeight > card.clientHeight;
    }), true, "popover taller than screen work area must keep action wing intact and scroll inside inspector");
    await page.setViewportSize({ width: 292, height: 420 });

    // Trigger probe button & verify generation passed
    await page.getByRole("button", { name: "502" }).click();
    await page.waitForFunction(() => window.floatCalls.some((c) => c.command === "float_probe_provider" && c.args.providerId === 3 && c.args.generation === 7));

    // Clear activeRun to test IQ button click
    await page.evaluate(() => {
      const p = structuredClone(window.floatSnapshot.providers.value.items[0]);
      window.__emitFloatEvent("float-popover-update", {
        seq: 2,
        generation: 7,
        side: "right",
        surface: "dark",
        opacity: 0.76,
        fontSize: 12,
        probeStates: window.floatProbeStates,
        payload: { kind: "provider", provider: p, bucketCount: 36, nowMs: window.floatSnapshot.generatedAtMs },
      });
    });
    await page.waitForTimeout(140);
    await page.getByRole("button", { name: "测降智" }).click();
    await page.waitForFunction(() => window.floatCalls.some((c) => c.command === "float_test_iq_provider" && c.args.providerId === 1 && c.args.generation === 7));

    // Bucket detail view
    await page.evaluate(() => {
      const p = window.floatSnapshot.providers.value.items[2];
      window.__emitFloatEvent("float-popover-update", {
        seq: 3,
        generation: 7,
        side: "left",
        surface: "dark",
        opacity: 0.76,
        fontSize: 12,
        probeStates: window.floatProbeStates,
        payload: {
          kind: "bucket",
          provider: p,
          bucketIndex: 25,
          availabilityBucket: p.availability.buckets[25],
          iqBucket: p.iq.buckets[25],
          bucketCount: 36,
          hours: 12,
          nowMs: window.floatSnapshot.generatedAtMs,
        },
      });
    });
    await page.waitForTimeout(160);
    await syncViewportToMeasuredHeight(3, "popover-bucket", true);
    await assertNoPopoverOverflow("popover-bucket");
    assert.equal(await page.evaluate(() => document.querySelectorAll(".iq-case-item").length === 3), true, "bucket popover must show raw IQ case results");
    await page.screenshot({ path: `${output}/popover-bucket-1x.png`, omitBackground: true });

    // Request detail view (action wing MUST be hidden, multi-colored timing waterfall & bottom route hops MUST fit with 0 vertical scroll)
    await page.setViewportSize({ width: 292, height: 220 });
    await page.evaluate(() => {
      const r = window.floatSnapshot.recentRequests.value[1];
      window.__emitFloatEvent("float-popover-update", {
        seq: 4,
        generation: 7,
        side: "left",
        surface: "dark",
        opacity: 0.76,
        fontSize: 12,
        probeStates: window.floatProbeStates,
        payload: { kind: "request", request: r, nowMs: window.floatSnapshot.generatedAtMs },
      });
    });
    await page.waitForFunction(() => document.getElementById("outer-wing").hidden);
    await page.waitForTimeout(160);
    await syncViewportToMeasuredHeight(4, "popover-request", true);
    await assertNoPopoverOverflow("popover-request");
    assert.equal(await page.evaluate(() => document.querySelectorAll(".wf-bar .wf-seg").length >= 5 && document.querySelectorAll(".wf-legend .wf-item").length >= 5), true, "request popover must render colored phase waterfall bar and legend");
    await page.screenshot({ path: `${output}/popover-request-1x.png`, omitBackground: true });

    // Pin handoff
    await page.hover("#popover-stack");
    await page.waitForFunction(() => window.floatCalls.some((c) => c.command === "float_popover_pin" && c.args.pinned === true));
    await page.close();
  }

  // ── 4) Settings Window: Dual Tabs, Real-Time Sync (incl. provOauth), Narrow & Standard Widths ──
  for (const [sw, sh] of [[540, 620], [380, 560]]) {
    const page = await browser.newPage({ viewport: { width: sw, height: sh }, deviceScaleFactor: 1 });
    attachErrorGuards(page);
    await page.addInitScript(installMockTauri);
    await page.goto(`${baseUrl}/settings.html`);
    await page.getByRole("tab", { name: "定制", selected: true }).waitFor();
    await page.waitForTimeout(180);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `settings customize overflow at ${sw}x${sh}`);

    // Real-time customize controls
    await page.getByRole("button", { name: "浅色磨砂", exact: true }).click();
    await page.waitForFunction(() => window.floatCalls.some((c) => c.command === "float_update_config" && c.args.patch.surface === "light"));
    await page.getByRole("button", { name: "左右双卡", exact: true }).click();
    await page.waitForFunction(() => window.floatCalls.some((c) => c.command === "float_update_config" && c.args.patch.viewMode === "side"));
    await page.getByRole("button", { name: "12 格", exact: true }).click();
    await page.waitForFunction(() => window.floatCalls.some((c) => c.command === "float_update_config" && c.args.patch.bucketCount === 12));
    await page.getByRole("button", { name: "OAuth", exact: true }).click();
    await page.waitForFunction(() => window.floatCalls.some((c) => c.command === "float_update_config" && c.args.patch.fields?.provOauth === false));
    // Custom global hotkey recorder flow: suspend -> capture -> update -> resume -> clear
    await page.locator('[data-hotkey-rec="toggleVisible"]').click();
    await page.waitForFunction(() => window.floatCalls.some((c) => c.command === "float_hotkeys_suspend" && c.args.suspended === true));
    await page.keyboard.press("Control+Alt+KeyF");
    await page.waitForFunction(() => window.floatConfig.hotkeys?.toggleVisible === "Ctrl+Alt+F" && document.querySelector('[data-hotkey-status="toggleVisible"]').textContent === "已生效");
    await page.locator('[data-hotkey-clear="toggleVisible"]').click();
    await page.waitForFunction(() => window.floatConfig.hotkeys?.toggleVisible === null);
    await page.getByRole("button", { name: "深色磨砂", exact: true }).click();
    await page.getByRole("button", { name: "上下双卡", exact: true }).click();
    await page.getByRole("button", { name: "36 格", exact: true }).click();
    await page.getByRole("button", { name: "OAuth", exact: true }).click();
    await page.waitForTimeout(180);
    await page.screenshot({ path: `${output}/settings-customize-${sw}-1x.png`, fullPage: true });

    // Switch to Connection tab via keyboard
    await page.getByRole("tab", { name: "定制" }).focus();
    await page.keyboard.press("ArrowRight");
    await page.getByRole("tab", { name: "连接", selected: true }).waitFor();
    await page.getByLabel("访问令牌", { exact: true }).fill("example-token-for-visual-check");
    await page.getByRole("button", { name: "显示令牌" }).click();
    assert.equal(await page.getByLabel("访问令牌", { exact: true }).getAttribute("type"), "text");
    await page.getByRole("button", { name: "隐藏令牌" }).click();
    await page.getByLabel("IP 地址").fill("192.168.1.2");
    await page.evaluate(() => { window.connectionFailure = "认证失败，请检查访问令牌"; });
    await page.getByRole("button", { name: "测试并保存连接" }).click();
    await page.getByText("认证失败，请检查访问令牌", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "测试并保存连接" }).isEnabled(), true);
    await page.evaluate(() => { window.connectionFailure = null; });
    await page.getByRole("button", { name: "测试并保存连接" }).click();
    await page.getByText("已连接", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("访问令牌", { exact: true }).inputValue(), "");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `settings connection overflow at ${sw}x${sh}`);
    await page.screenshot({ path: `${output}/settings-connection-${sw}-1x.png`, fullPage: true });
    await page.close();
  }

  assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
  assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join("; ")}`);
  console.log("Float visual checks passed: main/capsule/popover/settings, 0px overflow, live IPC sync.");
} finally {
  await browser.close();
  await new Promise((done) => server.close(done));
}
