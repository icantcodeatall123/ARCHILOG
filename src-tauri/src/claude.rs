//! The user's own Claude, reached with their own API key (D-170). One of the places Archilog goes
//! online (CLAUDE.md rule 8): only after the user linked a key, and only with the photos that are
//! to be identified. It talks to api.anthropic.com and nowhere else.

use std::time::Duration;

use anthropic::types::beta::messages::{
    BetaBase64ImageSourceMediaType, BetaCacheControl, BetaContentBlockParam, BetaEffortLevel,
    BetaFallbacksParam, BetaImageBlockParam, BetaMessageParam, BetaOutputConfig, BetaOutputError,
    BetaStopReason, BetaTextBlockParam, MessageCreateParams,
};
use anthropic::{ApiErrorKind, CallError, Client, ConfigError};
use serde::Serialize;
use specta::Type;

use crate::ask::{self, Answer};

/// The models the user can pick, best first (`claudeModel`). Each reads images at the size
/// `ask::TOKENS_API` allows.
pub const MODELS: &[&str] = &["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"];

pub const KEYS_PAGE: &str = "https://platform.claude.com/keys/api-keys";

/// An answer is some 400 tokens; the rest is room to think.
const MAX_TOKENS: i64 = 8000;
/// Lets another model answer when the asked one declines, within the same request.
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

/// Why nothing can be identified right now. The queue waits until it is solved.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ClaudeProblem {
    /// The key is wrong, or was deleted in the Console.
    Key,
    /// The key may not use this model.
    Access,
    /// No credit, or a spend limit was reached.
    Credit,
    /// No connection to Claude.
    Offline,
    /// Claude is overloaded, or the key's rate limit was reached.
    Busy,
}

/// Why one image has no answer. Kept with the image, so it is text the UI knows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoAnswer {
    Refused,
    Garbled,
    Rejected,
}

impl NoAnswer {
    pub fn code(self) -> &'static str {
        match self {
            Self::Refused => "refused",
            Self::Garbled => "garbled",
            Self::Rejected => "rejected",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trouble {
    /// With the account or the connection: asking about another image would fail too.
    Claude(ClaudeProblem),
    /// With this image alone.
    Image(NoAnswer),
}

pub fn client(key: &str) -> Result<Client, ConfigError> {
    // Not from the environment: a key set for other tools on this PC is not the one linked here.
    Client::builder()
        .api_key(key)
        .timeout(Duration::from_secs(120))
        .connect_timeout(Duration::from_secs(10))
        .max_retries(3)
        .build()
}

/// Check a key without spending anything: may it use this model?
pub async fn check(client: &Client, model: &str) -> Result<(), ClaudeProblem> {
    match client.models().retrieve(model).await {
        Ok(_) => Ok(()),
        Err(e) => match trouble(&e) {
            Trouble::Claude(p) => Err(p),
            Trouble::Image(_) => Err(ClaudeProblem::Access),
        },
    }
}

pub struct Question {
    pub photo: Vec<u8>,
    /// PNG only for a photo with transparency.
    pub mime: &'static str,
    pub facts: String,
    /// The tags to choose from: the same for every photo, so it is cached with the instructions.
    pub tags: String,
}

fn params(model: &str, q: &Question) -> MessageCreateParams {
    let kind = match q.mime {
        "image/png" => BetaBase64ImageSourceMediaType::Png,
        _ => BetaBase64ImageSourceMediaType::Jpeg,
    };
    let photo = BetaImageBlockParam::from_bytes(&q.photo, kind);
    let params = MessageCreateParams::new(
        model,
        [BetaMessageParam::user([
            photo.into(),
            BetaContentBlockParam::text(q.facts.clone()),
        ])],
        MAX_TOKENS,
    )
    .system([
        BetaTextBlockParam::new(ask::INSTRUCTIONS),
        BetaTextBlockParam::new(q.tags.clone()).cache_control(BetaCacheControl::ephemeral()),
    ])
    .output_config(BetaOutputConfig::new().effort(BetaEffortLevel::Medium));
    if model.starts_with("claude-haiku") {
        // Haiku has no model to fall back to.
        return params;
    }
    params
        .add_beta(FALLBACK_BETA)
        .fallbacks(BetaFallbacksParam::Default)
}

/// Ask about one photo. Returns the answer and the model that gave it.
pub async fn identify(
    client: &Client,
    model: &str,
    q: &Question,
) -> Result<(Answer, String), Trouble> {
    let params = params(model, q);
    // An answer that does not fit its form is rare and usually fits the second time.
    for last in [false, true] {
        let reply = client
            .beta()
            .messages()
            .parse::<Answer>(&params)
            .await
            .map_err(|e| trouble(&e))?;
        let usage = &reply.message.usage;
        tracing::info!(
            model = reply.message.model.as_ref(),
            input = usage.input_tokens,
            cached = usage.cache_read_input_tokens,
            output = usage.output_tokens,
            "asked Claude about an image"
        );
        match reply.parsed_output {
            Ok(answer) => return Ok((answer, reply.message.model.as_ref().to_owned())),
            Err(BetaOutputError::Refusal(_)) => return Err(Trouble::Image(NoAnswer::Refused)),
            Err(BetaOutputError::Stopped {
                reason: BetaStopReason::MaxTokens,
                ..
            }) => {
                return Err(Trouble::Image(NoAnswer::Garbled));
            }
            Err(_) if last => return Err(Trouble::Image(NoAnswer::Garbled)),
            Err(_) => {}
        }
    }
    unreachable!("the second round returns")
}

/// The SDK has retried by now, so what is left is for the user or for later.
fn trouble(e: &CallError) -> Trouble {
    use ClaudeProblem::*;
    let problem = match e {
        CallError::Api(e) => match e.kind() {
            ApiErrorKind::Authentication => Key,
            ApiErrorKind::PermissionDenied | ApiErrorKind::NotFound => Access,
            ApiErrorKind::PaymentRequired => Credit,
            ApiErrorKind::RateLimit
                if e.error_code()
                    == Some(&anthropic::error::ErrorCode::EnforcedSpendLimitReached) =>
            {
                Credit
            }
            // An empty balance comes as a plain 400 on older accounts, told apart by its text.
            ApiErrorKind::BadRequest if e.to_string().contains("credit balance") => Credit,
            ApiErrorKind::BadRequest
            | ApiErrorKind::ContentTooLarge
            | ApiErrorKind::UnprocessableEntity => return Trouble::Image(NoAnswer::Rejected),
            _ => Busy,
        },
        CallError::Connection(_) => Offline,
        CallError::Timeout(_) => Busy,
        CallError::Decode(_) => return Trouble::Image(NoAnswer::Garbled),
        _ => return Trouble::Image(NoAnswer::Rejected),
    };
    tracing::warn!(?problem, "Claude could not be asked");
    Trouble::Claude(problem)
}

#[cfg(test)]
mod tests {
    use anthropic::transport::mock::MockHttpClient;
    use serde_json::json;

    use super::*;

    fn question() -> Question {
        Question {
            photo: vec![1, 2, 3],
            mime: "image/jpeg",
            facts: "The photo is 10 x 10 pixels.".into(),
            tags: "Art: Oil".into(),
        }
    }

    fn reply(text: &str, stop: &str) -> serde_json::Value {
        json!({
            "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-6",
            "content": [{ "type": "text", "text": text }], "stop_reason": stop,
            "stop_sequence": null, "usage": { "input_tokens": 1, "output_tokens": 1 }
        })
    }

    fn good() -> String {
        json!({
            "what": "art", "title": "Bird in Space", "creators": [], "kind": "sculpture",
            "year_start": 0, "year_end": 1928, "medium": "Bronze", "dimensions": "", "held_at": "",
            "city": "", "region": "", "country": "", "tags": [], "confidence": "likely",
            "piece": { "left": 0, "top": 0, "right": 0, "bottom": 0 }, "reason": "Its form."
        })
        .to_string()
    }

    fn error(kind: &str, message: &str) -> String {
        json!({ "type": "error", "error": { "type": kind, "message": message } }).to_string()
    }

    #[tokio::test]
    async fn asks_with_the_photo_first_and_reads_the_answer() {
        let api = MockHttpClient::new();
        api.push_json(200, reply(&good(), "end_turn").to_string());
        let (answer, model) = identify(&api.client(), MODELS[0], &question())
            .await
            .unwrap();
        assert_eq!(
            (answer.title.as_str(), model.as_str()),
            ("Bird in Space", MODELS[0])
        );

        let sent = api.last_request();
        let body: serde_json::Value = serde_json::from_slice(&sent.body).unwrap();
        assert_eq!(sent.header("anthropic-beta"), Some(FALLBACK_BETA));
        assert_eq!(body["messages"][0]["content"][0]["type"], "image");
        assert_eq!(body["output_config"]["effort"], "medium");
        assert_eq!(body["output_config"]["format"]["type"], "json_schema");
        assert_eq!(body["fallbacks"], "default");
        assert_eq!(body["system"][1]["cache_control"]["type"], "ephemeral");
        assert!(body.get("thinking").is_none() && body.get("temperature").is_none());
    }

    #[tokio::test]
    async fn an_answer_that_does_not_fit_is_asked_for_once_more() {
        let api = MockHttpClient::new();
        api.push_json(
            200,
            reply("{\"what\":", "schema_enforcement_failed").to_string(),
        );
        api.push_json(200, reply(&good(), "end_turn").to_string());
        assert!(
            identify(&api.client(), MODELS[2], &question())
                .await
                .is_ok()
        );
        assert_eq!(api.requests().len(), 2);

        let api = MockHttpClient::new();
        for _ in 0..2 {
            api.push_json(200, reply("no", "end_turn").to_string());
        }
        let r = identify(&api.client(), MODELS[2], &question()).await;
        assert_eq!(r.unwrap_err(), Trouble::Image(NoAnswer::Garbled));
    }

    #[tokio::test]
    async fn tells_the_account_from_the_image() {
        for (status, kind, message, expected) in [
            (
                401,
                "authentication_error",
                "invalid x-api-key",
                Trouble::Claude(ClaudeProblem::Key),
            ),
            (
                403,
                "permission_error",
                "no",
                Trouble::Claude(ClaudeProblem::Access),
            ),
            (
                402,
                "billing_error",
                "no",
                Trouble::Claude(ClaudeProblem::Credit),
            ),
            (
                400,
                "invalid_request_error",
                "Your credit balance is too low to access the Anthropic API.",
                Trouble::Claude(ClaudeProblem::Credit),
            ),
            (
                400,
                "invalid_request_error",
                "bad image",
                Trouble::Image(NoAnswer::Rejected),
            ),
        ] {
            let api = MockHttpClient::new();
            api.push_json(status, error(kind, message));
            let r = identify(&api.client(), MODELS[0], &question()).await;
            assert_eq!(r.unwrap_err(), expected, "{status} {message}");
        }
        let api = MockHttpClient::new();
        api.push_json(200, reply("", "refusal").to_string());
        let r = identify(&api.client(), MODELS[0], &question()).await;
        assert_eq!(r.unwrap_err(), Trouble::Image(NoAnswer::Refused));
    }
}
