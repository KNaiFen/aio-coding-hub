import type { IqVisualCaptureResult } from "../generated/bindings";

const LOOPBACK_RENDER_URL = /^http:\/\/127\.0\.0\.1:([0-9]{1,5})\/render\/[A-Za-z0-9_-]{8,128}$/u;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/u;
const MAX_DIAGNOSTIC_MESSAGE_LENGTH = 240;

export function isTrustedLoopbackPreviewUrl(raw: string): boolean {
  const match = LOOPBACK_RENDER_URL.exec(raw);
  if (!match) return false;
  const port = Number(match[1]);
  return port >= 1 && port <= 65_535;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseIqPreviewDiagnosticMessage(
  data: unknown,
  expectedToken: string
): { kind: "error" | "ready"; message: string } | null {
  if (!isRecord(data)) return null;
  const { type, token, kind, message } = data;
  if (
    type !== "aio-iq-preview-diag" ||
    token !== expectedToken ||
    (kind !== "error" && kind !== "ready") ||
    typeof message !== "string" ||
    message.length > MAX_DIAGNOSTIC_MESSAGE_LENGTH
  ) {
    return null;
  }
  return { kind, message };
}

export function parseIqCaptureMessage(
  data: unknown,
  expectedToken: string
): IqVisualCaptureResult | null {
  if (!isRecord(data)) return null;
  const { type, token, ok, frames, reason, runtimeErrors } = data;
  if (
    type !== "aio-iq-capture" ||
    token !== expectedToken ||
    typeof ok !== "boolean" ||
    !Array.isArray(frames) ||
    frames.length > 2 ||
    ok !== (frames.length > 0) ||
    (reason != null && (typeof reason !== "string" || reason.length > 512)) ||
    (runtimeErrors != null &&
      (!Array.isArray(runtimeErrors) ||
        runtimeErrors.length > 5 ||
        runtimeErrors.some(
          (error) => typeof error !== "string" || error.length > MAX_DIAGNOSTIC_MESSAGE_LENGTH
        )))
  ) {
    return null;
  }

  const images: IqVisualCaptureResult["frames"] = [];
  for (const frame of frames) {
    if (!isRecord(frame) || frame.mimeType !== "image/png") return null;
    const { dataBase64 } = frame;
    if (
      typeof dataBase64 !== "string" ||
      dataBase64.length === 0 ||
      dataBase64.length > 360_000 ||
      dataBase64.length % 4 !== 0 ||
      !BASE64.test(dataBase64)
    ) {
      return null;
    }
    images.push({ base64: dataBase64 });
  }

  return { ok, frames: images, reason: reason ?? null, runtimeErrors: runtimeErrors ?? [] };
}
