import { describe, expect, it, vi } from "vitest";
import { commands } from "../../../generated/bindings";
import type { ActiveRequest } from "../activeRequests";
import {
  activeRequestLogsSnapshot,
  countActiveInferenceRequests,
  isActiveInferenceRequest,
} from "../activeRequests";

vi.mock("../../../generated/bindings", () => ({
  commands: { activeRequestLogsSnapshot: vi.fn() },
}));

function activeRequest(overrides: Partial<ActiveRequest> = {}): ActiveRequest {
  return {
    trace_id: "trace-1",
    cli_key: "codex",
    method: "POST",
    path: "/v1/responses",
    query: null,
    session_id: "session-1",
    requested_model: "gpt-5",
    internal_source: null,
    created_at_ms: 1_000,
    last_activity_ms: 2_000,
    current_attempt: null,
    live_phase: null,
    upload_sent_bytes: null,
    upload_total_bytes: null,
    stream_chunks: null,
    stream_received_bytes: null,
    live_output_tokens: null,
    ...overrides,
    special_settings_json: overrides.special_settings_json ?? null,
  };
}

describe("services/gateway/activeRequests", () => {
  it("keeps known phases and integer byte counts and normalizes old or invalid fields", async () => {
    const row = activeRequest({
      live_phase: "uploading",
      upload_sent_bytes: 0,
      upload_total_bytes: 1024,
    });
    const legacy = {
      ...row,
      live_phase: undefined,
      upload_sent_bytes: undefined,
      upload_total_bytes: undefined,
    };
    const invalid = { ...row, live_phase: "done", upload_sent_bytes: "10", upload_total_bytes: 1.5 };
    const streaming = activeRequest({
      live_phase: "streaming",
      internal_source: "iq_test",
      stream_chunks: 4,
      stream_received_bytes: 4096,
      live_output_tokens: 32,
    });
    vi.mocked(commands.activeRequestLogsSnapshot).mockResolvedValue({
      status: "ok",
      data: [
        row,
        legacy,
        invalid,
        {
          ...row,
          live_phase: "streaming",
          upload_sent_bytes: -1,
          upload_total_bytes: Infinity,
        },
        streaming,
      ] as ActiveRequest[],
    });
    await expect(activeRequestLogsSnapshot()).resolves.toEqual([
      row,
      activeRequest(),
      activeRequest(),
      activeRequest({ live_phase: "streaming" }),
      streaming,
    ]);
  });

  it("recognizes live inference and compaction endpoints only", () => {
    expect(isActiveInferenceRequest(activeRequest())).toBe(true);
    expect(
      isActiveInferenceRequest(
        activeRequest({ path: "/v1/responses/compact/", session_id: "compact" })
      )
    ).toBe(true);
    expect(
      isActiveInferenceRequest(
        activeRequest({
          cli_key: "claude",
          path: "/v1/messages",
          session_id: "claude-session",
        })
      )
    ).toBe(true);
    expect(
      isActiveInferenceRequest(
        activeRequest({
          cli_key: "grok",
          path: "/v1/chat/completions",
          session_id: "grok-session",
        })
      )
    ).toBe(true);
    expect(
      isActiveInferenceRequest(
        activeRequest({
          cli_key: "gemini",
          path: "/v1beta/models/gemini-2.5-pro:streamGenerateContent",
          session_id: "gemini-session",
        })
      )
    ).toBe(true);

    expect(isActiveInferenceRequest(activeRequest({ method: "GET", path: "/v1/models" }))).toBe(
      false
    );
    expect(isActiveInferenceRequest(activeRequest({ path: "/v1/alpha/search" }))).toBe(false);
    expect(
      isActiveInferenceRequest(
        activeRequest({ cli_key: "claude", path: "/v1/messages/count_tokens" })
      )
    ).toBe(false);
  });

  it("counts each parent and subagent inference request", () => {
    const parents = Array.from({ length: 3 }, (_, index) =>
      activeRequest({
        trace_id: `parent-${index + 1}`,
        session_id: `parent-session-${index + 1}`,
      })
    );
    const subagents = Array.from({ length: 10 }, (_, index) =>
      activeRequest({
        trace_id: `subagent-${index + 1}`,
        session_id: `subagent-session-${index + 1}`,
      })
    );

    expect(countActiveInferenceRequests([...parents, ...subagents])).toBe(13);
    expect(countActiveInferenceRequests([...parents, ...subagents.slice(0, -2)])).toBe(11);
  });

  it("counts parallel inference requests in the same session separately", () => {
    expect(
      countActiveInferenceRequests([
        activeRequest({ trace_id: "parallel-1", session_id: "shared-session" }),
        activeRequest({ trace_id: "parallel-2", session_id: "shared-session" }),
      ])
    ).toBe(2);
  });

  it("excludes auxiliary and non-POST requests from the active inference count", () => {
    expect(
      countActiveInferenceRequests([
        activeRequest({ trace_id: "inference" }),
        activeRequest({ trace_id: "models", method: "GET", path: "/v1/models" }),
        activeRequest({ trace_id: "search", path: "/v1/alpha/search" }),
        activeRequest({
          trace_id: "token-count",
          cli_key: "claude",
          path: "/v1/messages/count_tokens",
        }),
      ])
    ).toBe(1);
  });
});
