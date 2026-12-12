import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

const DOM_TS_TEST_FILES = [
  "src/app/__tests__/appSession.test.ts",
  "src/components/cli-manager/tabs/__tests__/useCodexModelMigration.test.ts",
  "src/hooks/__tests__/useAsyncListener.test.ts",
  "src/hooks/__tests__/useStartupTask.test.ts",
  "src/hooks/__tests__/useTheme.test.ts",
  "src/pages/image-gen/__tests__/imageGenPersistence.test.ts",
  "src/pages/providers/__tests__/providerEditorOAuthActions.test.ts",
  "src/pages/settings/__tests__/useSettingsPersistenceReadState.test.ts",
  "src/services/__tests__/clipboard.test.ts",
  "src/services/__tests__/consoleLog.test.ts",
  "src/services/__tests__/consoleLogFormatting.test.ts",
  "src/services/__tests__/frontendErrorReporter.test.ts",
  "src/services/app/__tests__/memoryDiagnostics.test.ts",
  "src/services/cli/__tests__/cliSessions.test.ts",
  "src/services/gateway/__tests__/cacheAnomalyMonitor.test.ts",
  "src/services/gateway/__tests__/gatewayEvents.test.ts",
  "src/services/gateway/__tests__/traceStore.test.ts",
  "src/services/home/__tests__/homeOverviewTabOrder.test.ts",
  "src/services/home/__tests__/homeOverviewVisibility.test.ts",
  "src/services/home/__tests__/homeUsageDayBoundary.test.ts",
  "src/services/home/__tests__/homeWorkspaceConfigDisplay.test.ts",
  "src/services/notification/__tests__/taskCompleteNotifyEvents.test.ts",
];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.join(ROOT_DIR, "src"),
    },
  },
  test: {
    testTimeout: 15000,
    restoreMocks: true,
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          setupFiles: ["src/test/setup.node.ts"],
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["**/node_modules/**", ".codex-temp/**", ...DOM_TS_TEST_FILES],
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          setupFiles: ["src/test/setup.ts"],
          include: ["src/**/*.{test,spec}.tsx", ...DOM_TS_TEST_FILES],
          exclude: ["**/node_modules/**", ".codex-temp/**"],
        },
      },
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      reportsDirectory: "coverage",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "**/*.d.ts",
        "**/node_modules/**",
        "**/__tests__/**",
        "**/*.{test,spec}.{ts,tsx}",
        "src/test/**",
        "src/generated/**",
        "src/pages/providers/types.ts",
      ],
    },
  },
});
