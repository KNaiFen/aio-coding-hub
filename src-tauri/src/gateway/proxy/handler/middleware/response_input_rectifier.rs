//! Middleware: normalizes non-array Responses API input for Codex and Grok.

use super::{MiddlewareAction, ProxyContext};
use crate::gateway::proxy::handler::early_error::push_special_setting;
use crate::gateway::proxy::is_openai_responses_path;
use crate::gateway::response_input_rectifier;
use axum::body::Bytes;
use axum::http::Method;

pub(in crate::gateway::proxy::handler) struct ResponseInputRectifierMiddleware;

impl ResponseInputRectifierMiddleware {
    pub(in crate::gateway::proxy::handler) fn run<R: tauri::Runtime>(
        mut ctx: ProxyContext<R>,
    ) -> MiddlewareAction<R> {
        let enabled = ctx
            .runtime_settings
            .as_ref()
            .expect("runtime_settings must be populated before Responses input normalization")
            .enable_response_input_rectifier;
        if !enabled
            || ctx.req_method != Method::POST
            || !is_openai_responses_path(&ctx.cli_key, &ctx.forwarded_path)
        {
            return MiddlewareAction::Continue(Box::new(ctx));
        }

        let Some(root) = ctx.introspection_json.as_mut() else {
            return MiddlewareAction::Continue(Box::new(ctx));
        };
        let Some(action) = response_input_rectifier::rectify_response_input(root) else {
            return MiddlewareAction::Continue(Box::new(ctx));
        };

        ctx.body_bytes = Bytes::from(root.to_string());
        ctx.strip_request_content_encoding_seed = true;
        push_special_setting(
            &ctx.special_settings,
            serde_json::json!({
                "type": "response_input_rectifier",
                "scope": "request",
                "hit": true,
                "action": action.as_str(),
                "originalType": action.original_type(),
            }),
        );

        MiddlewareAction::Continue(Box::new(ctx))
    }
}

#[cfg(test)]
mod tests {
    use super::is_openai_responses_path;

    #[test]
    fn accepts_supported_responses_paths_only() {
        for path in [
            "/responses",
            "/responses/",
            "/v1/responses",
            "/v1/responses/",
            "/v1/codex/responses",
        ] {
            assert!(is_openai_responses_path("codex", path));
        }
        for path in [
            "/v1/chat/completions",
            "/v1/alpha/search",
            "/v1/responses/extra",
            "responses",
        ] {
            assert!(!is_openai_responses_path("codex", path));
        }
        assert!(is_openai_responses_path("grok", "/v1/responses"));
        assert!(!is_openai_responses_path("grok", "/v1/codex/responses"));
    }
}
