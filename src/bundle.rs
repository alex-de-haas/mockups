use crate::store::{Error, Result};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    io::{Cursor, Read},
};

pub(crate) const MAX_BYTES: usize = 32 * 1024 * 1024;
const MAX_FILES: usize = 256;
const MAX_META: usize = 64 * 1024;
pub(crate) type Files = BTreeMap<String, Vec<u8>>;

#[derive(Debug, Deserialize, Serialize, Default)]
#[serde(deny_unknown_fields)]
pub(crate) struct Manifest {
    pub(crate) hint: Option<String>,
    pub(crate) cover: Option<String>,
    #[serde(default)]
    pub(crate) screens: Vec<Screen>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Screen {
    id: String,
    pub(crate) title: String,
    path: String,
    #[serde(default)]
    states: Vec<InitialState>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct InitialState {
    id: String,
    title: String,
    path: String,
}

pub(crate) struct Bundle {
    pub(crate) meta: Manifest,
    pub(crate) files: Files,
}

pub(crate) fn label(value: &str) -> Result<()> {
    if value.trim().is_empty() || value.chars().count() > 120 || value.chars().any(char::is_control)
    {
        return Err(Error::Bad("Название должно содержать от 1 до 120 символов"));
    }
    Ok(())
}

fn identifier<'a>(ids: &mut HashSet<&'a str>, id: &'a str) -> Result<()> {
    if id.is_empty()
        || id.len() > 64
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
        || !ids.insert(id)
    {
        return Err(Error::Bad(
            "Проверьте уникальность и формат идентификаторов экранов и состояний",
        ));
    }
    Ok(())
}

fn check_path(path: &str) -> Result<()> {
    if path.len() > 240
        || path.contains(['\\', ':', '?', '#', '%'])
        || path.chars().any(char::is_control)
        || path
            .split('/')
            .any(|s| matches!(s, "" | "." | "..") || s.trim() != s)
    {
        return Err(Error::Bad("Недопустимый путь в архиве"));
    }
    Ok(())
}

fn extension(name: &str) -> &str {
    name.rsplit_once('.').map_or("", |(_, ext)| ext)
}

fn check_file(name: &str, bytes: &[u8]) -> Result<()> {
    let valid = match extension(name) {
        "html" | "css" | "js" | "mjs" | "json" | "svg" => {
            std::str::from_utf8(bytes).is_ok() && !bytes.contains(&0)
        }
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => bytes.starts_with(&[255, 216, 255]),
        "webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        "gif" => bytes.starts_with(b"GIF8"),
        "woff" => bytes.starts_with(b"wOFF"),
        "woff2" => bytes.starts_with(b"wOF2"),
        "ttf" => bytes.starts_with(&[0, 1, 0, 0]),
        "otf" => bytes.starts_with(b"OTTO"),
        _ => false,
    };
    if !valid {
        return Err(Error::Bad(
            "Неподдерживаемый тип файла или неверная кодировка (нужен UTF-8)",
        ));
    }
    Ok(())
}

fn unzip(data: &str) -> Result<Files> {
    let bytes = STANDARD
        .decode(data)
        .map_err(|_| Error::Bad("Неверный base64"))?;
    if bytes.len() > MAX_BYTES {
        return Err(Error::TooLarge);
    }
    let invalid = || Error::Bad("ZIP повреждён или использует неподдерживаемое сжатие");
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| invalid())?;
    if archive.len() > MAX_FILES {
        return Err(Error::TooLarge);
    }
    let mut files = Files::new();
    let mut remaining = MAX_BYTES;
    for i in 0..archive.len() {
        let file = archive.by_index(i).map_err(|_| invalid())?;
        let name = std::str::from_utf8(file.name_raw())
            .map_err(|_| invalid())?
            .to_owned();
        check_path(name.strip_suffix('/').unwrap_or(&name))?;
        if file.is_symlink()
            || file.encrypted()
            || file
                .unix_mode()
                .is_some_and(|mode| !matches!(mode & 0o170_000, 0 | 0o100_000 | 0o040_000))
        {
            return Err(Error::Bad(
                "Ссылки, специальные и зашифрованные файлы запрещены",
            ));
        }
        if file.is_dir() {
            continue;
        }
        let size = file.size();
        if size > remaining as u64 {
            return Err(Error::TooLarge);
        }
        let mut bytes = Vec::new();
        file.take(remaining as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| invalid())?;
        if bytes.len() as u64 != size || files.contains_key(&name) {
            return Err(invalid());
        }
        remaining -= bytes.len();
        files.insert(name, bytes);
    }
    Ok(files)
}

impl Bundle {
    pub(crate) fn parse(
        html: Option<String>,
        zip: Option<String>,
        meta: Option<Manifest>,
    ) -> Result<Self> {
        let mut files = match (html, zip) {
            (Some(content), None) => Files::from([("index.html".into(), content.into_bytes())]),
            (None, Some(data)) => unzip(&data)?,
            _ => {
                return Err(Error::Bad(
                    "Передайте один из параметров html или zipBase64",
                ));
            }
        };
        if let Some(meta) = meta {
            if files.contains_key("mockup.json") {
                return Err(Error::Bad("Передан второй mockup.json"));
            }
            files.insert("mockup.json".into(), serde_json::to_vec(&meta)?);
        }
        if files.values().map(Vec::len).sum::<usize>() > MAX_BYTES {
            return Err(Error::TooLarge);
        }
        for (name, data) in &files {
            check_file(name, data)?;
        }
        let mut meta: Manifest = match files.get("mockup.json") {
            Some(data) if data.len() > MAX_META => return Err(Error::TooLarge),
            Some(data) => {
                serde_json::from_slice(data).map_err(|_| Error::Bad("Ошибка в mockup.json"))?
            }
            None => Manifest::default(),
        };
        let page = |path: &str| {
            let name = path.split(['?', '#']).next().unwrap_or_default();
            if path.len() > 512
                || path.chars().any(char::is_control)
                || extension(name) != "html"
                || !files
                    .get(name)
                    .is_some_and(|body| body.iter().any(|b| !b.is_ascii_whitespace()))
            {
                return Err(Error::Bad(
                    "Нужен index.html и существующие локальные HTML-страницы экранов",
                ));
            }
            Ok(())
        };
        page("index.html")?;
        if let Some(name) = &meta.cover
            && (!matches!(extension(name), "png" | "jpg" | "jpeg" | "webp")
                || files
                    .get(name)
                    .is_none_or(|bytes| bytes.len() > 1024 * 1024))
        {
            return Err(Error::Bad("Укажите обложку PNG, JPEG или WebP до 1 МиБ"));
        }
        if meta.screens.is_empty() {
            meta.screens.push(Screen {
                id: "main".into(),
                title: "Главный экран".into(),
                path: "index.html".into(),
                states: vec![],
            });
        }
        let mut ids = HashSet::new();
        for screen in &meta.screens {
            identifier(&mut ids, &screen.id)?;
            label(&screen.title)?;
            page(&screen.path)?;
            let mut states = HashSet::new();
            for state in &screen.states {
                identifier(&mut states, &state.id)?;
                label(&state.title)?;
                page(&state.path)?;
            }
        }
        Ok(Self { meta, files })
    }
}
