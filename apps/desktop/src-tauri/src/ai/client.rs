//! Minimal client for OpenAI-compatible chat servers.
use super::AiError;
use reqwest::{Response, StatusCode, Url};
use serde_json::{json, Value};
use std::time::Duration;

const MODELS_BYTES: usize = 8 * 1024 * 1024;
const REPLY_BYTES: usize = 1024 * 1024;
// Every streamed token arrives in its own JSON envelope of a few hundred bytes.
const STREAM_BYTES: usize = 32 * 1024 * 1024;
const ERROR_BYTES: usize = 64 * 1024;
const MAX_MODELS: usize = 5000;

pub fn is_local(url: &Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
}

/// Accepts https anywhere and http only for this computer.
pub fn parse_base_url(text: &str) -> Result<Url, AiError> {
    if text.len() > 2048 { return Err(AiError::InvalidUrl); }
    let url = Url::parse(text.trim()).map_err(|_| AiError::InvalidUrl)?;
    let allowed = url.scheme() == "https" || (url.scheme() == "http" && is_local(&url));
    if !allowed || url.host_str().is_none_or(str::is_empty) || !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some() {
        return Err(AiError::InvalidUrl);
    }
    Ok(url)
}

pub fn valid_model(model: &str) -> bool {
    !model.trim().is_empty() && model.len() <= 256 && !model.chars().any(char::is_control)
}

#[derive(Debug, Default, PartialEq)]
pub struct Reply {
    pub text: String,
    /// The model hit its length limit, so the text may be incomplete.
    pub truncated: bool,
}

// No Debug: the key must never reach a log.
pub struct Client { http: reqwest::Client, base_url: Url, api_key: Option<String>, model: String }

impl Client {
    pub fn new(base_url: Url, api_key: Option<String>, model: String, timeout: Duration) -> Result<Self, AiError> {
        // Fails harmlessly when a provider is already installed, for example by the updater.
        // Deprecated only for lacking post-quantum key exchange; the alternative, aws-lc, adds OpenSSL-licensed code.
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
        let local = is_local(&base_url);
        // Redirects stay off so text and key only ever reach the confirmed host.
        let mut http = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none())
            .https_only(base_url.scheme() == "https")
            .connect_timeout(Duration::from_secs(10)).timeout(timeout)
            .user_agent(concat!("Bayan/", env!("CARGO_PKG_VERSION")));
        if local { http = http.no_proxy(); }
        Ok(Self { http: http.build().map_err(|_| AiError::RequestFailed)?, base_url, api_key, model })
    }

    pub fn is_local(&self) -> bool { is_local(&self.base_url) }

    fn endpoint(&self, path: &str) -> Url {
        let mut url = self.base_url.clone();
        url.set_path(&format!("{}/{path}", self.base_url.path().trim_end_matches('/')));
        url
    }

    async fn send(&self, request: reqwest::RequestBuilder) -> Result<Response, AiError> {
        let request = match &self.api_key { Some(key) => request.bearer_auth(key), None => request };
        let response = request.send().await.map_err(transport_error)?;
        if response.status() == StatusCode::OK { return Ok(response); }
        let status = response.status().as_u16();
        let body = read_capped(response, ERROR_BYTES).await.unwrap_or_default();
        Err(api_error(status, &String::from_utf8_lossy(&body)))
    }

    pub async fn models(&self) -> Result<Vec<String>, AiError> {
        let response = self.send(self.http.get(self.endpoint("models"))).await?;
        let body: Value = parse(&read_capped(response, MODELS_BYTES).await?)?;
        // Ollama reports an empty library as null.
        let entries = match &body["data"] { Value::Array(entries) => entries.as_slice(), Value::Null if body.get("data").is_some() => &[], _ => return Err(AiError::RequestFailed) };
        let mut models: Vec<String> = entries.iter().filter_map(|m| m["id"].as_str()).filter(|m| valid_model(m)).map(str::to_owned).collect();
        models.sort();
        models.dedup();
        models.truncate(MAX_MODELS);
        Ok(models)
    }

    fn chat_body(&self, system: &str, user: &str, stream: bool, caption: bool) -> Value {
        let mut body = json!({
            "model": self.model, "stream": stream,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        });
        // Some hosted reasoning models reject both options, so only local servers get them.
        if caption && self.is_local() {
            body["temperature"] = json!(0);
            body["max_tokens"] = json!(1024);
        }
        body
    }

    /// One complete reply. `caption` asks for a short, deterministic answer.
    pub async fn chat(&self, system: &str, user: &str, caption: bool) -> Result<Reply, AiError> {
        let response = self.send(self.http.post(self.endpoint("chat/completions")).json(&self.chat_body(system, user, false, caption))).await?;
        whole_reply(&read_capped(response, REPLY_BYTES).await?)
    }

    /// Like `chat`, calling `on_delta` with each piece when the server streams.
    pub async fn chat_stream(&self, system: &str, user: &str, on_delta: &mut (dyn FnMut(&str) + Send)) -> Result<Reply, AiError> {
        let mut response = self.send(self.http.post(self.endpoint("chat/completions")).json(&self.chat_body(system, user, true, false))).await?;
        let streams = response.headers().get("content-type").and_then(|v| v.to_str().ok()).is_some_and(|v| v.starts_with("text/event-stream"));
        if !streams { return whole_reply(&read_capped(response, REPLY_BYTES).await?); }
        let mut stream = EventStream::default();
        let mut received = 0;
        while let Some(chunk) = response.chunk().await.map_err(transport_error)? {
            received += chunk.len();
            if received > STREAM_BYTES { return Err(AiError::ResponseTooLarge); }
            stream.feed(&chunk, on_delta)?;
            if stream.done { break; }
        }
        // A dropped connection must not pass for a finished summary.
        if !stream.finished { return Err(AiError::RequestFailed); }
        cleaned(stream.reply)
    }
}

fn parse(bytes: &[u8]) -> Result<Value, AiError> { serde_json::from_slice(bytes).map_err(|_| AiError::RequestFailed) }

async fn read_capped(mut response: Response, limit: usize) -> Result<Vec<u8>, AiError> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(transport_error)? {
        if body.len() + chunk.len() > limit { return Err(AiError::ResponseTooLarge); }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn whole_reply(bytes: &[u8]) -> Result<Reply, AiError> {
    let body = parse(bytes)?;
    if let Some(error) = embedded_error(&body) { return Err(error); }
    let choice = &body["choices"][0];
    let text = choice["message"]["content"].as_str().unwrap_or_default().to_owned();
    cleaned(Reply { text, truncated: choice["finish_reason"] == "length" })
}

/// Local reasoning models may put their thoughts in front of the answer.
fn cleaned(reply: Reply) -> Result<Reply, AiError> {
    let text = reply.text.trim();
    let text = match text.strip_prefix("<think>") {
        Some(rest) => rest.split_once("</think>").map_or("", |(_, answer)| answer.trim()),
        None => text,
    };
    if text.is_empty() { return Err(AiError::EmptyReply); }
    Ok(Reply { text: text.to_owned(), truncated: reply.truncated })
}

#[derive(Default)]
struct EventStream { pending: Vec<u8>, reply: Reply, finished: bool, done: bool }

impl EventStream {
    fn feed(&mut self, bytes: &[u8], on_delta: &mut (dyn FnMut(&str) + Send)) -> Result<(), AiError> {
        self.pending.extend_from_slice(bytes);
        while let Some(end) = self.pending.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = self.pending.drain(..=end).collect();
            let Some(data) = line.strip_prefix(b"data:").map(<[u8]>::trim_ascii) else { continue };
            if data == b"[DONE]" { self.finished = true; self.done = true; return Ok(()); }
            let event = parse(data)?;
            if let Some(error) = embedded_error(&event) { return Err(error); }
            let choice = &event["choices"][0];
            if let Some(text) = choice["delta"]["content"].as_str().filter(|t| !t.is_empty()) {
                if self.reply.text.len() + text.len() > REPLY_BYTES { return Err(AiError::ResponseTooLarge); }
                self.reply.text.push_str(text);
                on_delta(text);
            }
            if let Some(reason) = choice["finish_reason"].as_str() {
                self.finished = true;
                self.reply.truncated = reason == "length";
            }
        }
        if self.pending.len() > REPLY_BYTES { return Err(AiError::ResponseTooLarge); }
        Ok(())
    }
}

fn transport_error(error: reqwest::Error) -> AiError {
    if error.is_connect() { AiError::Offline }
    else if error.is_timeout() { AiError::TimedOut }
    else if error.is_request() { AiError::Offline }
    else { AiError::RequestFailed }
}

/// Some servers answer 200 and report the failure in the body or in the middle of a stream.
fn embedded_error(body: &Value) -> Option<AiError> {
    let error = body.get("error").filter(|e| !e.is_null())?;
    let status = error["code"].as_u64().and_then(|c| u16::try_from(c).ok()).unwrap_or(400);
    Some(api_error(status, &error.to_string()))
}

fn api_error(status: u16, body: &str) -> AiError {
    let body = body.to_ascii_lowercase();
    let mentions = |needles: &[&str]| needles.iter().any(|n| body.contains(n));
    match status {
        401 | 403 => AiError::BadKey,
        402 => AiError::NoCredit,
        429 if mentions(&["insufficient_quota"]) => AiError::NoCredit,
        429 => AiError::RateLimited,
        408 | 504 => AiError::TimedOut,
        413 => AiError::TextTooLong,
        400 | 404 | 422 if mentions(&["context_length", "context length", "maximum context", "context size"]) => AiError::TextTooLong,
        400 | 404 | 422 if mentions(&["model"]) && mentions(&["not found", "not_found", "not exist", "not a valid", "invalid model", "no models loaded"]) => AiError::ModelMissing,
        _ => AiError::RequestFailed,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::{io::{Read, Write}, net::TcpListener, sync::mpsc, thread};

    /// Serves the given raw responses, one per connection, and reports each request it read.
    pub fn serve(responses: Vec<String>) -> (Url, mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = Url::parse(&format!("http://{}/v1/", listener.local_addr().unwrap())).unwrap();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || for response in responses {
            let (mut socket, _) = listener.accept().unwrap();
            let (mut request, mut buffer) = (Vec::new(), [0; 4096]);
            loop {
                let n = socket.read(&mut buffer).unwrap();
                request.extend_from_slice(&buffer[..n]);
                let text = String::from_utf8_lossy(&request);
                let Some((head, _)) = text.split_once("\r\n\r\n") else { if n == 0 { break } else { continue } };
                let length = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap())).unwrap_or(0);
                if n == 0 || request.len() >= head.len() + 4 + length { break; }
            }
            let _ = tx.send(String::from_utf8(request).unwrap());
            let _ = socket.write_all(response.as_bytes());
        });
        (url, rx)
    }
    pub fn http(status: &str, kind: &str, body: &str) -> String {
        format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
    }
    pub fn answer(text: &str) -> String {
        http("200 OK", "application/json", &json!({"choices":[{"message":{"content":text},"finish_reason":"stop"}]}).to_string())
    }
    pub fn streamed(parts: &[&str]) -> String {
        let events: String = parts.iter().map(|p| format!("data: {}\n\n", json!({"choices":[{"delta":{"content":p}}]}))).collect();
        http("200 OK", "text/event-stream", &format!(": ping\n\n{events}data: {}\n\ndata: [DONE]\n\n", json!({"choices":[{"delta":{},"finish_reason":"stop"}]})))
    }
    pub fn client(url: Url, key: Option<&str>) -> Client {
        Client::new(url, key.map(str::to_owned), "test-model".into(), Duration::from_secs(10)).unwrap()
    }

    #[test]
    fn url_rules() {
        for good in ["http://127.0.0.1:11434/v1", "http://localhost:1234/v1", "HTTP://LOCALHOST/v1", "https://openrouter.ai/api/v1", " https://10.0.0.5:8443/v1/ "] {
            assert!(parse_base_url(good).is_ok(), "{good}");
        }
        for bad in ["", "127.0.0.1:11434", "http://example.com/v1", "http://192.168.1.5:11434/v1", "http://localhost.evil.com/v1", "http://127.0.0.1.evil.com", "http://127.0.0.1@evil.com/v1",
            "https://user:pass@example.com/v1", "https://example.com/v1?key=1", "https://example.com/v1#x", "ftp://localhost/", "file:///etc/passwd", "https://"] {
            assert_eq!(parse_base_url(bad), Err(AiError::InvalidUrl), "{bad}");
        }
        assert!(parse_base_url(&format!("https://example.com/{}", "a".repeat(2048))).is_err());
    }

    #[test]
    fn maps_errors_to_codes() {
        for (status, body, expected) in [
            (401, "", AiError::BadKey), (403, "", AiError::BadKey), (402, "", AiError::NoCredit),
            (429, "", AiError::RateLimited), (429, r#"{"error":{"code":"insufficient_quota"}}"#, AiError::NoCredit),
            (404, r#"{"error":{"message":"model \"x\" not found, try pulling it first"}}"#, AiError::ModelMissing),
            (404, r#"{"error":{"code":"model_not_found"}}"#, AiError::ModelMissing),
            (400, r#"{"error":{"message":"x is not a valid model ID","code":400}}"#, AiError::ModelMissing),
            (400, r#"{"error":{"code":"context_length_exceeded"}}"#, AiError::TextTooLong),
            (404, "page not found", AiError::RequestFailed), (500, "model not found", AiError::RequestFailed),
            (408, "", AiError::TimedOut), (504, "", AiError::TimedOut), (302, "", AiError::RequestFailed),
        ] { assert_eq!(api_error(status, body), expected, "{status} {body}"); }
        assert_eq!(embedded_error(&json!({"error":{"code":429,"message":"slow down"}})), Some(AiError::RateLimited));
        assert_eq!(embedded_error(&json!({"error":null})), None);
    }

    #[test]
    fn cleans_replies_and_rejects_empty_ones() {
        let clean = |text: &str| cleaned(Reply { text: text.into(), truncated: false }).map(|r| r.text);
        assert_eq!(clean("<think>hm</think>\n سلام "), Ok("سلام".into()));
        assert_eq!(clean("a <think> b"), Ok("a <think> b".into()));
        for empty in ["", " \n", "<think>never closed"] { assert_eq!(clean(empty), Err(AiError::EmptyReply)); }
        for body in ["", "[]", "{", r#"{"choices":[{"message":{"content":42}}]}"#] { assert!(whole_reply(body.as_bytes()).is_err()); }
    }

    #[test]
    fn stream_survives_any_packet_split() {
        let raw = format!("event: x\r\ndata:{}\r\n\r\ndata: {}\n\ndata: [DONE]\n", json!({"choices":[{"delta":{"content":"سلام "}}]}), json!({"choices":[{"delta":{"content":"دنیا"},"finish_reason":"length"}]}));
        for size in 1..raw.len() {
            let (mut stream, mut seen) = (EventStream::default(), String::new());
            for piece in raw.as_bytes().chunks(size) { stream.feed(piece, &mut |t| seen.push_str(t)).unwrap(); }
            assert_eq!(seen, "سلام دنیا");
            assert!(stream.done && stream.reply.truncated);
        }
        let mut stream = EventStream::default();
        assert_eq!(stream.feed(b"data: {\"error\":{\"code\":401}}\n", &mut |_| ()), Err(AiError::BadKey));
        assert_eq!(EventStream::default().feed(&vec![b'a'; REPLY_BYTES + 1], &mut |_| ()), Err(AiError::ResponseTooLarge));
    }

    #[tokio::test]
    async fn sends_expected_requests() {
        let (url, requests) = serve(vec![http("200 OK", "application/json", r#"{"data":[{"id":"b"},{"id":"a"},{"id":"a"},{"id":""},{"x":1}]}"#), answer("Hi"), answer("Hi")]);
        assert_eq!(client(url.clone(), Some("test-key")).models().await.unwrap(), ["a", "b"]);
        let request = requests.recv().unwrap();
        assert!(request.starts_with("GET /v1/models HTTP/1.1\r\n"));
        assert!(request.contains("authorization: Bearer test-key\r\n"));

        assert_eq!(client(url.clone(), None).chat("sys", "متن", true).await.unwrap().text, "Hi");
        let request = requests.recv().unwrap();
        assert!(request.starts_with("POST /v1/chat/completions HTTP/1.1\r\n"));
        assert!(!request.to_ascii_lowercase().contains("authorization"));
        let body: Value = serde_json::from_str(request.split_once("\r\n\r\n").unwrap().1).unwrap();
        assert_eq!(body, json!({"model":"test-model","stream":false,"temperature":0,"max_tokens":1024,
            "messages":[{"role":"system","content":"sys"},{"role":"user","content":"متن"}]}));
        let remote = client(Url::parse("https://example.com/v1").unwrap(), None).chat_body("s", "u", true, true);
        assert!(remote.get("temperature").is_none() && remote.get("max_tokens").is_none());
    }

    #[tokio::test]
    async fn streams_and_falls_back_to_whole_replies() {
        let cut = http("200 OK", "text/event-stream", &format!("data: {}\n\n", json!({"choices":[{"delta":{"content":"half"}}]})));
        let (url, _requests) = serve(vec![streamed(&["a", "b"]), answer("whole"), cut]);
        let client = client(url, None);
        let mut seen = Vec::new();
        assert_eq!(client.chat_stream("s", "u", &mut |t| seen.push(t.to_owned())).await.unwrap().text, "ab");
        assert_eq!(seen, ["a", "b"]);
        assert_eq!(client.chat_stream("s", "u", &mut |_| ()).await.unwrap().text, "whole");
        assert_eq!(client.chat_stream("s", "u", &mut |_| ()).await, Err(AiError::RequestFailed));
    }

    #[tokio::test]
    async fn refuses_redirects_oversized_replies_and_dead_servers() {
        let huge = format!("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{}", "a".repeat(REPLY_BYTES + 1));
        let (url, requests) = serve(vec!["HTTP/1.1 307 Temporary Redirect\r\nLocation: /v1/elsewhere\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(), huge]);
        let reachable = client(url, None);
        assert_eq!(reachable.chat("s", "u", false).await, Err(AiError::RequestFailed));
        assert_eq!(reachable.chat("s", "u", false).await, Err(AiError::ResponseTooLarge));
        assert_eq!(requests.try_iter().count(), 2);

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = Url::parse(&format!("http://{}/v1", listener.local_addr().unwrap())).unwrap();
        // The socket accepts but never answers.
        let silent = Client::new(url.clone(), None, "m".into(), Duration::from_millis(200)).unwrap();
        assert_eq!(silent.models().await, Err(AiError::TimedOut));
        drop(listener);
        assert_eq!(client(url, None).models().await, Err(AiError::Offline));
    }
}
