import assert from "node:assert/strict";

import {
  assertCloudOnlyVerificationContract,
  loadCloudOnlyVerificationFixture,
} from "./check-cloud-only-verification.mjs";
import { assertGithubActionsEnvironment } from "./require-github-actions.mjs";

const valid = loadCloudOnlyVerificationFixture();
const fallbackActiveSpecs = new Map([
  ["cross-layer/index.md", "- [Cloud-only](./cloud-only-verification-contract.md)\n"],
  [
    "cross-layer/cloud-only-verification-contract.md",
    "Root package scripts are GitHub-Actions-only and enforce ci-gate.\n",
  ],
]);
if (valid.activeSpecs !== null) {
  for (const key of valid.activeSpecs.keys()) {
    assert.ok(!key.includes("\\"), `activeSpecs key must use POSIX separators: ${key}`);
  }
}
assert.doesNotThrow(() => assertCloudOnlyVerificationContract(valid));
assert.doesNotThrow(() =>
  assertCloudOnlyVerificationContract({
    ...valid,
    activeSpecs: null,
  })
);
assert.doesNotThrow(() =>
  assertCloudOnlyVerificationContract({
    ...valid,
    readme: "# AIO Coding Hub\n\n纯用户使用手册，不包含本地构建命令。\n",
  })
);
assert.doesNotThrow(() =>
  assertCloudOnlyVerificationContract({
    ...valid,
    ciWorkflow: valid.ciWorkflow.replace("    steps:\n", "    steps: # executable steps\n"),
  })
);
assert.throws(() => assertGithubActionsEnvironment({}), /GitHub Actions-only/);
assert.doesNotThrow(() => assertGithubActionsEnvironment({ GITHUB_ACTIONS: "true" }));

function cloneFixture() {
  return {
    ...structuredClone({
      ...valid,
      activeSpecs: undefined,
    }),
    activeSpecs: new Map(valid.activeSpecs ?? fallbackActiveSpecs),
  };
}

function expectContractFailure(name, mutate, expected) {
  const fixture = cloneFixture();
  mutate(fixture);
  assert.throws(() => assertCloudOnlyVerificationContract(fixture), expected, name);
}

for (const [name, mutate, expected] of [
  [
    "root script guard",
    (fixture) => {
      fixture.rootPackage.scripts.build = "tsc && vite build";
    },
    /root package\.json script build must start/,
  ],
  [
    "local dev entry",
    (fixture) => {
      fixture.rootPackage.scripts.dev = "vite";
    },
    /must not expose local dev entry point/,
  ],
  [
    "dedicated E2E package entry",
    (fixture) => {
      fixture.rootPackage.scripts["test:e2e"] =
        "node scripts/require-github-actions.mjs && vitest run src/e2e";
    },
    /test:e2e must stay absent/,
  ],
  [
    "root coverage entry",
    (fixture) => {
      fixture.rootPackage.scripts["test:unit:coverage"] =
        "node scripts/require-github-actions.mjs && vitest run";
    },
    /test:unit:coverage must remain/,
  ],
  [
    "root E2E discovery",
    (fixture) => {
      fixture.vitestConfig = fixture.vitestConfig.replace(
        '    include: ["src/**/*.{test,spec}.{ts,tsx}"],\n',
        ""
      );
    },
    /vitest\.config\.ts must discover src\/e2e/,
  ],
  [
    "explicit E2E exclusion",
    (fixture) => {
      fixture.vitestConfig = fixture.vitestConfig.replace(
        '    exclude: ["**/node_modules/**", ".codex-temp/**"],',
        '    exclude: ["**/node_modules/**", ".codex-temp/**", "src/e2e/**"],'
      );
    },
    /vitest\.config\.ts must discover src\/e2e/,
  ],
  [
    "README local install",
    (fixture) => {
      fixture.readme += "\n```bash\npnpm install\n```\n";
    },
    /README\.md must not present a package\/native command/,
  ],
  [
    "empty active specs map",
    (fixture) => {
      fixture.activeSpecs = new Map();
    },
    /active AIO specs must be readable/,
  ],
  [
    "active spec bare cargo command",
    (fixture) => {
      fixture.activeSpecs.set("cross-layer/example.md", "cargo test --locked\n");
    },
    /active spec cross-layer\/example\.md contains a bare local package\/native command/,
  ],
  [
    "active spec local quality instruction",
    (fixture) => {
      fixture.activeSpecs.set("cross-layer/example.md", "- Run the full Rust suite after this change.\n");
    },
    /active spec cross-layer\/example\.md contains a local quality-gate instruction/,
  ],
  [
    "Tauri local dev hook",
    (fixture) => {
      fixture.tauriConfig.build.beforeDevCommand = "pnpm dev";
    },
    /must not define beforeDevCommand/,
  ],
  [
    "manual dev-build",
    (fixture) => {
      fixture.devBuildWorkflow = fixture.devBuildWorkflow.replace(/^\s*workflow_dispatch:\s*$/m, "");
    },
    /dev-build\.yml must declare only the workflow_dispatch trigger/,
  ],
  [
    "dev-build pull request trigger",
    (fixture) => {
      fixture.devBuildWorkflow = fixture.devBuildWorkflow.replace(
        "  workflow_dispatch:\n",
        "  pull_request:\n  workflow_dispatch:\n"
      );
    },
    /dev-build\.yml must declare only the workflow_dispatch trigger/,
  ],
  [
    "manual CI guard condition",
    (fixture) => {
      fixture.ciWorkflow = fixture.ciWorkflow.replace(
        "    if: github.event_name == 'workflow_dispatch'",
        "    if: true"
      );
    },
    /ci\.yml manual-dispatch-guard if must equal/,
  ],
  [
    "manual CI main boundary",
    (fixture) => {
      fixture.ciWorkflow = fixture.ciWorkflow.replace(
        '[[ "$EVENT_REF" == "refs\/heads\/main" ]]',
        '[[ -n "$EVENT_REF" ]]'
      );
    },
    /manual-dispatch-guard must retain the approved fail-closed script/,
  ],
  [
    "manual CI gate name",
    (fixture) => {
      fixture.ciWorkflow = fixture.ciWorkflow.replace(
        "    name: ${{ github.event_name == 'workflow_dispatch' && 'manual-ci-gate' || 'ci-gate' }}",
        "    name: ci-gate"
      );
    },
    /ci\.yml ci-gate name must equal/,
  ],
  [
    "contracts cloud-only step",
    (fixture) => {
      fixture.ciWorkflow = fixture.ciWorkflow.replace(
        "        run: node scripts/check-cloud-only-verification.mjs",
        "        run: true"
      );
    },
    /ci\.yml contracts must include node scripts\/check-cloud-only-verification\.mjs/,
  ],
  [
    "contracts cloud-only step cannot be conditional",
    (fixture) => {
      fixture.ciWorkflow = fixture.ciWorkflow.replace(
        "      - name: Validate cloud-only verification contract\n        run:",
        "      - name: Validate cloud-only verification contract\n        if: false\n        run:"
      );
    },
    /ci\.yml contracts must include node scripts\/check-cloud-only-verification\.mjs/,
  ],
]) {
  expectContractFailure(name, mutate, expected);
}

expectContractFailure(
  "candidate PR skip boundary",
  (fixture) => {
    fixture.ciWorkflow = fixture.ciWorkflow.replace(
      `            else
              [[ "$PLAN_RESULT" == "skipped" ]]
              [[ "$BUILD_RESULT" == "skipped" ]]
              [[ "$TUI_BUILD_RESULT" == "skipped" ]]
              [[ "$ASSEMBLE_RESULT" == "skipped" ]]
            fi
          else`,
      `            else
              [[ "$PLAN_RESULT" == "skipped" ]]
              [[ "$BUILD_RESULT" == "skipped" ]]
              [[ "$TUI_BUILD_RESULT" == "success" ]]
              [[ "$ASSEMBLE_RESULT" == "skipped" ]]
            fi
          else`
    );
  },
  /ci\.yml ci-gate must require candidate desktop\/TUI jobs to be skipped/
);

expectContractFailure(
  "candidate boundary must remain under full CI",
  (fixture) => {
    fixture.ciWorkflow = fixture.ciWorkflow.replace(
      'if [[ "$FULL_CI" == "true" ]]; then',
      'if [[ "$FULL_CI" == "false" ]]; then'
    );
  },
  /ci\.yml ci-gate must require candidate desktop\/TUI jobs to be skipped/
);

console.error("[cloud-only-verification:selftest] all assertions passed");
