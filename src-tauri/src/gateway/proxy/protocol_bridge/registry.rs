//! Bridge type registry.
//!
//! Maps `bridge_type` strings (e.g. `"cx2cc"`) to factory functions that
//! produce fully assembled [`Bridge`] instances.

use super::bridge::Bridge;
use crate::domain::providers::{
    CODEX_TO_ANTHROPIC_MESSAGES_BRIDGE_TYPE, CODEX_TO_OPENAI_CHAT_BRIDGE_TYPE,
    CODEX_TO_OPENAI_RESPONSES_BRIDGE_TYPE, CX2CC_BRIDGE_TYPE,
};
type BridgeEntry = (&'static str, fn() -> Bridge);

const BRIDGES: [BridgeEntry; 4] = [
    (CX2CC_BRIDGE_TYPE, cx2cc_factory),
    (
        CODEX_TO_OPENAI_CHAT_BRIDGE_TYPE,
        codex_to_openai_chat_factory,
    ),
    (
        CODEX_TO_ANTHROPIC_MESSAGES_BRIDGE_TYPE,
        codex_to_anthropic_messages_factory,
    ),
    (
        CODEX_TO_OPENAI_RESPONSES_BRIDGE_TYPE,
        codex_to_openai_responses_factory,
    ),
];

/// Look up a bridge by type identifier and construct it.
pub(crate) fn get_bridge(bridge_type: &str) -> Option<Bridge> {
    BRIDGES
        .iter()
        .find(|(kind, _)| *kind == bridge_type)
        .map(|(_, factory)| factory())
}

/// Return the list of all registered bridge type identifiers.
#[cfg(test)]
pub(crate) fn available_bridge_types() -> Vec<&'static str> {
    BRIDGES.iter().map(|(kind, _)| *kind).collect()
}

// ─── Factory functions ──────────────────────────────────────────────────────

fn cx2cc_factory() -> Bridge {
    Bridge {
        bridge_type: CX2CC_BRIDGE_TYPE,
        inbound: Box::new(super::inbound::anthropic::AnthropicMessagesInbound),
        outbound: Box::new(super::outbound::openai_responses::OpenAIResponsesOutbound),
        model_mapper: Box::new(super::cx2cc::CX2CCModelMapper),
    }
}

fn codex_to_openai_chat_factory() -> Bridge {
    Bridge {
        bridge_type: CODEX_TO_OPENAI_CHAT_BRIDGE_TYPE,
        inbound: Box::new(super::inbound::openai_responses::OpenAIResponsesInbound),
        outbound: Box::new(super::outbound::openai_chat::OpenAIChatCompletionsOutbound),
        model_mapper: Box::new(ProviderModelMapper),
    }
}

fn codex_to_anthropic_messages_factory() -> Bridge {
    Bridge {
        bridge_type: CODEX_TO_ANTHROPIC_MESSAGES_BRIDGE_TYPE,
        inbound: Box::new(super::inbound::openai_responses::OpenAIResponsesInbound),
        outbound: Box::new(super::outbound::anthropic_messages::AnthropicMessagesOutbound),
        model_mapper: Box::new(ProviderModelMapper),
    }
}

fn codex_to_openai_responses_factory() -> Bridge {
    Bridge {
        bridge_type: CODEX_TO_OPENAI_RESPONSES_BRIDGE_TYPE,
        inbound: Box::new(super::inbound::openai_responses::OpenAIResponsesInbound),
        outbound: Box::new(super::outbound::openai_responses::OpenAIResponsesOutbound),
        model_mapper: Box::new(ProviderModelMapper),
    }
}

struct ProviderModelMapper;

impl super::traits::ModelMapper for ProviderModelMapper {
    fn map(&self, source_model: &str, ctx: &super::traits::BridgeContext) -> String {
        ctx.model_mapping.map_model(source_model)
    }
}
