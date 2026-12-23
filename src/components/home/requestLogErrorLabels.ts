import { GatewayErrorCodes, getGatewayErrorShortLabel } from "../../constants/gatewayErrorCodes";
import type { RequestLogRouteHop } from "../../services/gateway/requestLogs";

export function getErrorCodeLabel(errorCode: string) {
  return getGatewayErrorShortLabel(errorCode);
}

export function isIqQuarantineSkipReason(reason: string | null | undefined) {
  if (typeof reason !== "string") return false;
  const normalized = reason.trim().toLowerCase();
  return (
    normalized === "iq_quarantined" ||
    normalized === "provider skipped because iq quarantine is active"
  );
}

export function getIqQuarantineSkipLabel(hop: RequestLogRouteHop | null | undefined) {
  return hop?.skipped === true &&
    (hop.error_code === GatewayErrorCodes.PROVIDER_IQ_QUARANTINED ||
      isIqQuarantineSkipReason(hop.reason))
    ? "智商熔断跳过"
    : null;
}
