use crate::{
    bundle::{Bundle, Manifest},
    describe,
    hosty::{Actor, Core, Failure},
    store::{self, Change, Command, Error, Library, Project, Receipt, Result, Store},
};
use axum::{
    Extension, Json,
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Clone)]
pub(crate) struct Origin(pub(crate) String);

#[derive(Deserialize)]
struct Request {
    jsonrpc: String,
    id: Option<Value>,
    method: String,
    #[serde(default)]
    params: Value,
}

fn rpc_error(id: &Value, code: i32, message: &str) -> Response {
    Json(json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})).into_response()
}

pub(crate) async fn dispatch(
    State(core): State<Core>,
    Extension(db): Extension<Store>,
    Extension(Origin(origin)): Extension<Origin>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> std::result::Result<Response, Failure> {
    let request: Request = serde_json::from_value(body).map_err(|_| Failure::Invalid)?;
    let tool = (request.method == "tools/call")
        .then(|| request.params["name"].as_str())
        .flatten();
    let actor = core.mcp_actor(&headers, tool).await?;
    let read = actor.scopes.iter().any(|s| s == "mcp:read");
    let write = actor
        .caller_app_id
        .as_ref()
        .is_some_and(|s| !s.trim().is_empty())
        && actor.scopes.iter().any(|s| s == "mcp:invoke");
    if !read && !write {
        return Err(Failure::Forbidden);
    }
    let id = request.id.unwrap_or(Value::Null);
    if request.jsonrpc != "2.0" {
        return Ok(rpc_error(&id, -32600, "Invalid request"));
    }
    if request.method.starts_with("notifications/") {
        return Ok(StatusCode::ACCEPTED.into_response());
    }
    let result = match request.method.as_str() {
        "initialize" => {
            let protocol = request.params["protocolVersion"]
                .as_str()
                .filter(|v| {
                    matches!(
                        *v,
                        "2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25"
                    )
                })
                .unwrap_or("2025-06-18");
            json!({"protocolVersion":protocol,"capabilities":{"tools":{}},"serverInfo":{"name":crate::hosty::APP_ID,"version":env!("CARGO_PKG_VERSION")}})
        }
        "ping" => json!({}),
        "tools/list" => {
            // Hosty uses a read-only discovery token to review the complete catalog.
            // Authorization happens on every call, independently of discovery.
            let list: Vec<Value> = serde_json::from_str(include_str!("tools.json"))
                .map_err(|_| Failure::Unavailable)?;
            json!({"tools":list})
        }
        "tools/call" => {
            let name = tool.ok_or(Failure::Invalid)?;
            let authorized = match name {
                "mockups_get" | "mockups_find" => read,
                "mockups_publish" | "mockups_accept" | "mockups_discard" | "mockups_cancel" => {
                    write
                }
                _ => return Ok(rpc_error(&id, -32602, "Unknown tool")),
            };
            let name = name.to_owned();
            let mut params = request.params;
            let args = params
                .get_mut("arguments")
                .map_or_else(|| json!({}), Value::take);
            let output = if authorized {
                execute(&core, db, actor, name, args, origin).await
            } else {
                Err(Error::Bad(
                    "У вызывающего приложения нет разрешения MCP на эту операцию",
                ))
            };
            match output {
                Ok(data) => {
                    json!({"content":[{"type":"text","text":data.to_string()}],"structuredContent":data})
                }
                Err(err) => {
                    json!({"isError":true,"content":[{"type":"text","text":err.to_string()}]})
                }
            }
        }
        _ => return Ok(rpc_error(&id, -32601, "Method not found")),
    };
    Ok(Json(json!({"jsonrpc":"2.0","id":id,"result":result})).into_response())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Find {
    app_id: Option<String>,
    query: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Get {
    id: String,
    version: Option<u64>,
    path: Option<String>,
    discard: Option<Vec<u64>>,
}

fn parse<T: serde::de::DeserializeOwned>(args: Value) -> Result<T> {
    serde_json::from_value(args).map_err(|_| Error::Bad("Проверьте параметры инструмента"))
}

fn get(lib: &Library, owner: &str, input: Get, origin: &str) -> Result<Value> {
    let item = lib.get(owner, &input.id)?;
    if item.versions.is_empty() {
        return Err(Error::Gone);
    }
    let mut result = describe(&item);
    result["url"] = json!(format!("{origin}/m/{}", item.id));
    result["bytes"] = json!(item.bytes());
    result["draftLimit"] = json!(lib.limit);
    let variants = item.variants();
    let remove = input.discard.unwrap_or_else(|| variants.clone());
    if !remove.iter().all(|n| variants.contains(n)) {
        return Err(Error::Bad("Проверьте номера временных вариантов"));
    }
    result["discardBytes"] = json!(item.freed_by(&remove));
    if let Some(number) = input.version {
        let files = lib.files(&item, number)?;
        result["versionUrl"] = json!(format!("{origin}/m/{}/v/{number}", item.id));
        result["files"] = json!(
            files
                .iter()
                .map(|(path, bytes)| json!({"path":path,"bytes":bytes.len()}))
                .collect::<Vec<_>>()
        );
        if let Some(path) = input.path {
            let bytes = files.get(&path).ok_or(Error::Missing)?;
            result["file"] = match std::str::from_utf8(bytes) {
                Ok(text) => json!({"path":path,"text":text}),
                Err(_) => json!({"path":path,"base64":STANDARD.encode(bytes)}),
            };
        }
    } else if input.path.is_some() {
        return Err(Error::Bad("Укажите номер версии для чтения файла"));
    }
    Ok(result)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Mutation {
    request_id: String,
    expected_revision: u64,
    id: Option<String>,
    version: Option<u64>,
    versions: Option<Vec<u64>>,
    app_id: Option<String>,
    title: Option<String>,
    label: Option<String>,
    html: Option<String>,
    zip_base64: Option<String>,
    manifest: Option<Manifest>,
}

fn command(
    name: &str,
    m: Mutation,
    fingerprint: String,
    projects: Option<Vec<Project>>,
) -> Result<Command> {
    if !(16..=80).contains(&m.request_id.len())
        || !m
            .request_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err(Error::Bad("Укажите уникальный requestId"));
    }
    let missing = Error::Bad("Пропущен обязательный аргумент");
    if name != "mockups_publish"
        && (m.title.is_some()
            || m.app_id.is_some()
            || m.label.is_some()
            || m.html.is_some()
            || m.zip_base64.is_some()
            || m.manifest.is_some())
    {
        return Err(Error::Bad("Лишние параметры для изменения макета"));
    }
    let change = match (name, m.version, m.versions) {
        ("mockups_accept", Some(n), None) => Change::Accept(n),
        ("mockups_discard", None, Some(numbers)) => Change::Discard(numbers),
        ("mockups_cancel", None, None) => Change::Cancel,
        ("mockups_publish", None, None) => {
            let label = m.label.ok_or(Error::Bad("Добавьте название варианта"))?;
            let bundle = Bundle::parse(m.html, m.zip_base64, m.manifest)?;
            match (m.id.as_ref(), m.app_id, m.title) {
                (None, Some(app), Some(title)) => {
                    let project = if app == "common" {
                        Project::common()
                    } else {
                        projects
                            .ok_or(Error::Bad("Каталог Hosty недоступен"))?
                            .into_iter()
                            .find(|p| p.app_id == app)
                            .ok_or(Error::Missing)?
                    };
                    Change::New {
                        project,
                        title,
                        label,
                        bundle,
                    }
                }
                (Some(_), None, None) => Change::Publish { label, bundle },
                _ => return Err(Error::Bad("Передайте id или пару appId и title")),
            }
        }
        _ => return Err(missing),
    };
    Ok(Command {
        request_id: m.request_id,
        fingerprint,
        id: m.id,
        expected: m.expected_revision,
        change,
    })
}

fn find(lib: &mut Library, owner: &str, input: Find, origin: &str) -> Result<Vec<Value>> {
    let query = input.query.unwrap_or_default().to_lowercase();
    let items = lib
        .list(owner)?
        .into_iter()
        .filter(|item| !item.versions.is_empty())
        .filter(|item| {
            input
                .app_id
                .as_ref()
                .is_none_or(|app| *app == item.project.app_id)
        })
        .filter(|item| item.title.to_lowercase().contains(&query))
        .map(|item| {
            json!({
                "id": item.id, "title": item.title, "project": item.project,
                "main": item.main, "variants": item.variants(), "revision": item.revision,
                "url": format!("{origin}/m/{}", item.id)
            })
        })
        .collect();
    Ok(items)
}

async fn execute(
    core: &Core,
    db: Store,
    actor: Actor,
    name: String,
    args: Value,
    origin: String,
) -> Result<Value> {
    let owner = actor.sub;
    match name.as_str() {
        "mockups_find" => {
            let projects = core.directory(actor.role.as_deref()).await;
            return db
                .run(move |lib| {
                    let items = find(lib, &owner, parse(args)?, &origin)?;
                    Ok(json!({"projects": projects, "items": items}))
                })
                .await;
        }
        "mockups_get" => {
            return db
                .run(move |lib| get(lib, &owner, parse(args)?, &origin))
                .await;
        }
        _ => {}
    }

    // Hash potentially large uploads off the async executor, without holding the library lock.
    let (name, mutation, fingerprint) = tokio::task::spawn_blocking(move || -> Result<_> {
        let fingerprint = store::hash(&serde_json::to_vec(&(&name, &args))?);
        Ok((name, parse::<Mutation>(args)?, fingerprint))
    })
    .await
    .map_err(|_| Error::Storage)??;

    let projects = if name == "mockups_publish"
        && mutation.app_id.as_deref().is_some_and(|id| id != "common")
    {
        let user = owner.clone();
        let request_id = mutation.request_id.clone();
        let hash = fingerprint.clone();
        let saved = db
            .run(move |lib| lib.previous_receipt(&user, &request_id, &hash))
            .await?;
        if let Some(receipt) = saved {
            return receipt_links(&receipt, &origin);
        }
        core.directory(actor.role.as_deref()).await
    } else {
        None
    };
    db.run(move |lib| {
        let cmd = command(&name, mutation, fingerprint, projects)?;
        let receipt = lib.apply(&owner, cmd)?;
        receipt_links(&receipt, &origin)
    })
    .await
}

fn receipt_links(receipt: &Receipt, origin: &str) -> Result<Value> {
    let mut result = serde_json::to_value(receipt)?;
    if !receipt.remaining.is_empty() {
        let url = format!("{origin}/m/{}", receipt.id);
        result["url"] = json!(url);
        if let Some(n) = receipt.published {
            result["versionUrl"] = json!(format!("{url}/v/{n}"));
        }
    }
    Ok(result)
}
