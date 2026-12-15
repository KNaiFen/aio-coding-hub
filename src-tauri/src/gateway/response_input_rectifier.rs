//! Normalizes the OpenAI Responses API `input` shorthand before provider routing.

use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum ResponseInputRectifierAction {
    String,
    Object,
    EmptyString,
}

impl ResponseInputRectifierAction {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::String => "string_to_array",
            Self::Object => "object_to_array",
            Self::EmptyString => "empty_string_to_empty_array",
        }
    }

    pub(super) fn original_type(self) -> &'static str {
        match self {
            Self::String | Self::EmptyString => "string",
            Self::Object => "object",
        }
    }
}

pub(super) fn rectify_response_input(root: &mut Value) -> Option<ResponseInputRectifierAction> {
    let object = root.as_object_mut()?;
    let input = object.get_mut("input")?;

    match input {
        Value::String(value) if value.is_empty() => {
            *input = Value::Array(Vec::new());
            Some(ResponseInputRectifierAction::EmptyString)
        }
        Value::String(value) => {
            let text = std::mem::take(value);
            *input = json!([{"role": "user", "content": [{"type": "input_text", "text": text}]}]);
            Some(ResponseInputRectifierAction::String)
        }
        Value::Object(value) if value.contains_key("role") || value.contains_key("type") => {
            let item = input.take();
            *input = Value::Array(vec![item]);
            Some(ResponseInputRectifierAction::Object)
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_non_empty_string_input() {
        let mut root = json!({"model":"gpt-5","input":"hello"});
        let result = rectify_response_input(&mut root).expect("changed");
        assert_eq!(result.as_str(), "string_to_array");
        assert_eq!(
            root["input"],
            json!([{"role":"user","content":[{"type":"input_text","text":"hello"}]}])
        );
    }

    #[test]
    fn normalizes_empty_string_input() {
        let mut root = json!({"input":""});
        let result = rectify_response_input(&mut root).expect("changed");
        assert_eq!(result, ResponseInputRectifierAction::EmptyString);
        assert_eq!(root["input"], json!([]));
    }

    #[test]
    fn wraps_message_and_tool_objects_but_preserves_all_fields() {
        for input in [
            json!({"role":"user","content":"hello","custom":true}),
            json!({"type":"function_call_output","call_id":"call_1","output":"ok"}),
        ] {
            let mut root = json!({"input": input.clone(), "metadata":{"keep":true}});
            let result = rectify_response_input(&mut root).expect("changed");
            assert_eq!(result, ResponseInputRectifierAction::Object);
            assert_eq!(root["input"], json!([input]));
            assert_eq!(root["metadata"]["keep"], true);
        }
    }

    #[test]
    fn passes_through_arrays_null_scalars_and_unrecognized_objects() {
        for input in [
            json!([]),
            Value::Null,
            json!(42),
            json!({"content":"without role"}),
        ] {
            let original = json!({"input": input});
            let mut root = original.clone();
            assert!(rectify_response_input(&mut root).is_none());
            assert_eq!(root, original);
        }
    }

    #[test]
    fn passes_through_non_object_roots() {
        for mut root in [Value::Null, json!([]), json!("input")] {
            assert!(rectify_response_input(&mut root).is_none());
        }
    }
}
