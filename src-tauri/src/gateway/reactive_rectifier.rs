//! Inspect bounded upstream error bodies without treating echoed input as diagnostics.

use serde_json::Value;

pub(super) fn error_messages(body: &[u8]) -> Vec<String> {
    fn collect(value: &Value, messages: &mut Vec<String>) {
        match value {
            Value::String(message) => messages.push(message.clone()),
            Value::Array(errors) => errors.iter().for_each(|error| collect(error, messages)),
            Value::Object(error) => {
                if let Some(message) = error.get("message").and_then(Value::as_str) {
                    messages.push(message.to_owned());
                }
                if let Some(message) = error.get("msg").and_then(Value::as_str) {
                    let location = error.get("loc").and_then(Value::as_array).map(|parts| {
                        parts
                            .iter()
                            .map(|part| {
                                part.as_str()
                                    .map_or_else(|| part.to_string(), str::to_owned)
                            })
                            .collect::<Vec<_>>()
                            .join(".")
                    });
                    messages.push(match location {
                        Some(location) => format!("{location}: {message}"),
                        None => message.to_owned(),
                    });
                }
                for key in ["error", "detail", "details"] {
                    if let Some(value) = error.get(key) {
                        collect(value, messages);
                    }
                }
            }
            _ => {}
        }
    }

    let text = String::from_utf8_lossy(body);
    let text = text.trim().trim_start_matches('\u{feff}').trim_start();
    match serde_json::from_str(text) {
        Ok(error) => {
            let mut messages = Vec::new();
            collect(&error, &mut messages);
            messages
        }
        Err(_) if text.starts_with(['{', '[', '"']) => Vec::new(),
        Err(_) => vec![text.to_owned()],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_complete_error_fields_and_keeps_violations_separate() {
        let body = br#"{"detail":[{"loc":["body","max_tokens"],"msg":"Field required","input":{"message":"Invalid signature in thinking block"}},{"msg":"Missing item"}],"input":"echo"}"#;
        assert_eq!(
            error_messages(body),
            ["body.max_tokens: Field required", "Missing item"]
        );
        assert!(error_messages(&body[..body.len() - 1]).is_empty());
        let with_bom = [b" \xef\xbb\xbf ".as_slice(), &body[..body.len() - 1]].concat();
        assert!(error_messages(&with_bom).is_empty());
        assert!(
            error_messages(br#"{"input":{"message":"Invalid signature in thinking block"}}"#)
                .is_empty()
        );
        assert_eq!(
            error_messages(b"Invalid signature in thinking block"),
            ["Invalid signature in thinking block"]
        );
    }
}
