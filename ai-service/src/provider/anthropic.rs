//! Anthropic Messages format: request body and stream handling (4.4, 4.6).
use super::errors::{from_type, UpCode};
use super::{Item, Turn};
use serde_json::{json, Value};

/// `{"model", "max_tokens", "system", "messages", "stream": true}`. Consecutive messages of the same role are merged
/// with a blank line (the API requires alternation); no sampling parameters, no `thinking`; the thinking strength
/// (`output_config.effort`) is added by `put_effort`. Prompt caching: `system` is one text block with a
/// `cache_control` breakpoint, and so is the last message before the final one (the history up to the new question):
/// two breakpoints, the incremental cache of the conversation.
pub fn body(model: &str, system: &str, turns: &[Turn], max_tokens: i64) -> Value {
    let mut merged: Vec<(&str, String)> = Vec::new();
    for t in turns {
        match merged.last_mut() {
            Some((role, text)) if *role == t.role.as_str() => {
                text.push_str("\n\n");
                text.push_str(&t.content);
            }
            _ => merged.push((t.role.as_str(), t.content.clone())),
        }
    }
    let last_history = merged.len().checked_sub(2);
    let messages: Vec<Value> = merged
        .into_iter()
        .enumerate()
        .map(|(i, (role, content))| {
            if Some(i) == last_history {
                json!({"role": role, "content": [{"type": "text", "text": content, "cache_control": {"type": "ephemeral"}}]})
            } else {
                json!({"role": role, "content": content})
            }
        })
        .collect();
    json!({
        "model": model,
        "max_tokens": max_tokens,
        "system": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
        "messages": messages,
        "stream": true,
    })
}

#[derive(Default)]
pub struct State {
    text: bool,
    refused: bool,
    /// `message_stop` arrived: the only normal end of an Anthropic stream (4.6)
    stopped: bool,
    /// The input tokens reported so far
    input: i64,
}

fn int(v: Option<&Value>) -> Option<i64> {
    v.and_then(Value::as_i64)
}

/// The whole input of a usage object: `input_tokens` plus the two cache figures; `None` without `input_tokens`.
fn input_sum(u: Option<&Value>) -> Option<i64> {
    let get = |k: &str| int(u.and_then(|u| u.get(k)));
    let base = get("input_tokens")?;
    Some(
        base + get("cache_creation_input_tokens").unwrap_or(0)
            + get("cache_read_input_tokens").unwrap_or(0),
    )
}

impl State {
    /// Handles one named event (the name falls back to the `type` in the data).
    pub fn on_event(&mut self, name: &str, data: &str, out: &mut Vec<Item>) {
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            out.push(Item::Fail(UpCode::Protocol));
            return;
        };
        let name = if name == "message" {
            v.get("type").and_then(Value::as_str).unwrap_or(name)
        } else {
            name
        };
        match name {
            "message_start" => {
                let u = v.get("message").and_then(|m| m.get("usage"));
                let c1 = int(u.and_then(|u| u.get("cache_creation_input_tokens")));
                let c2 = int(u.and_then(|u| u.get("cache_read_input_tokens")));
                if let Some(n) = input_sum(u) {
                    self.input = n;
                    out.push(Item::Usage {
                        input: Some(n),
                        output: None,
                    });
                }
                if let Some(n) = c2 {
                    out.push(Item::Cached(n));
                }
                if let Some(n) = c1 {
                    out.push(Item::CacheWrite(n));
                }
            }
            // Extended thinking (a model or gateway may enable it on its own): the thinking text is reported as
            // `Reasoning`; signatures and the data of redacted blocks are never read
            "content_block_start" => {
                let t = v
                    .get("content_block")
                    .and_then(|b| b.get("type"))
                    .and_then(Value::as_str);
                if matches!(t, Some("thinking" | "redacted_thinking")) {
                    out.push(Item::Thinking);
                }
                if t == Some("thinking") {
                    if let Some(r) = v
                        .get("content_block")
                        .and_then(|b| b.get("thinking"))
                        .and_then(Value::as_str)
                        .filter(|r| !r.is_empty())
                    {
                        out.push(Item::Reasoning(r.to_string()));
                    }
                }
            }
            "content_block_delta" => {
                let d = v.get("delta");
                match d.and_then(|d| d.get("type")).and_then(Value::as_str) {
                    Some("text_delta") => {
                        if let Some(t) = d.and_then(|d| d.get("text")).and_then(Value::as_str) {
                            if !t.is_empty() {
                                self.text = true;
                                out.push(Item::Text(t.to_string()));
                            }
                        }
                    }
                    Some("thinking_delta") => {
                        match d
                            .and_then(|d| d.get("thinking"))
                            .and_then(Value::as_str)
                            .filter(|r| !r.is_empty())
                        {
                            Some(r) => out.push(Item::Reasoning(r.to_string())),
                            None => out.push(Item::Thinking),
                        }
                    }
                    _ => {}
                }
            }
            "message_delta" => {
                if let Some(n) = int(v
                    .get("usage")
                    .and_then(|u| u.get("cache_read_input_tokens")))
                {
                    out.push(Item::Cached(n));
                }
                if let Some(n) = int(v
                    .get("usage")
                    .and_then(|u| u.get("cache_creation_input_tokens")))
                {
                    out.push(Item::CacheWrite(n));
                }
                // a gateway that translates another format knows the input only now (it sent 0 at the start); a smaller
                // figure never lowers the one already reported
                let input = input_sum(v.get("usage")).filter(|n| *n > self.input);
                if let Some(n) = input {
                    self.input = n;
                }
                let output = int(v.get("usage").and_then(|u| u.get("output_tokens")));
                if input.is_some() || output.is_some() {
                    out.push(Item::Usage { input, output });
                }
                match v
                    .get("delta")
                    .and_then(|d| d.get("stop_reason"))
                    .and_then(Value::as_str)
                {
                    Some("refusal") => self.refused = true,
                    Some("max_tokens" | "model_context_window_exceeded") => {
                        out.push(Item::Truncated)
                    }
                    _ => {}
                }
            }
            "message_stop" => {
                self.stopped = true;
                out.push(self.end());
            }
            "error" => {
                let t = v
                    .get("error")
                    .and_then(|e| e.get("type"))
                    .and_then(Value::as_str)
                    .and_then(from_type)
                    .unwrap_or(UpCode::Server);
                out.push(Item::Fail(t));
            }
            _ => {}
        }
    }

    /// The answer after `message_stop`.
    fn end(&self) -> Item {
        if self.refused && !self.text {
            Item::Fail(UpCode::Refused)
        } else {
            Item::Done
        }
    }

    /// The end of the body. Unlike the OpenAI format, a body that ends before `message_stop` was cut short:
    /// `ai.up.protocol` (the text so far is kept, the answer is saved as an error and can be retried).
    pub fn finish(&mut self) -> Item {
        if self.stopped {
            self.end()
        } else {
            Item::Fail(UpCode::Protocol)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::Role;
    use super::*;

    fn run(events: &[(&str, &str)]) -> Vec<Item> {
        let mut s = State::default();
        let mut out = Vec::new();
        for (n, d) in events {
            s.on_event(n, d, &mut out);
            if matches!(out.last(), Some(Item::Done | Item::Fail(_))) {
                return out;
            }
        }
        out.push(s.finish());
        out
    }

    #[test]
    fn body_merges_roles() {
        let t = [
            Turn {
                role: Role::User,
                content: "a".into(),
            },
            Turn {
                role: Role::User,
                content: "b".into(),
            },
            Turn {
                role: Role::Assistant,
                content: "c".into(),
            },
            Turn {
                role: Role::User,
                content: "d".into(),
            },
        ];
        let b = body("m", "sys", &t, 8192);
        assert_eq!(
            serde_json::to_string(&b).expect("json"),
            r#"{"model":"m","max_tokens":8192,"system":[{"type":"text","text":"sys","cache_control":{"type":"ephemeral"}}],"messages":[{"role":"user","content":"a\n\nb"},{"role":"assistant","content":[{"type":"text","text":"c","cache_control":{"type":"ephemeral"}}]},{"role":"user","content":"d"}],"stream":true}"#
        );
    }

    #[test]
    fn cache_write_tokens_are_reported() {
        let out = run(&[
            (
                "message_start",
                r#"{"type":"message_start","message":{"usage":{"input_tokens":4,"cache_creation_input_tokens":13000,"cache_read_input_tokens":0}}}"#,
            ),
            (
                "message_delta",
                r#"{"type":"message_delta","delta":{},"usage":{"output_tokens":3,"cache_creation_input_tokens":13000}}"#,
            ),
        ]);
        assert!(out.contains(&Item::CacheWrite(13000)));
        assert!(out.contains(&Item::Usage {
            input: Some(13004),
            output: None
        }));
    }

    #[test]
    fn events() {
        let out = run(&[
            (
                "message_start",
                r#"{"type":"message_start","message":{"usage":{"input_tokens":10,"cache_read_input_tokens":2}}}"#,
            ),
            ("ping", r#"{"type":"ping"}"#),
            ("content_block_start", r#"{"type":"content_block_start"}"#),
            (
                "content_block_delta",
                r#"{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}"#,
            ),
            (
                "content_block_delta",
                r#"{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"x"}}"#,
            ),
            (
                "message_delta",
                r#"{"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":3}}"#,
            ),
            ("message_stop", r#"{"type":"message_stop"}"#),
        ]);
        assert_eq!(
            out,
            vec![
                Item::Usage {
                    input: Some(12),
                    output: None
                },
                Item::Cached(2),
                Item::Text("Hi".into()),
                Item::Reasoning("x".into()),
                Item::Usage {
                    input: None,
                    output: Some(3)
                },
                Item::Truncated,
                Item::Done
            ]
        );
        let out = run(&[
            ("message_start", r#"{"message":{}}"#),
            ("message_delta", r#"{"delta":{"stop_reason":"refusal"}}"#),
            ("message_stop", "{}"),
        ]);
        assert_eq!(out, vec![Item::Fail(UpCode::Refused)]);
        let out = run(&[(
            "error",
            r#"{"type":"error","error":{"type":"overloaded_error","message":"m"}}"#,
        )]);
        assert_eq!(out, vec![Item::Fail(UpCode::Overloaded)]);
        // the name may come from the data's type
        let out = run(&[("message", r#"{"type":"message_stop"}"#)]);
        assert_eq!(out, vec![Item::Done]);
        assert_eq!(run(&[]), vec![Item::Fail(UpCode::Protocol)]);
        assert_eq!(run(&[("x", "nope")]), vec![Item::Fail(UpCode::Protocol)]);
    }

    #[test]
    fn a_full_context_window_counts_as_cut_off() {
        let out = run(&[
            (
                "content_block_delta",
                r#"{"type":"content_block_delta","delta":{"type":"text_delta","text":"Half"}}"#,
            ),
            (
                "message_delta",
                r#"{"type":"message_delta","delta":{"stop_reason":"model_context_window_exceeded"}}"#,
            ),
            ("message_stop", r#"{"type":"message_stop"}"#),
        ]);
        assert_eq!(
            out,
            vec![Item::Text("Half".into()), Item::Truncated, Item::Done]
        );
    }

    #[test]
    fn input_tokens_of_the_end_only_raise_the_figure_of_the_start() {
        let inputs = |start: &str, end: &str| -> Vec<i64> {
            let a = format!(r#"{{"message":{{"usage":{start}}}}}"#);
            let b = format!(r#"{{"delta":{{}},"usage":{end}}}"#);
            run(&[
                ("message_start", a.as_str()),
                ("message_delta", b.as_str()),
                ("message_stop", "{}"),
            ])
            .into_iter()
            .filter_map(|i| match i {
                Item::Usage { input, .. } => input,
                _ => None,
            })
            .collect()
        };
        assert_eq!(
            inputs(
                r#"{"input_tokens":0}"#,
                r#"{"input_tokens":900,"output_tokens":3}"#
            ),
            [0, 900]
        );
        // without an output figure too, with the cache figures of the same object
        assert_eq!(
            inputs(
                r#"{"input_tokens":0}"#,
                r#"{"input_tokens":900,"cache_read_input_tokens":100}"#
            ),
            [0, 1000]
        );
        assert_eq!(
            inputs(
                r#"{"input_tokens":10}"#,
                r#"{"input_tokens":10,"output_tokens":3}"#
            ),
            [10]
        );
        assert_eq!(
            inputs(
                r#"{"input_tokens":4,"cache_read_input_tokens":2000}"#,
                r#"{"input_tokens":4,"output_tokens":3}"#
            ),
            [2004]
        );
    }

    #[test]
    fn thinking_deltas_become_reasoning_and_redacted_blocks_stay_facts() {
        let out = run(&[
            (
                "message_start",
                r#"{"message":{"usage":{"input_tokens":3}}}"#,
            ),
            (
                "content_block_start",
                r#"{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}"#,
            ),
            (
                "content_block_delta",
                r#"{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"made-up idea"}}"#,
            ),
            (
                "content_block_delta",
                r#"{"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"c2lnbmF0dXJl"}}"#,
            ),
            (
                "content_block_stop",
                r#"{"type":"content_block_stop","index":0}"#,
            ),
            (
                "content_block_start",
                r#"{"type":"content_block_start","index":1,"content_block":{"type":"redacted_thinking","data":"bWFkZS11cA=="}}"#,
            ),
            (
                "content_block_start",
                r#"{"type":"content_block_start","index":2,"content_block":{"type":"text","text":""}}"#,
            ),
            (
                "content_block_delta",
                r#"{"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"Answer"}}"#,
            ),
            ("message_stop", r#"{"type":"message_stop"}"#),
        ]);
        assert_eq!(
            out,
            vec![
                Item::Usage {
                    input: Some(3),
                    output: None
                },
                Item::Thinking,
                Item::Reasoning("made-up idea".into()),
                Item::Thinking,
                Item::Text("Answer".into()),
                Item::Done
            ]
        );
        let dump = format!("{out:?}");
        assert!(!dump.contains("c2lnbmF0dXJl"));
        assert!(!dump.contains("bWFkZS11cA=="));
    }

    #[test]
    fn thinking_delta_without_text_is_only_a_fact() {
        for d in [
            r#"{"type":"thinking_delta","thinking":""}"#,
            r#"{"type":"thinking_delta"}"#,
            r#"{"type":"thinking_delta","thinking":5}"#,
        ] {
            let ev = format!(r#"{{"type":"content_block_delta","index":0,"delta":{d}}}"#);
            let out = run(&[
                ("content_block_delta", ev.as_str()),
                ("message_stop", r#"{"type":"message_stop"}"#),
            ]);
            assert_eq!(out, vec![Item::Thinking, Item::Done], "{d}");
        }
        let out = run(&[
            (
                "content_block_start",
                r#"{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"abc"}}"#,
            ),
            ("message_stop", r#"{"type":"message_stop"}"#),
        ]);
        assert_eq!(
            out,
            vec![Item::Thinking, Item::Reasoning("abc".into()), Item::Done]
        );
    }

    #[test]
    fn a_body_that_ends_before_message_stop_is_cut_short() {
        let out = run(&[
            (
                "message_start",
                r#"{"type":"message_start","message":{"usage":{"input_tokens":4}}}"#,
            ),
            (
                "content_block_delta",
                r#"{"type":"content_block_delta","delta":{"type":"text_delta","text":"Half an ans"}}"#,
            ),
        ]);
        assert_eq!(
            out,
            vec![
                Item::Usage {
                    input: Some(4),
                    output: None
                },
                Item::Text("Half an ans".into()),
                Item::Fail(UpCode::Protocol)
            ]
        );
        // also after message_delta (stop reason and usage, but no message_stop)
        let out = run(&[
            ("message_start", r#"{"message":{}}"#),
            (
                "content_block_delta",
                r#"{"delta":{"type":"text_delta","text":"a"}}"#,
            ),
            (
                "message_delta",
                r#"{"delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}"#,
            ),
        ]);
        assert_eq!(out.last(), Some(&Item::Fail(UpCode::Protocol)));
        // only pings: no message at all
        assert_eq!(
            run(&[("ping", r#"{"type":"ping"}"#)]),
            vec![Item::Fail(UpCode::Protocol)]
        );
        // finish() after message_stop keeps the normal end
        let mut s = State::default();
        let mut out = Vec::new();
        s.on_event("message_stop", "{}", &mut out);
        assert_eq!(out, vec![Item::Done]);
        assert_eq!(s.finish(), Item::Done);
    }
}
