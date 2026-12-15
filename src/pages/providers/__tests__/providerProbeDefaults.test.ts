import { describe, expect, it } from "vitest";
import { getConfiguredProbeModel } from "../providerProbeDefaults";

describe("provider probe model hint", () => {
  it("uses configured model hints without inventing a model for empty configuration", () => {
    const configured = {
      availability_test_model: " explicit-model ",
      model_mapping: { default_model: "mapped-model", exact: { "explicit-model": "wire-model" } },
      claude_models: { main_model: "claude-model" },
    };

    expect(getConfiguredProbeModel(configured)).toBe("explicit-model");
    expect(getConfiguredProbeModel({ ...configured, availability_test_model: " " })).toBe(
      "mapped-model"
    );
    const empty = {
      availability_test_model: null,
      model_mapping: { default_model: null, exact: {} },
      claude_models: {},
    };
    expect(getConfiguredProbeModel({ ...empty, claude_models: configured.claude_models })).toBe(
      "claude-model"
    );
    expect(getConfiguredProbeModel(empty)).toBeNull();
  });
});
