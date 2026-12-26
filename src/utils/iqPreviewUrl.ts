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

export type IqPreviewDiagnosticMessage =
  | { kind: "error" | "ready"; message: string }
  | { kind: "resize"; height: number };

const MIN_PREVIEW_HEIGHT = 1;
const MAX_PREVIEW_HEIGHT = 4096;

export function parseIqPreviewDiagnosticMessage(
  data: unknown,
  expectedToken: string
): IqPreviewDiagnosticMessage | null {
  if (!isRecord(data)) return null;
  const { type, token, kind, message, height } = data;
  if (type !== "aio-iq-preview-diag" || token !== expectedToken) {
    return null;
  }
  if (kind === "resize") {
    if (
      typeof height !== "number" ||
      !Number.isFinite(height) ||
      height < MIN_PREVIEW_HEIGHT ||
      height > MAX_PREVIEW_HEIGHT
    ) {
      return null;
    }
    return { kind: "resize", height };
  }
  if (
    (kind !== "error" && kind !== "ready") ||
    typeof message !== "string" ||
    message.length > MAX_DIAGNOSTIC_MESSAGE_LENGTH
  ) {
    return null;
  }
  return { kind, message };
}

const MAX_CAPTURE_FRAMES = 8;
const MAX_CAPTURE_IMAGE_BASE64_LENGTH = 512 * 1024;

function parseCaptureImage(value: unknown): IqVisualCaptureResult["frames"][number] | null {
  if (!isRecord(value)) return null;
  const { mimeType, dataBase64 } = value;
  if (mimeType !== "image/png" && mimeType !== "image/jpeg") return null;
  if (
    typeof dataBase64 !== "string" ||
    dataBase64.length === 0 ||
    dataBase64.length > MAX_CAPTURE_IMAGE_BASE64_LENGTH ||
    dataBase64.length % 4 !== 0 ||
    !BASE64.test(dataBase64)
  ) {
    return null;
  }
  return { mimeType, base64: dataBase64 };
}

export function parseIqCaptureMessage(
  data: unknown,
  expectedToken: string
): IqVisualCaptureResult | null {
  if (!isRecord(data)) return null;
  const { type, token, ok, frames, contactSheet, avgMotionPercent, reason, runtimeErrors } = data;
  if (
    type !== "aio-iq-capture" ||
    token !== expectedToken ||
    typeof ok !== "boolean" ||
    !Array.isArray(frames) ||
    frames.length > MAX_CAPTURE_FRAMES ||
    ok !== (frames.length > 0) ||
    (reason != null && (typeof reason !== "string" || reason.length > 512)) ||
    (avgMotionPercent != null &&
      (typeof avgMotionPercent !== "number" ||
        !Number.isFinite(avgMotionPercent) ||
        avgMotionPercent < 0 ||
        avgMotionPercent > 100)) ||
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
    const parsed = parseCaptureImage(frame);
    if (!parsed) return null;
    images.push(parsed);
  }

  let parsedContactSheet: IqVisualCaptureResult["contactSheet"] = null;
  if (contactSheet != null) {
    const parsed = parseCaptureImage(contactSheet);
    if (!parsed) return null;
    parsedContactSheet = parsed;
  }

  return {
    ok,
    frames: images,
    contactSheet: parsedContactSheet,
    avgMotionPercent: avgMotionPercent ?? null,
    reason: reason ?? null,
    runtimeErrors: runtimeErrors ?? [],
  };
}
