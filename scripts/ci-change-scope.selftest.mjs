import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import {
  classifyNameStatus,
  classifyPath,
  classifyPaths,
  collectChangedPaths,
  floatVersionOnlyLockChange,
  loadPolicy,
  parseCliOptions,
  parseNameStatus,
  runClassifier,
  shouldRunProviderTrendBenchmark,
  validatePolicy,
} from "./ci-change-scope.mjs";

const policyPath = fileURLToPath(new URL("../.github/ci-scope.json", import.meta.url));
const policy = loadPolicy(policyPath);
const sha = (character) => character.repeat(40);

function expectScope(paths, expected) {
  const result = classifyPaths(paths, policy);
  assert.equal(result.scope, expected.scope);
  assert.equal(result.fullCi, expected.fullCi);
  assert.equal(result.frontendCi, expected.frontendCi ?? expected.fullCi);
  assert.equal(result.rustCi, expected.rustCi ?? expected.fullCi);
  assert.equal(result.sharedCi, expected.sharedCi ?? expected.fullCi);
  assert.equal(result.floatCi, expected.floatCi ?? false);
  assert.equal(result.docsChecks, expected.docsChecks);
  assert.equal(result.providerTrendBenchmark, expected.providerTrendBenchmark ?? false);
}

expectScope(["PENDING.md", ".trellis/tasks/08-03-task/task.json", "omx_wiki/guide.md"], {
  scope: "process-docs",
  fullCi: false,
  docsChecks: false,
});
const processDocuments = [
  ".gkd/plan.md",
  ".gkd/archive/workflow/summary.md",
  ".trellis/tasks/example/plan.md",
  ".trellis/tasks/example/progress.md",
  "plan.md",
  "progress.md",
  "review.md",
];
expectScope(processDocuments, { scope: "process-docs", fullCi: false, docsChecks: false });
expectScope(["AGENTS.md"], { scope: "checked-docs", fullCi: false, docsChecks: true });
expectScope(["README.md", "docs/product/overview.md", "docs/contracts/aio-coding-hub/example.md"], {
  scope: "checked-docs",
  fullCi: false,
  docsChecks: true,
});
expectScope(["PENDING.md", "docs/product/overview.md"], {
  scope: "checked-docs",
  fullCi: false,
  docsChecks: true,
});
expectScope(["src/main.tsx", "docs/product/overview.md"], {
  scope: "frontend",
  fullCi: false,
  frontendCi: true,
  rustCi: false,
  sharedCi: false,
  docsChecks: true,
});

for (const path of [
  ".github/workflows/ci.yml",
  ".github/ci-scope.json",
  "docs/product/metadata.json",
  "docs/image.png",
  "package.json",
  "pnpm-lock.yaml",
  "scripts/check-spec-links.mjs",
  ".trellis/tasks/example/run.mjs",
  ".gkd/state.json",
  "unknown/state.json",
]) {
  assert.equal(classifyPath(path, policy).tier, "shared", path);
}
for (const path of ["src/main.tsx", "src/styles.css"]) {
  assert.equal(classifyPath(path, policy).tier, "frontend", path);
}
for (const path of ["src-tauri/src/lib.rs", "src-tauri/Cargo.lock"]) {
  assert.equal(classifyPath(path, policy).tier, "rust", path);
}
for (const path of ["src/generated/bindings.ts", "src-tauri/tauri.conf.json"]) {
  assert.equal(classifyPath(path, policy).tier, "shared", path);
}
for (const path of ["../README.md", "/README.md", "docs\\guide.md", "docs//guide.md"]) {
  assert.equal(classifyPath(path, policy).tier, "shared", path);
}

const permissivePolicy = structuredClone(policy);
permissivePolicy.processDocumentation.exactPaths.push(
  ".github/ci-scope.json",
  "scripts/ci-change-scope.mjs"
);
validatePolicy(permissivePolicy);
assert.equal(classifyPath(".github/ci-scope.json", permissivePolicy).reason, "ci-control-plane");
assert.equal(classifyPath(".github/workflows/ci.yml", permissivePolicy).reason, "ci-control-plane");
assert.equal(
  classifyPath("scripts/ci-change-scope.mjs", permissivePolicy).reason,
  "ci-control-plane"
);

const ambiguousPolicy = structuredClone(policy);
ambiguousPolicy.checkedDocumentation.exactPaths.push("PENDING.md");
validatePolicy(ambiguousPolicy);
assert.equal(classifyPath("PENDING.md", ambiguousPolicy).reason, "ambiguous-policy");
assert.equal(classifyPaths(["PENDING.md"], ambiguousPolicy).floatCi, true);

expectScope([], {
  scope: "full",
  fullCi: true,
  floatCi: true,
  docsChecks: false,
  providerTrendBenchmark: true,
});

expectScope(["src-tauri/src/domain/usage_stats/trend_common.rs"], {
  scope: "rust",
  fullCi: false,
  frontendCi: false,
  rustCi: true,
  sharedCi: false,
  docsChecks: false,
  providerTrendBenchmark: true,
});
expectScope(["src/main.tsx"], {
  scope: "frontend",
  fullCi: false,
  frontendCi: true,
  rustCi: false,
  sharedCi: false,
  docsChecks: false,
});
expectScope(["src/main.tsx", "src-tauri/src/lib.rs"], {
  scope: "full",
  fullCi: true,
  floatCi: false,
  docsChecks: false,
});
for (const path of [
  "package.json",
  "pnpm-lock.yaml",
  "src/generated/bindings.ts",
  "scripts/check-repo-guards.mjs",
  ".github/workflows/codeql.yml",
]) {
  expectScope([path], { scope: "full", fullCi: true, floatCi: false, docsChecks: false });
}
for (const path of [
  ".github/workflows/ci.yml",
  ".github/ci-scope.json",
  "scripts/ci-change-scope.mjs",
  "scripts/ci-change-scope.selftest.mjs",
  "unknown/state.json",
  "../README.md",
]) {
  expectScope([path], { scope: "full", fullCi: true, floatCi: true, docsChecks: false });
}
assert.equal(
  shouldRunProviderTrendBenchmark(["src-tauri/src/infra/usage_provider_daily_rollup.rs"]),
  true
);
assert.equal(shouldRunProviderTrendBenchmark(["src/main.tsx", "README.md"]), false);

const parsed = parseNameStatus(
  "M\0PENDING.md\0D\0docs/old.md\0R100\0PENDING.md\0src/pending.ts\0C090\0README.md\0docs/copy.md\0"
);
assert.deepEqual(parsed, [
  { status: "M", paths: ["PENDING.md"] },
  { status: "D", paths: ["docs/old.md"] },
  { status: "R100", paths: ["PENDING.md", "src/pending.ts"] },
  { status: "C090", paths: ["README.md", "docs/copy.md"] },
]);
assert.throws(() => parseNameStatus("M\0README.md"), /NUL terminated/);
assert.throws(() => parseNameStatus("R101\0README.md\0docs/readme.md\0"), /invalid R101/);
assert.throws(() => parseNameStatus("Q\0README.md\0"), /invalid Q/);

expectScope(
  parseNameStatus("R100\0.trellis/tasks/a/prd.md\0.trellis/tasks/archive/a/prd.md\0").flatMap(
    ({ paths }) => paths
  ),
  { scope: "process-docs", fullCi: false, docsChecks: false }
);
assert.equal(classifyNameStatus("R100\0PENDING.md\0src/pending.ts\0", policy).scope, "frontend");
assert.equal(classifyNameStatus("D\0docs/removed.md\0", policy).scope, "checked-docs");
for (const status of ["R100", "C090"]) {
  for (const [from, to] of [
    ["src/old.tsx", "src-tauri/src/new.rs"],
    ["src-tauri/src/old.rs", "src/new.tsx"],
  ]) {
    const result = classifyNameStatus(`${status}\0${from}\0${to}\0`, policy);
    assert.equal(result.scope, "full", `${status} ${from} -> ${to}`);
    assert.equal(result.frontendCi, true);
    assert.equal(result.rustCi, true);
    assert.equal(result.sharedCi, true);
  }
}
const docsToFrontendCopy = classifyNameStatus(
  "C090\0docs/old.md\0src/copied.tsx\0",
  policy
);
assert.equal(docsToFrontendCopy.scope, "frontend");
assert.equal(docsToFrontendCopy.docsChecks, true);
assert.equal(docsToFrontendCopy.frontendCi, true);
assert.equal(docsToFrontendCopy.rustCi, false);
assert.equal(classifyNameStatus("D\0src-tauri/src/removed.rs\0", policy).scope, "rust");
assert.equal(
  classifyNameStatus("R100\0.trellis/tasks/example/progress.md\0.trellis/tasks/archive/progress.md\0", policy).scope,
  "process-docs"
);
assert.equal(classifyNameStatus("D\0.trellis/tasks/example/execution.md\0", policy).scope, "process-docs");
assert.equal(classifyNameStatus("D\0.gkd/execution.md\0", policy).scope, "process-docs");
assert.equal(
  classifyNameStatus("R100\0src/main.tsx\0.trellis/tasks/archive/main.md\0", policy).scope,
  "frontend"
);

const baseSha = sha("a");
const headSha = sha("b");
const mergeBaseSha = sha("c");
const pullCalls = [];
const pull = collectChangedPaths({ eventName: "pull_request", baseSha, headSha }, (args) => {
  pullCalls.push(args);
  return args[0] === "merge-base" ? `${mergeBaseSha}\n` : "M\0README.md\0";
});
assert.deepEqual(pull.paths, ["README.md"]);
assert.deepEqual(pullCalls, [
  ["merge-base", baseSha, headSha],
  [
    "diff",
    "--name-status",
    "-z",
    "--find-renames",
    "--find-copies-harder",
    mergeBaseSha,
    headSha,
    "--",
  ],
]);

const pushCalls = [];
const push = collectChangedPaths({ eventName: "push", beforeSha: baseSha, headSha }, (args) => {
  pushCalls.push(args);
  return "D\0PENDING.md\0";
});
assert.deepEqual(push.paths, ["PENDING.md"]);
assert.deepEqual(pushCalls[0].slice(-3), [baseSha, headSha, "--"]);
assert.deepEqual(collectChangedPaths({ eventName: "workflow_dispatch" }), {
  forceFull: true,
  reason: "manual-dispatch",
  paths: [],
});
assert.throws(
  () => collectChangedPaths({ eventName: "push", beforeSha: sha("0"), headSha }),
  /before SHA/
);

const failedClosed = runClassifier({
  eventName: "push",
  beforeSha: sha("0"),
  headSha,
  policyPath,
});
assert.equal(failedClosed.scope, "full");
assert.equal(failedClosed.fullCi, true);
assert.equal(failedClosed.frontendCi, true);
assert.equal(failedClosed.rustCi, true);
assert.equal(failedClosed.floatCi, true);
assert.equal(failedClosed.sharedCi, true);
assert.equal(failedClosed.providerTrendBenchmark, true);
assert.equal(failedClosed.reason, "classification-error");

const manual = runClassifier({ eventName: "workflow_dispatch", policyPath });
assert.equal(manual.providerTrendBenchmark, false);
assert.equal(manual.fullCi, true);
assert.equal(manual.frontendCi, true);
assert.equal(manual.rustCi, true);
assert.equal(manual.floatCi, true);
assert.equal(manual.sharedCi, true);
assert.equal(manual.reason, "manual-dispatch");

const pushArgs = ["--event", "push", "--before", baseSha, "--head", headSha, "--policy", policyPath];
const devRef = "refs/heads/dev";
const mainRef = "refs/heads/main";
assert.equal(parseCliOptions(pushArgs, { GITHUB_REF: devRef }).ref, devRef);
assert.equal(parseCliOptions(pushArgs, { CI_REF: mainRef, GITHUB_REF: devRef }).ref, mainRef);
assert.equal(parseCliOptions([...pushArgs, "--ref", devRef], { CI_REF: mainRef }).ref, devRef);

for (const [path, domain] of [
  ["src/styles.css", "frontend"],
  ["src-tauri/src/lib.rs", "rust"],
]) {
  for (const [refArgs, expectedScope] of [
    [["--ref", devRef], domain],
    [["--ref", mainRef], "full"],
    [["--ref", "refs/heads/feature"], "full"],
    [["--ref", ""], "full"],
    [[], "full"],
  ]) {
    const options = parseCliOptions([...pushArgs, ...refArgs], {});
    const result = runClassifier(options, () => `M\0${path}\0`);
    const full = expectedScope === "full";
    assert.equal(result.scope, expectedScope, `${options.ref || "missing ref"}: ${path}`);
    assert.equal(result.reason, full ? "branch-push" : `${domain}-path`);
    assert.equal(result.fullCi, full);
    assert.equal(result.frontendCi, full || domain === "frontend");
    assert.equal(result.rustCi, full || domain === "rust");
    assert.equal(result.sharedCi, full);
    assert.equal(result.floatCi, false);
    assert.equal(result.providerTrendBenchmark, false);
  }
}

const floatPaths = [
  "src-tauri/crates/aio-float/src/main.rs",
  "src-tauri/crates/aio-float/web/renderer.js",
  "src-tauri/crates/aio-float/web/float.css",
  "src-tauri/crates/aio-float/web/fonts/CascadiaMono.ttf",
  "src-tauri/crates/aio-float/Cargo.toml",
  "src-tauri/crates/aio-float/tauri.conf.json",
  "src-tauri/crates/aio-tui/src/ui.rs",
  "scripts/float-visual-check.mjs",
  ".github/workflows/float-build.yml",
  ".github/workflows/float-release.yml",
  ".github/codeql-float.yml",
  "scripts/float-release.mjs",
];
for (const eventName of ["pull_request", "push"]) {
  for (const path of floatPaths) {
    const result = runClassifier(
      { eventName, baseSha, beforeSha: baseSha, headSha, policyPath },
      (args) => args[0] === "merge-base" ? mergeBaseSha : `M\0${path}\0`
    );
    assert.equal(result.scope, "float", `${eventName}: ${path}`);
    assert.equal(result.floatCi, true);
    assert.equal(result.frontendCi, false);
    assert.equal(result.rustCi, false);
    assert.equal(result.fullCi, false);
  }
}
for (const path of [
  "src-tauri/crates/aio-observer-protocol/src/lib.rs",
  "src-tauri/Cargo.toml",
  "src-tauri/Cargo.lock",
  "src-tauri/build.rs",
  "src-tauri/icons/icon.ico",
  "src-tauri/patches/example/lib.rs",
]) {
  const result = classifyPaths([path], policy);
  assert.equal(result.floatCi, true);
  assert.equal(result.rustCi, true);
}
const lockBefore = '[[package]]\nname = "aio-float"\nversion = "0.60.62"\n\n[[package]]\nname = "reqwest"\nversion = "0.12.28"\n';
const lockAfter = lockBefore.replace("0.60.62", "0.60.63");
assert.equal(floatVersionOnlyLockChange(lockBefore, lockAfter), true);
assert.equal(floatVersionOnlyLockChange(lockBefore, lockAfter.replace("0.12.28", "0.12.29")), false);
assert.equal(floatVersionOnlyLockChange(lockBefore, lockBefore), false);
for (const eventName of ["pull_request", "push"]) {
  const classifyLock = (after) => runClassifier(
    { eventName, baseSha, beforeSha: baseSha, headSha, policyPath },
    (args) => args[0] === "merge-base" ? mergeBaseSha
      : args[0] === "show" ? (args[1].startsWith(headSha) ? after : lockBefore)
      : "M\0src-tauri/Cargo.lock\0M\0src-tauri/crates/aio-float/Cargo.toml\0"
  );
  const releaseScope = classifyLock(lockAfter);
  assert.equal(releaseScope.scope, "float");
  assert.equal(releaseScope.floatCi, true);
  assert.equal(releaseScope.frontendCi, false);
  assert.equal(releaseScope.rustCi, false);
  assert.equal(releaseScope.fullCi, false);
  assert.equal(classifyLock(lockAfter.replace("0.12.28", "0.12.29")).rustCi, true);
}

for (const eventName of ["pull_request", "push"]) {
  for (const [extraPaths, expected] of [
    [["CHANGELOG.md", "docs/product/aio-float.md"], [false, false, true]],
    [["src/main.tsx"], [true, eventName === "push", true]],
    [["src-tauri/src/app/observer/mod.rs"], [eventName === "push", true, true]],
    [["src-tauri/crates/aio-observer-protocol/src/lib.rs"], [eventName === "push", true, true]],
    [[".github/workflows/ci.yml"], [true, true, true]],
    [["scripts/ci-change-scope.mjs"], [true, true, true]],
  ]) {
    const paths = ["src-tauri/crates/aio-float/web/float.css", ...extraPaths];
    const result = runClassifier(
      { eventName, baseSha, beforeSha: baseSha, headSha, policyPath },
      (args) => args[0] === "merge-base" ? mergeBaseSha : paths.map((path) => `M\0${path}\0`).join("")
    );
    assert.deepEqual([result.frontendCi, result.rustCi, result.floatCi], expected, `${eventName}: ${paths}`);
  }
}
assert.equal(
  classifyNameStatus("R100\0src-tauri/src/lib.rs\0src-tauri/crates/aio-float/src/old.rs\0", policy).rustCi,
  true,
  "moves out of the desktop must retain desktop validation"
);
const missingLock = runClassifier(
  { eventName: "pull_request", baseSha, headSha, policyPath },
  (args) => {
    if (args[0] === "merge-base") return mergeBaseSha;
    if (args[0] === "show") throw new Error("lockfile unavailable");
    return "D\0src-tauri/Cargo.lock\0";
  }
);
assert.equal(missingLock.fullCi, true);
assert.equal(missingLock.floatCi, true);
assert.equal(missingLock.reason, "classification-error");

for (const eventName of ["pull_request", "push"]) {
  for (const [paths, scope] of [
    [processDocuments, "process-docs"],
    [["README.md", "AGENTS.md", ".trellis/tasks/example/review.md"], "checked-docs"],
    [[".trellis/tasks/example/progress.md", "src/main.tsx"], eventName === "push" ? "full" : "frontend"],
    [[".trellis/tasks/example/progress.md", "src-tauri/src/lib.rs"], eventName === "push" ? "full" : "rust"],
    [["unknown/state.json"], "full"],
    [[".gkd/state.json"], "full"],
    [[".trellis/tasks/example/review.md", ".github/workflows/ci.yml"], "full"],
    [[".trellis/tasks/example/review.md", "package.json"], "full"],
  ]) {
    const result = runClassifier(
      { eventName, baseSha, beforeSha: baseSha, headSha, policyPath },
      (args) =>
        args[0] === "merge-base" ? mergeBaseSha : paths.map((path) => `M\0${path}\0`).join("")
    );
    assert.equal(result.scope, scope, `${eventName}: ${paths.join(", ")}`);
    if (scope.endsWith("docs")) {
      assert.equal(result.frontendCi, false);
      assert.equal(result.rustCi, false);
      assert.equal(result.providerTrendBenchmark, false);
    }
  }
}

assert.throws(
  () =>
    validatePolicy({
      ...policy,
      version: 1,
    }),
  /version must be 2/
);

console.log("CI change-scope self-test passed.");
