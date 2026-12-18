mod bundle;
mod hosty;
mod mcp;
mod store;

use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{env, path::PathBuf};
use store::{Error, Mockup, Result, Store};
use tower_http::{
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeaderLayer,
};

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let status = match self {
            Self::Bad(_) => StatusCode::BAD_REQUEST,
            Self::Gone => StatusCode::GONE,
            Self::Missing => StatusCode::NOT_FOUND,
            Self::Quota { .. } | Self::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::Conflict => StatusCode::CONFLICT,
            _ => StatusCode::SERVICE_UNAVAILABLE,
        };
        (status, Json(json!({"error":self.to_string()}))).into_response()
    }
}

fn describe(item: &Mockup) -> Value {
    let versions: Vec<_> = item
        .versions
        .iter()
        .map(|v| {
            json!({
                "number":v.number,"label":v.label,"meta":v.meta
            })
        })
        .collect();
    json!({"id":item.id,"title":item.title,"revision":item.revision,"project":item.project,"main":item.main,"versions":versions})
}

fn card(item: &Mockup) -> Option<Value> {
    let version = match item.main {
        Some(number) => item.versions.iter().find(|v| v.number == number)?,
        None => item.versions.last()?,
    };
    let screens: Vec<_> = item
        .versions
        .iter()
        .flat_map(|v| v.meta.screens.iter().map(|screen| &screen.title))
        .collect();
    Some(json!({
        "id": item.id, "title": item.title, "project": item.project, "screens": screens,
        "cover": version.meta.cover.is_some(), "number": version.number,
        "variants": item.variants().len(), "small": version.can_preview_inline()
    }))
}

async fn catalog(
    State(core): State<hosty::Core>,
    Extension(db): Extension<Store>,
    user: hosty::Session,
) -> Result<Json<Value>> {
    let directory = core.directory(user.role()).await;
    let owner = user.owner().to_owned();
    db.run(move |lib| {
        let items: Vec<_> = lib.list(&owner)?.iter().filter_map(card).collect();
        Ok(Json(
            json!({"projects":directory,"items":items,"owner":owner}),
        ))
    })
    .await
}

async fn details(
    Extension(db): Extension<Store>,
    user: hosty::Session,
    Path(id): Path<String>,
) -> Result<Json<Value>> {
    db.run(move |lib| {
        let item = lib.get(user.owner(), &id)?;
        if item.versions.is_empty() {
            return Err(Error::Gone);
        }
        Ok(Json(describe(&item)))
    })
    .await
}

async fn bundle_data(
    Extension(db): Extension<Store>,
    user: hosty::Session,
    Path((id, n)): Path<(String, u64)>,
) -> Result<Json<Value>> {
    db.run(move |lib| {
        let item = lib.get(user.owner(), &id)?;
        let mut data = serde_json::Map::new();
        for (path, bytes) in lib.files(&item, n)? {
            data.insert(path, Value::String(STANDARD.encode(bytes)));
        }
        Ok(Json(Value::Object(data)))
    })
    .await
}

async fn cover(
    Extension(db): Extension<Store>,
    user: hosty::Session,
    Path((id, n)): Path<(String, u64)>,
) -> Result<Response> {
    db.run(move |lib| {
        let item = lib.get(user.owner(), &id)?;
        let (name, bytes) = lib.cover(&item, n)?;
        let mime = match name.rsplit('.').next() {
            Some("png") => "image/png",
            Some("jpg" | "jpeg") => "image/jpeg",
            Some("webp") => "image/webp",
            _ => return Err(Error::Missing),
        };
        Ok(([(header::CONTENT_TYPE, mime)], bytes).into_response())
    })
    .await
}

fn app(core: hosty::Core, db: Store, origin: String) -> Router {
    // The SDK silently renews its session in this one Core frame. All other
    // network frame navigations are denied, including prototype redirects.
    let csp = HeaderValue::from_str(&format!(
        "frame-src {}/api/auth/apps/continuity/frame; object-src 'none'; base-uri 'none'",
        core.public_origin
    ))
    .expect("validated Core origin is an ASCII URL");
    hosty::routes()
        .route("/healthz", get(async || Json(json!({"status":"ok"}))))
        .route("/api/catalog", get(catalog))
        .route("/api/mockups/{id}", get(details))
        .route("/api/mockups/{id}/v/{n}/bundle", get(bundle_data))
        .route("/api/mockups/{id}/v/{n}/cover", get(cover))
        .route(
            "/api/mcp",
            post(mcp::dispatch).layer(DefaultBodyLimit::max(48 * 1024 * 1024)),
        )
        .route_service("/m/{id}", ServeFile::new("dist/index.html"))
        .route_service("/m/{id}/v/{n}", ServeFile::new("dist/index.html"))
        .with_state(core)
        .layer(Extension(db))
        .layer(Extension(mcp::Origin(origin)))
        .fallback_service(ServeDir::new("dist"))
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::CONTENT_SECURITY_POLICY,
            csp,
        ))
}

#[tokio::main]
async fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let core = hosty::Core::from_env();
    let data = PathBuf::from(env::var("HOSTY_APP_DATA_DIR")?);
    let limit = env::var("MOCKUPS_DRAFT_BYTES")
        .ok()
        .map(|s| s.parse::<u64>())
        .transpose()?
        .unwrap_or(256 * 1024 * 1024);
    let origin = reqwest::Url::parse(&env::var("HOSTY_PUBLIC_ORIGIN_HTTP")?)?;
    if !matches!(origin.scheme(), "https" | "http") || !origin.has_host() {
        return Err("invalid app origin".into());
    }
    let db = Store::open(&data, limit)?;
    let socket = tokio::net::TcpListener::bind("0.0.0.0:3000").await?;
    axum::serve(socket, app(core, db, origin.origin().ascii_serialization())).await?;
    Ok(())
}
