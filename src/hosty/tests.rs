use super::*;
use axum::{
    body::{Body, to_bytes},
    http::Request,
};
use tower::ServiceExt;

mod workflow;

async fn fixture() -> Router {
    fixture_with_directory(get(async || {
        Json(json!([
            {"id":"haas.mockups","displayName":"Mockups","installationId":"abc"},
            {"id":"private.project","displayName":"Private"}
        ]))
    }))
    .await
}

async fn fixture_with_directory(directory: axum::routing::MethodRouter) -> Router {
    let mock = Router::new()
        .route("/api/internal/apps/haas.mockups/app-directory", directory)
        .route("/api/internal/apps/haas.mockups/token/introspect",post(async |headers:HeaderMap,Json(data):Json<Value>| {
            assert_eq!(headers[header::AUTHORIZATION],"Bearer test-only");
            assert_eq!(data["purpose"],"mcp");
            let auth=match data["token"].as_str() {
                Some("agent"|"another") => json!({"active":true,"sub":if data["token"]=="agent" {"test"} else {"another"},"role":"host.user","scopes":["mcp:read","mcp:invoke"],"callerAppId":"test.agent"}),
                Some("readonly") => json!({"active":true,"sub":"test","scopes":["mcp:read"],"callerAppId":"test.agent"}),
                Some("no-caller")=> json!({"active":true,"sub":"test","scopes":["mcp:read","mcp:invoke"]}),
                _=>json!({"active":false})
            };
            Json(auth)
        }))
        .route("/api/auth/apps/protocol", get(async || Json(json!({"version":2}))))
        .route("/api/auth/apps/token", post(async |Json(data): Json<Value>| {
            assert_eq!(data["code"], "example");
            assert_eq!(data["codeVerifier"], "a".repeat(43));
            Json(json!({"accessToken":"example-valid", "expiresInSeconds":60}))
        }))
        .route("/api/auth/apps/revalidate", post(async |headers: HeaderMap, Json(data): Json<Value>| {
            assert_eq!(headers[header::AUTHORIZATION],"Bearer test-only");
            match data["accessToken"].as_str() {
                Some("example-valid") => Json(json!({"active":true,"userId":"test","appId":APP_ID,"hostRole":"host.user","activityRequired":true})).into_response(),
                Some("admin") => Json(json!({"active":true,"userId":"admin","appId":APP_ID,"hostRole":"host.admin"})).into_response(),
                Some("forbidden") => StatusCode::FORBIDDEN.into_response(),
                Some("offline") => StatusCode::BAD_GATEWAY.into_response(),
                _ => StatusCode::UNAUTHORIZED.into_response()
            }
        }));
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", socket.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(socket, mock).await.unwrap() });
    let path = std::env::temp_dir().join(format!("mockups-{}", origin.rsplit(':').next().unwrap()));
    crate::app(
        Core {
            client: Client::new(),
            origin,
            public_origin: "https://core.example.test".to_owned(),
            service_token: "test-only".to_owned(),
        },
        crate::store::Store::open(&path, 1024 * 1024).unwrap(),
        "https://mockups.example.test".into(),
    )
}

async fn read(response: Response) -> Value {
    serde_json::from_slice(&to_bytes(response.into_body(), 65536).await.unwrap()).unwrap()
}

#[test]
fn rejects_incomplete_and_foreign_identities() {
    for data in [
        json!({"active":false,"appId":APP_ID,"userId":"user"}),
        json!({"active":true,"appId":APP_ID,"userId":" "}),
        json!({"active":true,"appId":"another.app","userId":"user"}),
        json!({"active":true,"userId":"user"}),
    ] {
        assert!(identity(&data).is_err());
    }
}

#[tokio::test]
async fn health_is_public_and_catalog_requires_identity() {
    let app = fixture().await;
    for (path, status) in [("/healthz", 200), ("/api/catalog", 401)] {
        let response = app
            .clone()
            .oneshot(Request::get(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    }
}

#[tokio::test]
async fn bearer_overrides_old_cookie_and_identity_keeps_recovery_metadata() {
    let app = fixture().await;
    for path in ["/api/catalog", "/api/auth/identity"] {
        let req = Request::get(path)
            .header(header::COOKIE, format!("{COOKIE}=old"))
            .header(header::AUTHORIZATION, "Bearer example-valid")
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(req).await.unwrap();
        assert_eq!(response.status(), 200);
        let value = read(response).await;
        if path == "/api/catalog" {
            assert_eq!(value["items"][0]["project"]["name"], "Общее");
            assert_eq!(value["items"][0]["title"], "Потеря соединения");
            assert_eq!(value["projects"].as_array().unwrap().len(), 1);
        } else {
            assert_eq!(value["status"], "active");
            assert_eq!(value["activityRequired"], true);
            assert_eq!(value["recovery"]["appAuthProtocol"], 2);
            assert!(value.get("accessToken").is_none());
        }
    }
}

#[tokio::test]
async fn expired_access_is_distinct_from_denial_and_outage() {
    let app = fixture().await;
    for (token, status) in [("expired", 401), ("forbidden", 403), ("offline", 503)] {
        let req = Request::get("/api/catalog")
            .header(header::COOKIE, format!("{COOKIE}={token}"))
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(req).await.unwrap();
        assert_eq!(response.status(), status);
        assert_eq!(
            response.headers().contains_key(header::SET_COOKIE),
            status == 401
        );
    }
}

#[tokio::test]
async fn requires_local_origin_and_proof_before_setting_cookie() {
    let app = fixture().await;
    for (origin, len, status) in [
        ("https://other.example.test", 43, 403),
        ("https://mockups.example.test", 42, 400),
        ("https://mockups.example.test", 43, 200),
        ("http://mockups.example.test", 43, 200),
    ] {
        let req = Request::post("/api/auth/app-code")
            .header(header::HOST, "mockups.example.test")
            .header(header::ORIGIN, origin)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({"code":"example","codeVerifier":"a".repeat(len)}).to_string(),
            ))
            .unwrap();
        let response = app.clone().oneshot(req).await.unwrap();
        assert_eq!(response.status(), status);
        if status != 200 {
            assert!(!response.headers().contains_key(header::SET_COOKIE));
            continue;
        }
        let cookie = response.headers()[header::SET_COOKIE].to_str().unwrap();
        assert!(cookie.contains("HttpOnly; Path=/; Max-Age=60"));
        assert!(cookie.ends_with(if origin.starts_with("https:") {
            "SameSite=None; Secure"
        } else {
            "SameSite=Lax"
        }));
    }
}
