mod hosty;

use axum::{
    Json, Router,
    http::{HeaderValue, header},
    routing::get,
};
use serde_json::{Value, json};
use tower_http::{services::ServeDir, set_header::SetResponseHeaderLayer};

async fn catalog(_: hosty::Session) -> Json<Value> {
    Json(json!({
        "group": "Общее",
        "items": [{
            "id": "connection",
            "title": "Потеря соединения",
            "description": "Карточка восстановления связи с сервером"
        }]
    }))
}

fn app(core: hosty::Core) -> Router {
    hosty::routes()
        .route("/healthz", get(async || Json(json!({"status":"ok"}))))
        .route("/api/catalog", get(catalog))
        .with_state(core)
        .fallback_service(ServeDir::new("dist"))
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        ))
}

#[tokio::main]
async fn main() {
    let core = hosty::Core::from_env();
    let socket = tokio::net::TcpListener::bind("0.0.0.0:3000")
        .await
        .expect("listen on port 3000");
    println!("Mockups is listening on port 3000");
    axum::serve(socket, app(core)).await.expect("serve Mockups");
}
