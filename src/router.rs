//! Opt-in, session-only OpenRouter access. No API key enters Run or the ledger.
use crate::providers::Reply;
use anyhow::{Result, anyhow, bail, ensure};
use serde_json::{Value, json};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use zeroize::Zeroizing;

const KEY: &str = "https://openrouter.ai/api/v1/key";
const CATALOG: &str = "https://openrouter.ai/api/v1/models";
const CHAT: &str = "https://openrouter.ai/api/v1/chat/completions";

fn client(seconds: u64) -> ureq::Agent {
    ureq::Agent::config_builder()
        .https_only(true)
        .max_redirects(0)
        .proxy(None)
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .timeout_connect(Some(Duration::from_secs(6)))
        .timeout_global(Some(Duration::from_secs(seconds)))
        .http_status_as_error(false)
        .build()
        .into()
}
fn parse(
    response: Result<ureq::http::Response<ureq::Body>, ureq::Error>,
    max: u64,
) -> Result<Value> {
    let mut response = response.map_err(|_| {
        anyhow!("OpenRouter connection failed. Check connectivity and activity before retrying.")
    })?;
    match response.status().as_u16() {
        200 => {}
        401 | 403 => {
            bail!("OpenRouter denied access. Check the standard API key and account permissions.")
        }
        402 => bail!("OpenRouter declined the request. Check credits and the key limit."),
        429 => bail!("OpenRouter rate limit reached. No automatic retry."),
        code => bail!("OpenRouter returned HTTP {code}. Check activity before retrying."),
    }
    response
        .body_mut()
        .with_config()
        .limit(max)
        .read_json()
        .map_err(|_| anyhow!("OpenRouter returned invalid or oversized JSON."))
}

pub fn valid_model(model: &str) -> bool {
    let Some((vendor, name)) = model.split_once('/') else {
        return false;
    };
    model.len() <= 128
        && !model.contains("..")
        && !matches!(
            vendor.to_ascii_lowercase().as_str(),
            "openrouter" | "preset"
        )
        && [vendor, name].iter().all(|s| {
            s.starts_with(|c: char| c.is_ascii_alphanumeric())
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
}
// Keep the public price snapshot separate from usage accounting. Only the
// returned cost of a completed request is used for the paid ledger.
fn rate(value: &Value) -> Option<f64> {
    let number = value
        .as_f64()
        .or_else(|| value.as_str()?.parse::<f64>().ok())?;
    (number.is_finite() && number >= 0.).then_some(number)
}

fn prices(pricing: &Value, partial: bool) -> Option<Value> {
    let mut result = json!({});
    for (source, key) in [
        ("prompt", "input"),
        ("completion", "output"),
        ("request", "request"),
        ("internal_reasoning", "reasoning"),
        ("input_cache_read", "cacheRead"),
    ] {
        if let Some(v) = pricing.get(source) {
            result[key] = json!(rate(v)?);
        } else if !partial {
            result[key] = match key {
                "input" | "output" => return None,
                "request" => json!(0),
                _ => Value::Null,
            };
        }
    }
    Some(result)
}

fn catalog_model(id: &str, entry: &Value) -> Value {
    let pricing = &entry["pricing"];
    let overrides: Vec<_> = pricing["overrides"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|item| {
            json!({
                "min":item["min_prompt_tokens"],"start":item["utc_start"],
                "end":item["utc_end"],"days":item["utc_days"],
                "rate":prices(item,true)
            })
        })
        .collect();
    let provider = &entry["top_provider"];
    json!({
        "id":id, "rate":prices(pricing,false), "overrides":overrides,
        "context":provider["context_length"].as_u64().or_else(|| entry["context_length"].as_u64()),
        "maxOutput":provider["max_completion_tokens"].as_u64()
    })
}

fn catalog(response: &Value) -> Result<Vec<Value>> {
    // The worker picker uses the newest available member of each featured family.
    let mut models: Vec<_> = response["data"]
        .as_array()
        .ok_or_else(|| anyhow!("Invalid model catalog."))?
        .iter()
        .filter(|entry| {
            ["input_modalities", "output_modalities"].iter().all(|k| {
                entry["architecture"][k]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|m| m == "text"))
            })
        })
        .filter_map(|entry| {
            entry["id"].as_str().filter(|s| valid_model(s)).map(|id| {
                (
                    std::cmp::Reverse(entry["created"].as_u64().unwrap_or(0)),
                    id,
                    entry,
                )
            })
        })
        .collect();
    models.sort_by_key(|&(created, id, _)| (created, id));
    let mut seen = std::collections::HashSet::new();
    let rows: Vec<_> = models
        .into_iter()
        .filter(|(_, id, _)| seen.insert(*id))
        .map(|(_, id, entry)| catalog_model(id, entry))
        .collect();
    ensure!(!rows.is_empty(), "No compatible text models found.");
    Ok(rows)
}
pub fn models() -> Result<Vec<Value>> {
    catalog(&parse(client(20).get(CATALOG).call(), 8 * 1024 * 1024)?)
}
#[derive(Clone, Copy)]
struct Allowance {
    limit: f64,
    remaining: f64,
}
impl Allowance {
    fn read(data: &Value) -> Result<Self> {
        let d = &data["data"];
        ensure!(
            d["is_management_key"] == false
                && d["is_provisioning_key"] != true
                && d.get("limit_reset") == Some(&Value::Null),
            "Use a standard OpenRouter key with a non-resetting credit limit."
        );
        let limit = d["limit"].as_f64().unwrap_or_default();
        let remaining = d["limit_remaining"].as_f64().unwrap_or(-1.);
        ensure!(
            limit.is_finite() && limit > 0. && (0.0..=limit).contains(&remaining),
            "A finite OpenRouter key limit and remaining allowance are required."
        );
        Ok(Self { limit, remaining })
    }
    fn check(self, cents: u32, spent: f64) -> Result<()> {
        ensure!(
            (1..=100_000).contains(&cents),
            "Set a paid authorization between $0.01 and $1,000."
        );
        let cap = f64::from(cents) / 100.;
        ensure!(
            self.remaining > 0. && spent >= 0. && spent < cap,
            "No authorized credit remains."
        );
        // Refuse a key that could spend beyond the remaining authorization in one call.
        // Tolerance is solely for binary rounding in provider USD totals.
        ensure!(
            self.remaining + spent <= cap + 1e-10,
            "Use a dedicated key with remaining allowance at or below the unspent authorization."
        );
        Ok(())
    }
}
type Secret = Arc<Zeroizing<String>>;
#[derive(Default)]
struct State {
    epoch: u64,
    session: Option<(Secret, Allowance)>,
}

trait Api: Send + Sync {
    fn allowance(&self, key: &str) -> Result<Value>;
    fn chat(&self, key: &str, request: Value) -> Result<Value>;
}
struct Http;
impl Api for Http {
    fn allowance(&self, key: &str) -> Result<Value> {
        parse(
            client(15)
                .get(KEY)
                .header("Authorization", format!("Bearer {key}"))
                .call(),
            128 * 1024,
        )
    }
    fn chat(&self, key: &str, request: Value) -> Result<Value> {
        parse(
            client(180)
                .post(CHAT)
                .header("Authorization", format!("Bearer {key}"))
                .send_json(request),
            4 * 1024 * 1024,
        )
    }
}
pub struct Router {
    state: Mutex<State>,
    api: Box<dyn Api>,
}
impl Default for Router {
    fn default() -> Self {
        Self {
            state: Mutex::default(),
            api: Box::new(Http),
        }
    }
}

pub struct Ticket {
    epoch: u64,
    key: Secret,
}
impl Router {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, State>> {
        self.state
            .lock()
            .map_err(|_| anyhow!("Paid session unavailable."))
    }
    pub fn status(&self) -> Result<Value> {
        let state = self.lock()?;
        Ok(match &state.session {
            Some((_, b)) => json!({"connected":true,"limit":b.limit,"remaining":b.remaining}),
            None => json!({"connected":false,"limit":null,"remaining":null}),
        })
    }
    pub fn disconnect(&self) -> Result<()> {
        let mut s = self.lock()?;
        s.epoch += 1;
        s.session = None;
        Ok(())
    }
    pub fn connect(&self, key: String) -> Result<Value> {
        let key = Arc::new(Zeroizing::new(key));
        ensure!(
            key.starts_with("sk-or-v1-")
                && (24..=256).contains(&key.len())
                && key
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c)),
            "Enter a standard OpenRouter API key."
        );
        let epoch = self.lock()?.epoch;
        let allowance = Allowance::read(&self.api.allowance(&key)?)?;
        {
            let mut s = self.lock()?;
            ensure!(epoch == s.epoch, "Session changed. Connect again.");
            s.epoch += 1;
            s.session = Some((key, allowance));
        }
        self.status()
    }
    pub fn authorize(&self, confirmed: bool, cents: u32, spent: f64) -> Result<u64> {
        ensure!(
            confirmed,
            "Explicit paid consent is required for each start, update or resume."
        );
        let s = self.lock()?;
        let (_, a) = s
            .session
            .as_ref()
            .ok_or_else(|| anyhow!("Connect a capped key in Providers first."))?;
        a.check(cents, spent)?;
        Ok(s.epoch)
    }
    fn refresh_for(&self, epoch: u64) -> Result<(Ticket, Allowance)> {
        let key = {
            let s = self.lock()?;
            ensure!(
                s.epoch == epoch,
                "Paid session changed. Review settings before resuming."
            );
            s.session
                .as_ref()
                .ok_or_else(|| anyhow!("Connect a key first."))?
                .0
                .clone()
        };
        let allowance = Allowance::read(&self.api.allowance(&key)?)?;
        let mut s = self.lock()?;
        ensure!(
            s.epoch == epoch,
            "Paid session changed during the allowance check."
        );
        s.session = Some((key.clone(), allowance));
        Ok((Ticket { epoch, key }, allowance))
    }
    pub fn refresh(&self) -> Result<Value> {
        let epoch = self.lock()?.epoch;
        self.refresh_for(epoch)?;
        self.status()
    }
    pub fn prepare(&self, epoch: u64, cents: u32, spent: f64) -> Result<Ticket> {
        let (ticket, a) = self.refresh_for(epoch)?;
        a.check(cents, spent)?;
        Ok(ticket)
    }
    pub fn send(&self, ticket: Ticket, model: &str, prompt: &str) -> Result<Value> {
        ensure!(
            valid_model(model) && !prompt.trim().is_empty() && prompt.len() <= 512 * 1024,
            "Invalid OpenRouter model or prompt."
        );
        ensure!(
            self.lock()?.epoch == ticket.epoch,
            "Paid session changed before dispatch."
        );
        let request = json!({"model":model,"messages":[{"role":"user","content":prompt}],
 "max_tokens":8192,"stream":false,"provider":{"allow_fallbacks":false,"data_collection":"deny"}});
        let reply = self.api.chat(&ticket.key, request)?;
        if let Some(cost) = cost(&reply) {
            let mut s = self.lock()?;
            if s.epoch == ticket.epoch
                && let Some((_, a)) = s.session.as_mut()
            {
                a.remaining = (a.remaining - cost).max(0.);
            }
        }
        Ok(reply)
    }
}
pub fn cost(reply: &Value) -> Option<f64> {
    if reply["usage"]["is_byok"] != false {
        return None;
    }
    reply["usage"]["cost"]
        .as_f64()
        .filter(|v| v.is_finite() && *v >= 0.)
}
pub fn response(v: &Value) -> Result<Reply> {
    ensure!(
        cost(v).is_some(),
        "OpenRouter cost or billing source could not be verified. Check account activity."
    );
    ensure!(
        v["error"].is_null() && v["choices"][0]["finish_reason"] == "stop",
        "OpenRouter response incomplete. Check the Usage tab before retrying."
    );
    let text = v["choices"][0]["message"]["content"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| anyhow!("OpenRouter did not return text."))?;
    let tokens = |k: &str| {
        v["usage"][k]
            .as_u64()
            .filter(|n| *n < 100_000_000)
            .ok_or_else(|| anyhow!("Missing token usage."))
    };
    Ok(Reply {
        activity: vec![],
        text: text.to_owned(),
        input: tokens("prompt_tokens")?,
        cached: None,
        output: tokens("completion_tokens")?,
    })
}

#[cfg(test)]
pub(crate) fn simulated(respond: fn(Value) -> Result<Value>) -> Router {
    struct Fixture(fn(Value) -> Result<Value>);
    impl Api for Fixture {
        fn allowance(&self, _: &str) -> Result<Value> {
            Ok(
                json!({"data":{"limit":1.00,"limit_reset":null,"limit_remaining":0.50,"is_management_key":false}}),
            )
        }
        fn chat(&self, _: &str, request: Value) -> Result<Value> {
            assert_eq!(request["provider"]["allow_fallbacks"], false);
            assert_eq!(request["provider"]["data_collection"], "deny");
            assert!(request.get("tools").is_none());
            (self.0)(request)
        }
    }
    let router = Router {
        state: Mutex::default(),
        api: Box::new(Fixture(respond)),
    };
    router
        .connect(format!("sk-or-v1-{}", "test".repeat(8)))
        .unwrap();
    router
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_missing_unlimited_reset_and_management_keys() {
        let good = json!({"data":{"limit":10.0,"limit_remaining":4.25,"limit_reset":null,"is_management_key":false}});
        for (field, value) in [
            ("limit", Value::Null),
            ("limit_reset", json!("daily")),
            ("is_management_key", json!(true)),
            ("limit_remaining", json!(12.0)),
            ("limit_remaining", json!(-1.0)),
            ("is_provisioning_key", json!(true)),
        ] {
            let mut bad = good.clone();
            bad["data"][field] = value;
            assert!(Allowance::read(&bad).is_err());
        }
        for key in [
            "limit_reset",
            "limit",
            "limit_remaining",
            "is_management_key",
        ] {
            let mut missing = good.clone();
            missing["data"].as_object_mut().unwrap().remove(key);
            assert!(Allowance::read(&missing).is_err());
        }
        let a = Allowance::read(&good).unwrap();
        assert!(a.check(425, 0.).is_ok());
        assert!(a.check(424, 0.).is_err());
        assert!(a.check(450, 0.26).is_err());
        assert!(a.check(450, 0.25).is_ok());
        assert!(a.check(0, 0.).is_err());
        assert!(a.check(100001, 0.).is_err());
    }
    #[test]
    fn session_change_invalidates_prepared_requests_and_never_returns_key() {
        let router = simulated(|_| panic!("Unexpected inference"));
        assert!(!router.status().unwrap().to_string().contains("sk-or"));
        assert!(router.authorize(false, 100, 0.).is_err());
        let epoch = router.authorize(true, 100, 0.).unwrap();
        assert!(router.prepare(epoch, 49, 0.).is_err());
        let t = router.prepare(epoch, 50, 0.).unwrap();
        router.disconnect().unwrap();
        assert!(router.send(t, "test/direct", "data").is_err());
        assert!(router.prepare(epoch, 100, 0.).is_err());
        assert!(router.authorize(true, 100, 0.).is_err());
    }
    #[test]
    fn filter_catalog_and_block_routing_aliases() {
        for id in [
            "auto",
            "foo/bar:online",
            "OpenRouter/auto",
            "foo/a/b",
            "preset/mine",
            "bad/../escape",
            "key/unsafe?",
        ] {
            assert!(!valid_model(id));
        }
        let rows=catalog(&json!({"data":[
        {"id":"test/text-v1.2","architecture":{"input_modalities":["text"],"output_modalities":["text"]}},
        {"id":"vendor/image","architecture":{"input_modalities":["text"],"output_modalities":["image"]}}
    ]})).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["id"], "test/text-v1.2");
        assert!(rows[0]["rate"].is_null());
    }
    #[test]
    fn catalog_keeps_newest_direct_text_models_first() {
        let item = |id: &str, created: u64| {
            json!({"id":id,"created":created,
            "architecture":{"input_modalities":["text"],"output_modalities":["text"]}})
        };
        let rows = catalog(&json!({"data":[
            item("test/old",1),item("test/latest",2),item("test/latest",9),
            item("test/newer:batch",12),item("test/middle",4)
        ]}))
        .unwrap();
        let ids: Vec<_> = rows.iter().map(|row| row["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["test/latest", "test/middle", "test/old"]);
    }
    #[test]
    fn public_catalog_rates_and_overrides_are_per_token() {
        let item = catalog_model(
            "openai/gpt-6.3-astra",
            &json!({
                "pricing":{"prompt":"0.000008","completion":"0.00004","input_cache_read":"0.0000004",
                    "overrides":[{"min_prompt_tokens":272000,"prompt":"0.000016","completion":"0.00006"}]},
                "context_length":1050000,"top_provider":{"max_completion_tokens":128000}
            }),
        );
        assert_eq!(
            item["rate"],
            json!({"input":8e-6,"output":4e-5,"cacheRead":4e-7,"reasoning":null,"request":0})
        );
        assert_eq!(item["overrides"][0]["min"], 272000);
        assert_eq!(
            item["overrides"][0]["rate"],
            json!({"input":16e-6,"output":6e-5})
        );
        assert_eq!(item["context"], 1050000);
        assert_eq!(item["maxOutput"], 128000);
        for invalid in [
            json!("-1"),
            json!("NaN"),
            json!(""),
            json!("infinity"),
            Value::Null,
        ] {
            assert!(prices(&json!({"prompt":invalid,"completion":0}), false).is_none());
        }
        let fixed = prices(
            &json!({"prompt":0,"completion":"0","request":"0.01","internal_reasoning":1e-6}),
            false,
        )
        .unwrap();
        assert_eq!(fixed["request"], 0.01);
        assert_eq!(fixed["reasoning"], 1e-6);
    }
    #[test]
    fn missing_cost_byok_or_truncation_prevents_further_work() {
        let mut v = json!({"choices":[{"finish_reason":"stop","message":{"content":"ok"}}],"usage":{"prompt_tokens":5,"completion_tokens":4,"is_byok":false}});
        assert!(response(&v).is_err());
        v["usage"]["cost"] = json!(0.0032);
        assert_eq!(response(&v).unwrap().output, 4);
        v["usage"]["is_byok"] = json!(true);
        assert!(response(&v).is_err());
        v["usage"]["is_byok"] = json!(false);
        v["choices"][0]["finish_reason"] = json!("length");
        assert!(response(&v).is_err());
        assert_eq!(cost(&v), Some(0.0032));
    }
}
