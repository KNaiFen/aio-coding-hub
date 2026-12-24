import { lazy, Suspense } from "react";
import type { ComponentType } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "../layout/AppLayout";
import { HomePage } from "../pages/HomePage";
import { Spinner } from "../ui/Spinner";

const GatewayPolicyPage = lazy(() =>
  import("../pages/GatewayPolicyPage").then((m) => ({ default: m.GatewayPolicyPage }))
);
const IqTestsPage = lazy(() =>
  import("../pages/IqTestsPage").then((m) => ({ default: m.IqTestsPage }))
);
const ConsolePage = lazy(() =>
  import("../pages/ConsolePage").then((m) => ({ default: m.ConsolePage }))
);
const LogsPage = lazy(() => import("../pages/LogsPage").then((m) => ({ default: m.LogsPage })));
const ProvidersPage = lazy(() =>
  import("../pages/ProvidersPage").then((m) => ({ default: m.ProvidersPage }))
);
const SettingsPage = lazy(() =>
  import("../pages/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);
const UsagePage = lazy(() => import("../pages/UsagePage").then((m) => ({ default: m.UsagePage })));

function PageLoadingFallback() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner />
    </div>
  );
}

function LazyPage({ Page }: { Page: ComponentType }) {
  return (
    <Suspense fallback={<PageLoadingFallback />}>
      <Page />
    </Suspense>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<HomePage />} />
        <Route path="/providers" element={<LazyPage Page={ProvidersPage} />} />
        <Route path="/logs" element={<LazyPage Page={LogsPage} />} />
        <Route path="/console" element={<LazyPage Page={ConsolePage} />} />
        <Route path="/usage" element={<LazyPage Page={UsagePage} />} />
        <Route path="/settings/*" element={<LazyPage Page={SettingsPage} />} />
        <Route path="/gateway" element={<LazyPage Page={GatewayPolicyPage} />} />
        <Route path="/iq-tests" element={<LazyPage Page={IqTestsPage} />} />
        <Route path="/cli-manager" element={<Navigate to="/gateway" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
