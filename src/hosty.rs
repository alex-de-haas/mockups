use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, OriginalUri, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use reqwest::{Client, Url, redirect};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{env, time::Duration};

const APP_ID: &str = "haas.mockups";
const COOKIE: &str = "mockups_hosty_identity";

#[derive(Clone)]
pub struct Core {
    client: Client,
    origin: String,
    public_origin: String,
    service_token: String,
}

#[derive(Debug)]
pub enum Failure {
    Absent,
    Expired,
    Forbidden,
    Unavailable,
    Invalid,
}

impl Failure {
    fn status(&self) -> (&'static str, StatusCode) {
        match self {
            Self::Absent => ("not-present", StatusCode::UNAUTHORIZED),
            Self::Expired => ("expired", StatusCode::UNAUTHORIZED),
            Self::Forbidden => ("forbidden", StatusCode::FORBIDDEN),
            Self::Unavailable => ("unavailable", StatusCode::SERVICE_UNAVAILABLE),
            Self::Invalid => ("invalid", StatusCode::BAD_REQUEST),
        }
    }

    fn from_status(code: StatusCode) -> Self {
        match code {
            StatusCode::UNAUTHORIZED => Self::Expired,
            StatusCode::FORBIDDEN => Self::Forbidden,
            StatusCode::BAD_REQUEST => Self::Invalid,
            _ => Self::Unavailable,
        }
    }

    fn body(&self) -> Value {
        let mut result = json!({"status": self.status().0});
        if matches!(self, Self::Expired) {
            result["code"] = json!("token_invalid");
            result["error"] = json!({"code":"token_invalid"});
        }
        result
    }

    fn respond(&self, status: StatusCode, body: Value) -> Response {
        let mut response = (status, Json(body)).into_response();
        if matches!(self, Self::Expired) {
            response.headers_mut().insert(
                header::SET_COOKIE,
                format!("{COOKIE}=; HttpOnly; Path=/; Max-Age=0")
                    .parse()
                    .unwrap(),
            );
        }
        response
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        self.respond(self.status().1, self.body())
    }
}

type Result<T> = std::result::Result<T, Failure>;

impl Core {
    pub fn from_env() -> Self {
        assert_eq!(env::var("HOSTY_APP_ID").as_deref(), Ok(APP_ID));
        let origin = |name| {
            let url = Url::parse(&env::var(name).expect(name)).expect("Invalid Hosty origin");
            assert!(
                matches!(url.scheme(), "http" | "https")
                    && url.path() == "/"
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.query().is_none()
                    && url.fragment().is_none()
            );
            url.origin().ascii_serialization()
        };
        let service_token =
            env::var("HOSTY_APP_SERVICE_TOKEN").expect("Missing Hosty service token");
        assert!(!service_token.trim().is_empty());
        Self {
            client: Client::builder()
                .redirect(redirect::Policy::none())
                .timeout(Duration::from_secs(3))
                .build()
                .unwrap(),
            origin: origin("HOSTY_CORE_ORIGIN"),
            public_origin: origin("HOSTY_CORE_PUBLIC_ORIGIN"),
            service_token,
        }
    }

    async fn request(&self, path: &str, body: Option<&Value>, user: Option<&str>) -> Result<Value> {
        let url = format!("{}{path}", self.origin);
        let mut request = match body {
            Some(data) => self.client.post(url).json(data),
            None => self.client.get(url),
        };
        if path != "/api/auth/apps/protocol" {
            request = request.bearer_auth(&self.service_token);
        }
        if let Some(token) = user {
            request = request.header("X-Hosty-User-Token", token);
        }
        let response = request.send().await.map_err(|_| Failure::Unavailable)?;
        if !response.status().is_success() {
            return Err(Failure::from_status(response.status()));
        }
        response.json().await.map_err(|_| Failure::Unavailable)
    }

    async fn protocol(&self) -> Result<()> {
        match self.request("/api/auth/apps/protocol", None, None).await {
            Ok(data) if data["version"] == 2 => Ok(()),
            _ => Err(Failure::Unavailable),
        }
    }

    async fn validate(&self, token: &str) -> Result<Value> {
        let data = self
            .request(
                "/api/auth/apps/revalidate",
                Some(&json!({"accessToken":token})),
                None,
            )
            .await?;
        identity(&data)
    }

    async fn session(&self, headers: &HeaderMap) -> Result<Session> {
        let token = credential(headers).ok_or(Failure::Absent)?;
        let identity = self.validate(token).await?;
        Ok(Session {
            identity,
            token: token.to_owned(),
        })
    }
}

fn identity(data: &Value) -> Result<Value> {
    if data["active"] != true
        || data["appId"] != APP_ID
        || !data["userId"]
            .as_str()
            .is_some_and(|id| !id.trim().is_empty())
    {
        return Err(Failure::Unavailable);
    }
    Ok(json!({
        "userId":data["userId"], "hostRole":data["hostRole"],
        "activeUntil":data["activeUntil"], "activityRequired":data["activityRequired"] == true,
        "continuity":data["continuity"]
    }))
}

fn credential(headers: &HeaderMap) -> Option<&str> {
    if let Some(value) = headers.get(header::AUTHORIZATION) {
        return value
            .to_str()
            .ok()?
            .strip_prefix("Bearer ")
            .filter(|v| !v.is_empty());
    }
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|part| {
            let (key, value) = part.trim().split_once('=')?;
            (key == COOKIE && !value.is_empty()).then_some(value)
        })
}

// Only this extractor can supply a validated identity to protected handlers.
pub struct Session {
    identity: Value,
    token: String,
}

impl FromRequestParts<Core> for Session {
    type Rejection = Failure;
    async fn from_request_parts(parts: &mut Parts, core: &Core) -> Result<Self> {
        core.session(&parts.headers).await
    }
}

fn same_origin(headers: &HeaderMap) -> Result<bool> {
    let read = |key| {
        headers
            .get(key)
            .and_then(|v| v.to_str().ok())
            .ok_or(Failure::Forbidden)
    };
    let origin = read(header::ORIGIN)?;
    let host = read(header::HOST)?;
    if origin == format!("https://{host}") {
        return Ok(true);
    }
    if origin == format!("http://{host}")
        && headers.get("x-forwarded-proto").is_none_or(|v| v == "http")
    {
        return Ok(false);
    }
    Err(Failure::Forbidden)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Proof {
    code: String,
    code_verifier: String,
}

async fn exchange(
    State(core): State<Core>,
    headers: HeaderMap,
    Json(proof): Json<Proof>,
) -> Result<Response> {
    let secure = same_origin(&headers)?;
    let verifier = proof.code_verifier;
    if proof.code.trim().is_empty()
        || !(43..=128).contains(&verifier.len())
        || !verifier
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._~".contains(&c))
    {
        return Err(Failure::Invalid);
    }
    core.protocol().await?;
    let grant = core
        .request(
            "/api/auth/apps/token",
            Some(&json!({"code":proof.code, "codeVerifier":verifier})),
            None,
        )
        .await?;
    let token = grant["accessToken"]
        .as_str()
        .filter(|v| {
            !v.is_empty()
                && v.bytes()
                    .all(|c| c.is_ascii_graphic() && !b"\";,\\".contains(&c))
        })
        .ok_or(Failure::Unavailable)?;
    let age = grant["expiresInSeconds"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or(Failure::Unavailable)?;
    let user = core.validate(token).await?;
    let attributes = if secure { "None; Secure" } else { "Lax" };
    let cookie = HeaderValue::from_str(&format!(
        "{COOKIE}={token}; HttpOnly; Path=/; Max-Age={age}; SameSite={attributes}"
    ))
    .map_err(|_| Failure::Unavailable)?;
    Ok((
        [(header::SET_COOKIE, cookie)],
        Json(json!({
            "accessToken":token, "expiresInSeconds":age, "activeUntil":user["activeUntil"]
        })),
    )
        .into_response())
}

async fn probe(
    State(core): State<Core>,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
) -> Response {
    if core.protocol().await.is_err() {
        return Failure::Unavailable.into_response();
    }
    let recovery =
        json!({"appId":APP_ID,"corePublicOrigin":core.public_origin,"appAuthProtocol":2});
    let session = match core.session(&headers).await {
        Ok(session) => session,
        Err(error) => {
            let mut body = error.body();
            body["recovery"] = recovery;
            return error.respond(StatusCode::OK, body);
        }
    };
    let mut body = session.identity;
    if uri.path() == "/api/hosty/session" {
        body["hosty"] = setup(&core, body["hostRole"] == "host.admin").await;
    } else {
        body["identity"] = body.clone();
    }
    body["status"] = json!("active");
    body["recovery"] = recovery;
    Json(body).into_response()
}

async fn setup(core: &Core, admin: bool) -> Value {
    let mut result = json!({"version":1,"setup":"unavailable"});
    if let Ok(p) = core
        .request(
            &format!("/api/internal/apps/{APP_ID}/permissions"),
            None,
            None,
        )
        .await
    {
        let (Some(required), Some(granted)) = (p["required"].as_array(), p["granted"].as_array())
        else {
            return result;
        };
        result["setup"] = json!(if p["unsupportedRequired"]
            .as_array()
            .is_some_and(|list| !list.is_empty())
        {
            "unsupported"
        } else if required.iter().any(|name| !granted.contains(name)) {
            "missing"
        } else {
            "ready"
        });
        if admin {
            result["notice"] = json!({"hostRole":"host.admin", "appId":APP_ID, "corePublicOrigin":core.public_origin, "permissions":p});
        }
    }
    result
}

// The Hosty UI adapter forwards only the SDK's fixed panel/navigation operations.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UiQuery {
    parent_origin: Option<String>,
}

async fn panels(
    State(core): State<Core>,
    session: Session,
    OriginalUri(uri): OriginalUri,
    Query(query): Query<UiQuery>,
    headers: HeaderMap,
    input: Option<Json<Value>>,
) -> Result<Json<Value>> {
    let name = match uri.path() {
        "/api/hosty/ui/bootstrap" => "bootstrap",
        "/api/hosty/ui/panels" => "panels",
        "/api/hosty/ui/navigation" => "navigation",
        "/api/hosty/ui/navigation/resolve" => "navigation/resolve",
        "/api/hosty/ui/panels/resolve" => "panels/resolve",
        _ => return Err(Failure::Invalid),
    };
    if name.ends_with("/resolve") {
        same_origin(&headers)?;
        if input.is_none() {
            return Err(Failure::Invalid);
        }
    } else if input.is_some() {
        return Err(Failure::Invalid);
    }
    let mut path = format!("/api/internal/apps/{APP_ID}/ui/{name}");
    if let Some(parent) = query.parent_origin {
        if name != "bootstrap" {
            return Err(Failure::Invalid);
        }
        let url = Url::parse_with_params(&core.origin, [("parentOrigin", parent)])
            .map_err(|_| Failure::Invalid)?;
        path.push('?');
        path.push_str(url.query().ok_or(Failure::Invalid)?);
    }
    Ok(Json(
        core.request(&path, input.as_ref().map(|j| &j.0), Some(&session.token))
            .await?,
    ))
}

pub fn routes() -> Router<Core> {
    Router::new()
        .route("/api/auth/app-code", post(exchange))
        .route("/api/auth/identity", get(probe))
        .route("/api/hosty/session", get(probe))
        .route("/api/hosty/ui/bootstrap", get(panels))
        .route("/api/hosty/ui/navigation", get(panels))
        .route("/api/hosty/ui/panels", get(panels))
        .route("/api/hosty/ui/navigation/resolve", post(panels))
        .route("/api/hosty/ui/panels/resolve", post(panels))
        .layer(DefaultBodyLimit::max(16 * 1024))
}

#[cfg(test)]
mod tests;
