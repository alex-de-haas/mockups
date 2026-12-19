use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use std::io::{Cursor, Write};
use zip::{ZipWriter, write::SimpleFileOptions};

fn archive(files: &[(&str, &str)]) -> String {
    let mut zip = ZipWriter::new(Cursor::new(vec![]));
    for (name, data) in files {
        zip.start_file(*name, SimpleFileOptions::default()).unwrap();
        zip.write_all(data.as_bytes()).unwrap();
    }
    STANDARD.encode(zip.finish().unwrap().into_inner())
}

async fn call(app: &Router, token: &str, name: &str, args: Value) -> Value {
    let payload = json!({
        "jsonrpc": "2.0",
        "id": 13,
        "method": "tools/call",
        "params": {"name": format!("mockups_{name}"), "arguments": args}
    });
    let req = Request::post("/api/mcp")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(payload.to_string()))
        .unwrap();
    let result = app.clone().oneshot(req).await.unwrap();
    assert_eq!(result.status(), 200, "{name}");
    let body = read(result).await;
    assert_eq!(body["id"], 13);
    let result = &body["result"];
    if result["isError"] == true {
        return result.clone();
    }
    assert!(result["structuredContent"].is_object(), "{result}");
    result["structuredContent"].clone()
}

async fn fetch(app: &Router, path: &str, token: &str) -> Response {
    app.clone()
        .oneshot(
            Request::get(path)
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap()
}

fn first() -> Value {
    json!({"appId":"common","title":"Тест","label":"A","expectedRevision":0,"requestId":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","html":"<h1>Test</h1>"})
}

#[tokio::test]
async fn separate_owners_and_purpose_bound_scopes() {
    let app = fixture().await;
    for token in ["readonly", "no-caller"] {
        assert_eq!(call(&app, token, "publish", first()).await["isError"], true);
    }
    let req = Request::post("/api/mcp")
        .header(header::COOKIE, format!("{COOKIE}=example-valid"))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            r#"{"method":"tools/list","jsonrpc":"2.0","id":1}"#,
        ))
        .unwrap();
    assert_eq!(app.clone().oneshot(req).await.unwrap().status(), 401);
    let mut bad = first();
    bad["appId"] = json!("private.project");
    assert_eq!(call(&app, "agent", "publish", bad).await["isError"], true);
    let result = call(&app, "agent", "publish", first()).await;
    let id = result["id"].as_str().unwrap();
    assert_eq!(
        result["versionUrl"],
        format!("https://mockups.example.test/m/{id}/v/1")
    );
    assert_eq!(call(&app, "agent", "publish", first()).await, result);
    assert_eq!(
        call(&app, "another", "get", json!({"id":id})).await["isError"],
        true
    );
    let admin = read(fetch(&app, "/api/catalog", "admin").await).await;
    assert_eq!(admin["projects"].as_array().unwrap().len(), 2);
    for suffix in ["", "/v/1/bundle", "/v/1/cover"] {
        assert_eq!(
            fetch(&app, &format!("/api/mockups/{id}{suffix}"), "admin")
                .await
                .status(),
            404
        );
    }
    let path = format!("/api/mockups/{id}/v/1/bundle");
    assert_eq!(
        fetch(&app, &path, "example-valid").await.headers()[header::CONTENT_TYPE],
        "application/json"
    );
    let cancel = json!({"id":id,"requestId":"cancel-first-version","expectedRevision":1});
    assert_eq!(
        call(&app, "agent", "cancel", cancel).await["remaining"],
        json!([])
    );
    assert_eq!(fetch(&app, &path, "example-valid").await.status(), 410);
    assert_eq!(
        call(&app, "agent", "find", json!({"query":"Тест"})).await["items"],
        json!([])
    );
}

#[tokio::test]
async fn project_retries_replay_the_owners_receipt_before_directory_lookup() {
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };
    let lookups = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&lookups);
    let app = fixture_with_directory(get(async move || {
        match counter.fetch_add(1, Ordering::SeqCst) {
            0 => Json(json!([{"id": APP_ID, "displayName": "Mockups"}])).into_response(),
            1 => StatusCode::SERVICE_UNAVAILABLE.into_response(),
            _ => Json(json!([])).into_response(),
        }
    }))
    .await;
    let mut args = first();
    args["appId"] = json!(APP_ID);
    let receipt = call(&app, "agent", "publish", args.clone()).await;
    assert_eq!(receipt["published"], 1);
    assert_eq!(call(&app, "agent", "publish", args.clone()).await, receipt);
    let mut changed = args.clone();
    changed["title"] = json!("Another title");
    assert_eq!(
        call(&app, "agent", "publish", changed).await["isError"],
        true
    );
    assert_eq!(
        call(&app, "readonly", "publish", args.clone()).await["isError"],
        true
    );
    assert_eq!(lookups.load(Ordering::SeqCst), 1);

    // Another owner must check the directory. It now fails, then loses the app.
    for _ in 0..2 {
        assert_eq!(
            call(&app, "another", "publish", args.clone()).await["isError"],
            true
        );
        assert_eq!(call(&app, "agent", "publish", args.clone()).await, receipt);
    }
    assert_eq!(lookups.load(Ordering::SeqCst), 3);
}

#[tokio::test]
async fn discard_rejects_duplicate_numbers() {
    let app = fixture().await;
    let created = call(&app, "agent", "publish", first()).await;
    let id = &created["id"];
    let duplicate = json!({
        "id": id, "versions": [1, 1], "expectedRevision": 1,
        "requestId": "discard-duplicates"
    });
    assert_eq!(
        call(&app, "agent", "discard", duplicate).await["isError"],
        true,
        "the discard schema requires unique version numbers"
    );
    assert_eq!(
        call(&app, "agent", "get", json!({"id": id})).await["revision"],
        1,
        "invalid discard must not modify the mockup"
    );
}

#[tokio::test]
async fn cancelled_cards_stay_removed() {
    let app = fixture().await;
    let created = call(&app, "agent", "publish", first()).await;
    let id = &created["id"];
    let cancel = json!({"id": id, "requestId": "cancel-new-mockup", "expectedRevision": 1});
    let receipt = call(&app, "agent", "cancel", cancel.clone()).await;
    assert_eq!(receipt["remaining"], json!([]));
    assert_eq!(call(&app, "agent", "cancel", cancel).await, receipt);
    let publish = json!({
        "id": id, "label": "B", "html": "<p>second</p>",
        "expectedRevision": receipt["revision"], "requestId": "recreate-deleted-card"
    });
    assert_eq!(
        call(&app, "agent", "publish", publish).await["isError"],
        true,
        "a cancelled mockup must not reappear at its old URL"
    );
}

#[tokio::test]
async fn fifteen_variants_deduplicate_and_accept_an_older_one() {
    let app = fixture().await;
    let shared = "body {color: navy}".repeat(50);
    let mut id = Value::Null;
    let mut rev = 0;
    for n in 1..=15 {
        let zip = archive(&[
            ("index.html", &format!("screen {n:02}")),
            ("styles.css", &shared),
        ]);
        let mut args = json!({"requestId":format!("publish-variant-{n}"),"label":format!("Test {n}"),"zipBase64":zip,"expectedRevision":rev});
        if n == 1 {
            args["title"] = json!("Downloads");
            args["appId"] = json!(APP_ID);
        } else {
            args["id"] = id.clone();
        }
        let result = call(&app, "agent", "publish", args).await;
        assert_eq!(result["published"], n, "{result}");
        id = result["id"].clone();
        rev += 1;
        if n == 3 {
            let args = json!({
                "id":id, "version":3, "expectedRevision":rev, "requestId":"accept-version-three"
            });
            let result = call(&app, "agent", "accept", args).await;
            assert_eq!(result["main"], 3);
            rev += 1;
        }
    }
    let data = call(
        &app,
        "agent",
        "get",
        json!({"id":id,"version":5,"path":"index.html"}),
    )
    .await;
    assert_eq!(data["file"]["text"], "screen 05");
    assert_eq!(data["bytes"], shared.len() + 13 * 9);
    assert_eq!(data["discardBytes"], 12 * 9);
    for versions in [json!([3]), json!([4, 300])] {
        let args = json!({
            "id":id, "versions":versions, "expectedRevision":rev, "requestId":"invalid-discard-request"
        });
        let rejected = call(&app, "agent", "discard", args).await;
        assert_eq!(rejected["isError"], true);
    }
    let discard = call(
        &app,
        "agent",
        "discard",
        json!({"id":id,"versions":[4],"expectedRevision":rev,"requestId":"valid-discard-request"}),
    )
    .await;
    assert_eq!(discard["main"], 3);
    let mut accept =
        json!({"id":id,"version":5,"expectedRevision":rev,"requestId":"accept-version-five"});
    assert_eq!(
        call(&app, "agent", "accept", accept.clone()).await["isError"],
        true
    );
    accept["expectedRevision"] = json!(rev + 1);
    let accepted = call(&app, "agent", "accept", accept.clone()).await;
    assert_eq!(accepted["remaining"], json!([5]));
    let args = json!({
        "id":id, "label":"New", "html":"Another", "expectedRevision":rev+2, "requestId":"after-accept-request"
    });
    let publish = call(&app, "agent", "publish", args).await;
    assert_eq!(publish["published"], 16);
    assert_eq!(call(&app, "agent", "accept", accept).await, accepted);
    let state = call(
        &app,
        "agent",
        "get",
        json!({"id":id,"version":5,"path":"styles.css"}),
    )
    .await;
    assert_eq!(state["file"]["text"], shared);
    assert_eq!(state["versions"].as_array().unwrap().len(), 2);
    let cancel = call(
        &app,
        "agent",
        "cancel",
        json!({"id":id,"expectedRevision":rev+3,"requestId":"cancel-last-request"}),
    )
    .await;
    assert_eq!(cancel["remaining"], json!([5]));
    for n in [3, 4, 15, 16] {
        let path = format!("/api/mockups/{}/v/{n}/bundle", id.as_str().unwrap());
        assert_eq!(fetch(&app, &path, "example-valid").await.status(), 410);
    }
}

#[tokio::test]
async fn rejects_bad_packages_without_changing_the_card() {
    let app = fixture().await;
    let published = call(&app, "agent", "publish", first()).await;
    let id = &published["id"];
    for zip in [
        "bad".to_string(),
        archive(&[("other.html", "x")]),
        archive(&[("index.html", "x"), ("../file.css", "oops")]),
        archive(&[("index.html", "x"), ("bad.exe", "oops")]),
        archive(&[("index.html", "x"), ("mockup.json", "null")]),
    ] {
        let args = json!({"id":id,"label":"A","zipBase64":zip,"requestId":"invalid-upload-request","expectedRevision":1});
        assert_eq!(call(&app, "agent", "publish", args).await["isError"], true);
    }
    let data = call(&app, "agent", "get", json!({"id":id})).await;
    assert_eq!(data["revision"], 1);
    let mut conflict = first();
    conflict["html"] = json!("changed");
    assert_eq!(
        call(&app, "agent", "publish", conflict).await["isError"],
        true
    );
}
