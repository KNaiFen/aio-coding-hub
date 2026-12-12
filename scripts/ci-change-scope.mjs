import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_POLICY_PATH = ".github/ci-scope.json";
const POLICY_KEYS = [
  "checkedDocumentation",
  "frontendSource",
  "processDocumentation",
  "rustSource",
  "sharedSource",
  "version",
];
const RULE_SET_KEYS = ["exactPaths", "prefixRules"];
const PREFIX_RULE_KEYS = ["extensions", "prefix"];
const SHA_PATTERN = /^[0-9a-f]{40,64}$/i;
const UNSAFE_PATH_PATTERN = /[\\\u0000-\u001f\u007f]/;
const CONTROL_PLANE_EXACT_PATHS = new Set([
  ".github/workflows/ci.yml",
  ".github/ci-scope.json",
  "scripts/ci-change-scope.mjs",
  "scripts/ci-change-scope.selftest.mjs",
]);
const CONTROL_PLANE_PREFIXES = [".github/"];
const FLOAT_PREFIXES = ["src-tauri/crates/aio-float/", "src-tauri/crates/aio-tui/"];
const FLOAT_PATHS = new Set([
  ".github/workflows/float-build.yml",
  ".github/workflows/float-release.yml",
  ".github/codeql-float.yml",
  "scripts/float-visual-check.mjs",
  "scripts/float-release.mjs",
]);
const PROVIDER_TREND_BENCHMARK_EXACT_PATHS = new Set([
  "src-tauri/src/infra/db/migrations/v46_to_v47.rs",
  "src-tauri/src/infra/request_logs.rs",
  "src-tauri/src/infra/usage_ledger.rs",
  "src-tauri/src/infra/usage_provider_daily_rollup.rs",
]);
const PROVIDER_TREND_BENCHMARK_PREFIXES = ["src-tauri/src/domain/usage_stats/"];

function assertExactKeys(value, expected, label) {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    throw new Error(`${label} contains unsupported or missing fields`);
  }
}

function assertObject(value, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
}

export function isSafeRepositoryPath(path) {
  if (typeof path !== "string" || path.length === 0 || path.startsWith("/")) {
    return false;
  }
  if (UNSAFE_PATH_PATTERN.test(path)) {
    return false;
  }
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function validateRuleSet(ruleSet, label) {
  assertObject(ruleSet, label);
  assertExactKeys(ruleSet, RULE_SET_KEYS, label);
  if (!Array.isArray(ruleSet.exactPaths) || !Array.isArray(ruleSet.prefixRules)) {
    throw new Error(`${label} paths and prefixes must be arrays`);
  }

  const exactPaths = new Set();
  for (const path of ruleSet.exactPaths) {
    if (!isSafeRepositoryPath(path) || exactPaths.has(path)) {
      throw new Error(`${label} contains an invalid or duplicate exact path`);
    }
    exactPaths.add(path);
  }

  const prefixes = new Set();
  for (const rule of ruleSet.prefixRules) {
    assertObject(rule, `${label} prefix rule`);
    assertExactKeys(rule, PREFIX_RULE_KEYS, `${label} prefix rule`);
    if (
      typeof rule.prefix !== "string" ||
      !rule.prefix.endsWith("/") ||
      !isSafeRepositoryPath(rule.prefix.slice(0, -1)) ||
      prefixes.has(rule.prefix)
    ) {
      throw new Error(`${label} contains an invalid or duplicate prefix`);
    }
    if (!Array.isArray(rule.extensions) || rule.extensions.length === 0) {
      throw new Error(`${label} prefix extensions must be a non-empty array`);
    }
    const extensions = new Set();
    for (const extension of rule.extensions) {
      if (
        typeof extension !== "string" ||
        !/^\.[a-z0-9]+$/i.test(extension) ||
        extensions.has(extension)
      ) {
        throw new Error(`${label} contains an invalid or duplicate extension`);
      }
      extensions.add(extension);
    }
    prefixes.add(rule.prefix);
  }
}

export function validatePolicy(policy) {
  assertObject(policy, "CI scope policy");
  assertExactKeys(policy, POLICY_KEYS, "CI scope policy");
  if (policy.version !== 2) {
    throw new Error("CI scope policy version must be 2");
  }
  validateRuleSet(policy.processDocumentation, "processDocumentation");
  validateRuleSet(policy.checkedDocumentation, "checkedDocumentation");
  validateRuleSet(policy.frontendSource, "frontendSource");
  validateRuleSet(policy.rustSource, "rustSource");
  validateRuleSet(policy.sharedSource, "sharedSource");
  return policy;
}

export function loadPolicy(policyPath = DEFAULT_POLICY_PATH) {
  return validatePolicy(JSON.parse(readFileSync(policyPath, "utf8")));
}

function matchesRuleSet(path, ruleSet) {
  if (ruleSet.exactPaths.includes(path)) {
    return true;
  }
  return ruleSet.prefixRules.some(
    (rule) =>
      path.startsWith(rule.prefix) && rule.extensions.some((extension) => path.endsWith(extension))
  );
}

export function classifyPath(path, policy) {
  if (!isSafeRepositoryPath(path)) {
    return { path, tier: "shared", reason: "unsafe-path" };
  }
  if (FLOAT_PATHS.has(path) || FLOAT_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return { path, tier: "float", reason: "float-source" };
  }
  if (
    CONTROL_PLANE_EXACT_PATHS.has(path) ||
    CONTROL_PLANE_PREFIXES.some((prefix) => path.startsWith(prefix))
  ) {
    return { path, tier: "shared", reason: "ci-control-plane" };
  }

  const processDocumentation = matchesRuleSet(path, policy.processDocumentation);
  const checkedDocumentation = matchesRuleSet(path, policy.checkedDocumentation);
  if (processDocumentation && checkedDocumentation) {
    return { path, tier: "shared", reason: "ambiguous-policy" };
  }
  const frontendSource = matchesRuleSet(path, policy.frontendSource);
  const rustSource = matchesRuleSet(path, policy.rustSource);
  const sharedSource = matchesRuleSet(path, policy.sharedSource);
  if (
    (processDocumentation || checkedDocumentation) &&
    (frontendSource || rustSource || sharedSource)
  ) {
    return { path, tier: "shared", reason: "ambiguous-policy" };
  }
  if (sharedSource) {
    return { path, tier: "shared", reason: "shared-source" };
  }
  if (frontendSource && rustSource) {
    return { path, tier: "shared", reason: "ambiguous-policy" };
  }
  if (frontendSource) {
    return { path, tier: "frontend", reason: "frontend-source" };
  }
  if (rustSource) {
    return { path, tier: "rust", reason: "rust-source" };
  }
  if (checkedDocumentation) {
    return { path, tier: "checked-docs", reason: "checked-documentation" };
  }
  if (processDocumentation) {
    return { path, tier: "process-docs", reason: "process-documentation" };
  }
  return { path, tier: "shared", reason: "unclassified-path" };
}

export function fullCiResult(reason, error = undefined) {
  return {
    scope: "full",
    fullCi: true,
    frontendCi: true,
    rustCi: true,
    floatCi: true,
    sharedCi: true,
    docsChecks: false,
    providerTrendBenchmark: true,
    reason,
    classifications: [],
    ...(error ? { error } : {}),
  };
}

export function manualCiResult() {
  return {
    ...fullCiResult("manual-dispatch"),
    providerTrendBenchmark: false,
  };
}

function forceFullResult(result, reason) {
  return {
    ...result,
    scope: "full",
    fullCi: true,
    frontendCi: true,
    rustCi: true,
    sharedCi: true,
    reason,
  };
}

export function shouldRunProviderTrendBenchmark(paths) {
  return paths.some(
    (path) =>
      PROVIDER_TREND_BENCHMARK_EXACT_PATHS.has(path) ||
      PROVIDER_TREND_BENCHMARK_PREFIXES.some((prefix) => path.startsWith(prefix))
  );
}

export function classifyPaths(paths, policy) {
  const uniquePaths = [...new Set(paths)];
  if (uniquePaths.length === 0) {
    return fullCiResult("empty-diff");
  }

  const classifications = uniquePaths.map((path) => classifyPath(path, policy));
  const frontendSource = classifications.some(({ tier }) => tier === "frontend");
  const rustSource = classifications.some(({ tier }) => tier === "rust");
  const floatSource = classifications.some(({ tier }) => tier === "float");
  const sharedCi =
    classifications.some(({ tier }) => tier === "shared") || (frontendSource && rustSource);
  const fullCi = sharedCi;
  const frontendCi = sharedCi || frontendSource;
  const rustCi = sharedCi || rustSource;
  const floatCi =
    floatSource ||
    classifications.some(
      ({ path, reason }) =>
        ["unsafe-path", "ambiguous-policy", "unclassified-path"].includes(reason) ||
        CONTROL_PLANE_EXACT_PATHS.has(path) ||
        ["src-tauri/Cargo.lock", "src-tauri/Cargo.toml", "src-tauri/build.rs"].includes(path) ||
        path.startsWith("src-tauri/crates/aio-observer-protocol/") ||
        path.startsWith("src-tauri/icons/") ||
        path.startsWith("src-tauri/patches/")
    );
  const docsChecks = classifications.some(({ tier }) => tier === "checked-docs");
  return {
    scope: fullCi
      ? "full"
      : frontendCi
        ? "frontend"
        : rustCi
          ? "rust"
          : floatCi
            ? "float"
            : docsChecks
              ? "checked-docs"
              : "process-docs",
    fullCi,
    frontendCi,
    rustCi,
    floatCi,
    sharedCi,
    docsChecks,
    providerTrendBenchmark: shouldRunProviderTrendBenchmark(uniquePaths),
    reason: fullCi
      ? "full-ci-path"
      : frontendCi
        ? "frontend-path"
        : rustCi
          ? "rust-path"
          : floatCi
            ? "float-path"
            : docsChecks
              ? "checked-documentation"
              : "process-documentation",
    classifications,
  };
}

export function parseNameStatus(output) {
  if (output === "") {
    return [];
  }
  if (typeof output !== "string" || !output.endsWith("\0")) {
    throw new Error("git diff name-status output is not NUL terminated");
  }

  const fields = output.split("\0");
  fields.pop();
  const records = [];
  for (let index = 0; index < fields.length; ) {
    const status = fields[index++];
    const renameOrCopy = /^([RC])(\d{1,3})$/.exec(status);
    if (renameOrCopy) {
      if (Number(renameOrCopy[2]) > 100 || index + 1 >= fields.length) {
        throw new Error(`invalid ${status} name-status record`);
      }
      records.push({ status, paths: [fields[index++], fields[index++]] });
      continue;
    }
    if (!/^[ADMTUXB]$/.test(status) || index >= fields.length) {
      throw new Error(`invalid ${status || "empty"} name-status record`);
    }
    records.push({ status, paths: [fields[index++]] });
  }
  return records;
}

export function classifyNameStatus(output, policy) {
  const paths = parseNameStatus(output).flatMap(({ paths: recordPaths }) => recordPaths);
  return classifyPaths(paths, policy);
}

function assertUsableSha(sha, label) {
  if (!SHA_PATTERN.test(sha || "") || /^0+$/.test(sha)) {
    throw new Error(`${label} is not a usable Git object ID`);
  }
}

function runGitCommand(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function collectChangedPaths(
  { eventName, baseSha = "", headSha = "", beforeSha = "" },
  runGit = runGitCommand
) {
  if (eventName === "workflow_dispatch") {
    return { forceFull: true, reason: "manual-dispatch", paths: [] };
  }

  let fromSha;
  if (eventName === "pull_request") {
    assertUsableSha(baseSha, "pull request base SHA");
    assertUsableSha(headSha, "pull request head SHA");
    fromSha = runGit(["merge-base", baseSha, headSha]).trim();
    assertUsableSha(fromSha, "pull request merge base");
  } else if (eventName === "push") {
    assertUsableSha(beforeSha, "push before SHA");
    assertUsableSha(headSha, "push head SHA");
    fromSha = beforeSha;
  } else {
    return { forceFull: true, reason: "unsupported-event", paths: [] };
  }

  const output = runGit([
    "diff",
    "--name-status",
    "-z",
    "--find-renames",
    "--find-copies-harder",
    fromSha,
    headSha,
    "--",
  ]);
  return {
    forceFull: false,
    reason: "classified-diff",
    paths: parseNameStatus(output).flatMap(({ paths }) => paths),
  };
}

function conciseError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n", 1)[0].slice(0, 300);
}

export function floatVersionOnlyLockChange(before, after) {
  const normalize = (text) => text.replace(
    /(\[\[package\]\]\r?\nname = "aio-float"\r?\nversion = ")[^"\r\n]+("\r?\n)/g,
    "$1<FLOAT_VERSION>$2"
  );
  return before !== after && normalize(before) === normalize(after);
}

export function runClassifier(options, runGit = runGitCommand) {
  try {
    const policy = loadPolicy(options.policyPath || DEFAULT_POLICY_PATH);
    const changed = collectChangedPaths(options, runGit);
    if (changed.forceFull) {
      return changed.reason === "manual-dispatch" ? manualCiResult() : fullCiResult(changed.reason);
    }
    let paths = changed.paths;
    if (paths.includes("src-tauri/Cargo.lock")) {
      const base = options.eventName === "pull_request"
        ? runGit(["merge-base", options.baseSha, options.headSha]).trim()
        : options.beforeSha;
      const before = runGit(["show", `${base}:src-tauri/Cargo.lock`]);
      const after = runGit(["show", `${options.headSha}:src-tauri/Cargo.lock`]);
      if (floatVersionOnlyLockChange(before, after)) {
        paths = paths.map((path) => path === "src-tauri/Cargo.lock"
          ? "src-tauri/crates/aio-float/Cargo.toml" : path);
      }
    }
    const result = classifyPaths(paths, policy);
    return options.eventName === "push" &&
      options.ref !== "refs/heads/dev" &&
      (result.frontendCi || result.rustCi)
      ? forceFullResult(result, "branch-push")
      : result;
  } catch (error) {
    return fullCiResult("classification-error", conciseError(error));
  }
}

export function parseCliOptions(argv, env = process.env) {
  const options = {
    eventName: env.GITHUB_EVENT_NAME || "",
    baseSha: env.CI_BASE_SHA || "",
    headSha: env.CI_HEAD_SHA || "",
    beforeSha: env.CI_BEFORE_SHA || "",
    ref: env.CI_REF || env.GITHUB_REF || "",
    policyPath: env.CI_SCOPE_POLICY || DEFAULT_POLICY_PATH,
  };
  const fields = new Map([
    ["--event", "eventName"],
    ["--base", "baseSha"],
    ["--head", "headSha"],
    ["--before", "beforeSha"],
    ["--ref", "ref"],
    ["--policy", "policyPath"],
  ]);
  for (let index = 0; index < argv.length; index += 2) {
    const field = fields.get(argv[index]);
    if (!field || index + 1 >= argv.length) {
      throw new Error(`unsupported or incomplete argument: ${argv[index] || "empty"}`);
    }
    options[field] = argv[index + 1];
  }
  return options;
}

function writeGitHubOutputs(result) {
  if (!process.env.GITHUB_OUTPUT) {
    return;
  }
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    [
      `scope=${result.scope}`,
      `full_ci=${String(result.fullCi)}`,
      `frontend_ci=${String(result.frontendCi)}`,
      `rust_ci=${String(result.rustCi)}`,
      `float_ci=${String(result.floatCi)}`,
      `shared_ci=${String(result.sharedCi)}`,
      `docs_checks=${String(result.docsChecks)}`,
      `provider_trend_benchmark=${String(result.providerTrendBenchmark)}`,
      `reason=${result.reason}`,
      "",
    ].join("\n")
  );
}

function main() {
  let result;
  try {
    result = runClassifier(parseCliOptions(process.argv.slice(2)));
  } catch (error) {
    result = fullCiResult("classification-error", conciseError(error));
  }
  writeGitHubOutputs(result);
  if (result.error) {
    console.error(`CI scope classification failed closed: ${result.error}`);
  }
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
