import { describe, expect, it } from "vitest";
import {
  isTrustedLoopbackPreviewUrl,
  parseIqCaptureMessage,
  parseIqPreviewDiagnosticMessage,
} from "../iqPreviewUrl";

const token = "Abcd_123-XYZ";
const pngBase64 = "iVBORw0KGgo=";
const frame = { mimeType: "image/png", dataBase64: pngBase64 };
const capture = { type: "aio-iq-capture", token, ok: true, frames: [frame], reason: null, runtimeErrors: [] };

describe("isTrustedLoopbackPreviewUrl", () => {
  it.each([1, 80, 65_535])("accepts an explicit loopback port %s", (port) => {
    expect(isTrustedLoopbackPreviewUrl(`http://127.0.0.1:${port}/render/${token}`)).toBe(true);
  });

  it.each([
    `https://127.0.0.1:3333/render/${token}`,
    `http://localhost:3333/render/${token}`,
    `http://127.0.0.2:3333/render/${token}`,
    `http://example.test:3333/render/${token}`,
    `http://user:pass@127.0.0.1:3333/render/${token}`,
    `http://127.0.0.1:3333/render/${token}?`,
    `http://127.0.0.1:3333/render/${token}#`,
    `http://127.0.0.1/render/${token}`,
    `http://127.0.0.1:0/render/${token}`,
    `http://127.0.0.1:65536/render/${token}`,
    `http://127.0.0.1:3333/render/${token}/other`,
    `http://127.0.0.1:3333/render/${token}\n`,
    "http://127.0.0.1:3333/render/short",
    "http://127.0.0.1:3333/render/long-%2F-token",
    `http://127.0.0.1:3333/render/${"a".repeat(129)}`,
  ])("rejects noncanonical render URL %j", (url) => {
    expect(isTrustedLoopbackPreviewUrl(url)).toBe(false);
  });
});

describe("parseIqCaptureMessage", () => {
  it("converts up to two PNG message frames to IPC images", () => {
    expect(parseIqCaptureMessage({ ...capture, frames: [frame, frame] }, token)).toEqual({
      ok: true,
      frames: Array.from({ length: 2 }, () => ({ base64: pngBase64 })),
      reason: null,
      runtimeErrors: [],
    });
  });

  it("accepts a typed capture failure", () => {
    const failure = { ok: false, frames: [], reason: "截帧失败" };
    expect(parseIqCaptureMessage({ ...capture, ...failure }, token)).toEqual({ ...failure, runtimeErrors: [] });
  });

  it("forwards at most five bounded runtime errors", () => {
    const runtimeErrors = ["one", "two", "three", "four", "five"];
    expect(parseIqCaptureMessage({ ...capture, runtimeErrors }, token)?.runtimeErrors).toEqual(runtimeErrors);
    expect(parseIqCaptureMessage({ ...capture, runtimeErrors: [...runtimeErrors, "six"] }, token)).toBeNull();
  });

  it.each([
    ["not an object", null],
    ["wrong type", { ...capture, type: "other" }],
    ["wrong token", { ...capture, token: "wrong-token" }],
    ["nonboolean ok", { ...capture, ok: "true" }],
    ["empty success", { ...capture, frames: [] }],
    ["too many frames", { ...capture, frames: [frame, frame, frame] }],
    ["wrong mime", { ...capture, frames: [{ ...frame, mimeType: "image/jpeg" }] }],
    ["missing base64", { ...capture, frames: [{ mimeType: "image/png" }] }],
    ["empty base64", { ...capture, frames: [{ ...frame, dataBase64: "" }] }],
    ["invalid base64", { ...capture, frames: [{ ...frame, dataBase64: "A==!" }] }],
    ["invalid length", { ...capture, frames: [{ ...frame, dataBase64: "ABC" }] }],
    ["oversize frame", { ...capture, frames: [{ ...frame, dataBase64: "AAAA".repeat(90_001) }] }],
  ])("ignores %s", (_case, message) => {
    expect(parseIqCaptureMessage(message, token)).toBeNull();
  });
});

describe("parseIqPreviewDiagnosticMessage", () => {
  const diagnostic = { type: "aio-iq-preview-diag", token, kind: "error", message: "x".repeat(240) };

  it("accepts errors at the text limit and an empty ready message", () => {
    expect(parseIqPreviewDiagnosticMessage(diagnostic, token)).toEqual({
      kind: "error",
      message: diagnostic.message,
    });
    expect(
      parseIqPreviewDiagnosticMessage({ ...diagnostic, kind: "ready", message: "" }, token)
    ).toEqual({ kind: "ready", message: "" });
  });

  it.each([
    { ...diagnostic, type: "aio-iq-capture" },
    { ...diagnostic, token: "another-preview" },
    { ...diagnostic, kind: "warning" },
    { ...diagnostic, message: null },
    { ...diagnostic, message: "x".repeat(241) },
  ])("rejects an invalid diagnostic: %j", (message) => {
    expect(parseIqPreviewDiagnosticMessage(message, token)).toBeNull();
  });
});
