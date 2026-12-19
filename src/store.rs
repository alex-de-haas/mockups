use crate::bundle::{self, Bundle, Files, Manifest};
use ring::digest::{self, SHA256};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

#[cfg(test)]
mod tests;

#[derive(Debug, thiserror::Error)]
pub(crate) enum Error {
    #[error("{0}")]
    Bad(&'static str),
    #[error("Не найдено или нет доступа")]
    Missing,
    #[error("Вариант удалён")]
    Gone,
    #[error("Макет изменился. Получите актуальный список вариантов")]
    Conflict,
    #[error("Превышен размер пакета, описания или количество файлов")]
    TooLarge,
    #[error(
        "Лимит временных файлов {limit} байт. Варианты для проверки через mockups_get: {options:?}"
    )]
    Quota { limit: u64, options: Vec<u64> },
    #[error("Хранилище недоступно")]
    Storage,
    #[error("Ошибка файлового хранилища")]
    Io(#[from] std::io::Error),
    #[error("Ошибка базы данных")]
    Sql(#[from] rusqlite::Error),
    #[error("Ошибка метаданных")]
    Json(#[from] serde_json::Error),
}
pub(crate) type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Project {
    pub(crate) app_id: String,
    pub(crate) installation_id: Option<String>,
    pub(crate) name: String,
    pub(crate) icon_url: Option<String>,
}

impl Project {
    pub(crate) fn common() -> Self {
        Self {
            app_id: "common".into(),
            installation_id: None,
            name: "Общее".into(),
            icon_url: None,
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct Blob {
    hash: String,
    size: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Version {
    pub(crate) number: u64,
    pub(crate) label: String,
    pub(crate) meta: Manifest,
    files: BTreeMap<String, Blob>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Mockup {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) project: Project,
    pub(crate) revision: u64,
    pub(crate) main: Option<u64>,
    next: u64,
    pub(crate) versions: Vec<Version>,
}

pub(crate) enum Change {
    New {
        project: Project,
        title: String,
        label: String,
        bundle: Bundle,
    },
    Publish {
        label: String,
        bundle: Bundle,
    },
    Accept(u64),
    Discard(Vec<u64>),
    Cancel,
}

pub(crate) struct Command {
    pub(crate) request_id: String,
    pub(crate) fingerprint: String,
    pub(crate) id: Option<String>,
    pub(crate) expected: u64,
    pub(crate) change: Change,
}

#[derive(Serialize, Deserialize, Debug)]
pub(crate) struct Receipt {
    pub(crate) id: String,
    pub(crate) revision: u64,
    pub(crate) published: Option<u64>,
    pub(crate) main: Option<u64>,
    pub(crate) remaining: Vec<u64>,
}

pub(crate) fn hash(data: &[u8]) -> String {
    use std::fmt::Write as _;
    digest::digest(&SHA256, data)
        .as_ref()
        .iter()
        .fold(String::with_capacity(64), |mut s, byte| {
            write!(s, "{byte:02x}").expect("writing to a String is infallible");
            s
        })
}

impl Version {
    // Bound the bytes fetched per card, independent of other variants and deduplication.
    pub(crate) fn can_preview_inline(&self) -> bool {
        const PREVIEW_BYTES: u64 = 512 * 1024;
        self.files.values().map(|file| file.size).sum::<u64>() <= PREVIEW_BYTES
    }
}

impl Receipt {
    fn lookup(
        db: &Connection,
        owner: &str,
        request_id: &str,
        fingerprint: &str,
    ) -> Result<Option<Self>> {
        let previous = db
            .query_row(
                "SELECT fingerprint, result FROM receipts WHERE owner=? AND request_id=?",
                params![owner, request_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?;
        match previous {
            None => Ok(None),
            Some((hash, result)) if hash == fingerprint => Ok(Some(serde_json::from_str(&result)?)),
            Some(_) => Err(Error::Conflict),
        }
    }
}

impl Mockup {
    pub(crate) fn version(&self, n: u64) -> Result<&Version> {
        self.versions
            .iter()
            .find(|v| v.number == n)
            .ok_or(if n > 0 && n < self.next {
                Error::Gone
            } else {
                Error::Missing
            })
    }

    fn blobs(&self) -> HashMap<&str, u64> {
        self.versions
            .iter()
            .flat_map(|v| v.files.values())
            .map(|b| (b.hash.as_str(), b.size))
            .collect()
    }

    pub(crate) fn bytes(&self) -> u64 {
        self.blobs().values().sum()
    }

    pub(crate) fn freed_by(&self, remove: &[u64]) -> u64 {
        let mut unused = self.blobs();
        for v in &self.versions {
            if !remove.contains(&v.number) {
                for file in v.files.values() {
                    unused.remove(file.hash.as_str());
                }
            }
        }
        unused.values().sum()
    }

    pub(crate) fn variants(&self) -> Vec<u64> {
        self.versions
            .iter()
            .map(|v| v.number)
            .filter(|n| Some(*n) != self.main)
            .collect()
    }

    fn publish(&mut self, label: String, bundle: Bundle, limit: u64, root: &Path) -> Result<u64> {
        bundle::label(&label)?;
        let number = self.next;
        let files = bundle
            .files
            .iter()
            .map(|(name, data)| {
                (
                    name.clone(),
                    Blob {
                        hash: hash(data),
                        size: data.len() as u64,
                    },
                )
            })
            .collect();
        let v = Version {
            number,
            label,
            meta: bundle.meta,
            files,
        };
        self.versions.push(v);
        let options = self.variants();
        if self.freed_by(&options) > limit || options.len() > 100 {
            return Err(Error::Quota {
                limit,
                options: options.into_iter().filter(|n| *n != number).collect(),
            });
        }
        fs::create_dir_all(root)?;
        for (name, file) in &self.version(number)?.files {
            let path = root.join(&file.hash);
            if path.exists() && hash(&fs::read(&path)?) == file.hash {
                continue;
            }
            let tmp = root.join("upload.tmp");
            let mut out = fs::File::create(&tmp)?;
            out.write_all(&bundle.files[name])?;
            out.sync_all()?;
            drop(out);
            fs::rename(tmp, path)?;
        }
        #[cfg(unix)]
        fs::File::open(root)?.sync_all()?;
        self.next += 1;
        Ok(number)
    }

    fn discard(&mut self, numbers: &[u64]) -> Result<()> {
        if numbers.is_empty()
            || numbers.len() > self.versions.len()
            || numbers.iter().collect::<HashSet<_>>().len() != numbers.len()
            || numbers
                .iter()
                .any(|n| self.main == Some(*n) || self.version(*n).is_err())
        {
            return Err(Error::Bad(
                "Укажите существующие временные варианты без повторов",
            ));
        }
        self.versions.retain(|v| !numbers.contains(&v.number));
        Ok(())
    }
}

#[derive(Clone)]
pub(crate) struct Store(Arc<Mutex<Library>>);
pub(crate) struct Library {
    db: Connection,
    root: PathBuf,
    pub(crate) limit: u64,
}

impl Store {
    pub(crate) fn open(path: &Path, limit: u64) -> Result<Self> {
        fs::create_dir_all(path)?;
        let db = Connection::open(path.join("library.sqlite"))?;
        let root = path.join("objects");
        fs::create_dir_all(&root)?;
        db.execute_batch(include_str!("schema.sql"))?;
        let lib = Library { db, root, limit };
        lib.recover()?;
        Ok(Self(Arc::new(Mutex::new(lib))))
    }

    // One writer owns both SQLite and the blob tree, including cleanup and readers.
    pub(crate) async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce(&mut Library) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let db = Arc::clone(&self.0);
        tokio::task::spawn_blocking(move || {
            let mut library = db.lock().map_err(|_| Error::Storage)?;
            work(&mut library)
        })
        .await
        .map_err(|_| Error::Storage)?
    }
}

fn lookup(db: &Connection, owner: &str, id: &str) -> Result<Mockup> {
    let doc: String = db
        .query_row(
            "SELECT document FROM mockups WHERE owner=? AND id=?",
            params![owner, id],
            |row| row.get(0),
        )
        .optional()?
        .ok_or(Error::Missing)?;
    Ok(serde_json::from_str(&doc)?)
}

fn load_blob(root: &Path, blob: &Blob) -> Result<Vec<u8>> {
    let bytes = fs::read(root.join(&blob.hash))?;
    if hash(&bytes) != blob.hash {
        return Err(Error::Storage);
    }
    Ok(bytes)
}

impl Library {
    pub(crate) fn list(&mut self, owner: &str) -> Result<Vec<Mockup>> {
        let seeded: bool = self.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM receipts WHERE owner=? AND request_id='seed-main')",
            [owner],
            |row| row.get(0),
        )?;
        if !seeded {
            let bundle = Bundle::parse(
                Some(include_str!("../example/index.html").into()),
                None,
                Some(serde_json::from_str(include_str!(
                    "../example/mockup.json"
                ))?),
            )?;
            let created = self.apply(
                owner,
                Command {
                    request_id: "seed".into(),
                    fingerprint: "seed".into(),
                    id: None,
                    expected: 0,
                    change: Change::New {
                        project: Project::common(),
                        title: "Потеря соединения".into(),
                        label: "Карточка подключения".into(),
                        bundle,
                    },
                },
            )?;
            self.apply(
                owner,
                Command {
                    request_id: "seed-main".into(),
                    fingerprint: "seed".into(),
                    id: Some(created.id),
                    expected: created.revision,
                    change: Change::Accept(1),
                },
            )?;
        }
        let mut stmt = self
            .db
            .prepare("SELECT document FROM mockups WHERE owner=? ORDER BY rowid")?;
        stmt.query_map([owner], |row| row.get::<_, String>(0))?
            .map(|doc| Ok(serde_json::from_str(&doc?)?))
            .collect()
    }

    pub(crate) fn get(&self, owner: &str, id: &str) -> Result<Mockup> {
        lookup(&self.db, owner, id)
    }

    pub(crate) fn files(&self, item: &Mockup, number: u64) -> Result<Files> {
        let dir = self.root.join(&item.id);
        item.version(number)?
            .files
            .iter()
            .map(|(path, b)| Ok((path.clone(), load_blob(&dir, b)?)))
            .collect()
    }

    pub(crate) fn cover(&self, item: &Mockup, number: u64) -> Result<(String, Vec<u8>)> {
        let v = item.version(number)?;
        let name = v.meta.cover.as_ref().ok_or(Error::Missing)?;
        let blob = v.files.get(name).ok_or(Error::Storage)?;
        Ok((name.clone(), load_blob(&self.root.join(&item.id), blob)?))
    }

    pub(crate) fn previous_receipt(
        &self,
        owner: &str,
        request_id: &str,
        fingerprint: &str,
    ) -> Result<Option<Receipt>> {
        Receipt::lookup(&self.db, owner, request_id, fingerprint)
    }

    pub(crate) fn apply(&mut self, owner: &str, cmd: Command) -> Result<Receipt> {
        let tx = self.db.transaction()?;
        // A concurrent retry may have committed while the caller was resolving its project.
        if let Some(receipt) = Receipt::lookup(&tx, owner, &cmd.request_id, &cmd.fingerprint)? {
            return Ok(receipt);
        }
        let (mut item, change) = match (cmd.id, cmd.change) {
            (
                None,
                Change::New {
                    project,
                    title,
                    label,
                    bundle,
                },
            ) => {
                bundle::label(&title)?;
                let id = tx.query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))?;
                (
                    Mockup {
                        id,
                        project,
                        title,
                        revision: 0,
                        main: None,
                        next: 1,
                        versions: vec![],
                    },
                    Change::Publish { label, bundle },
                )
            }
            (Some(id), change) => {
                let item = lookup(&tx, owner, &id)?;
                // Keep tombstones for old links and retries, never for new publications.
                if item.versions.is_empty() {
                    return Err(Error::Gone);
                }
                (item, change)
            }
            _ => return Err(Error::Bad("Требуется id макета")),
        };
        if item.revision != cmd.expected {
            return Err(Error::Conflict);
        }
        let dir = self.root.join(&item.id);
        let published = match change {
            Change::Publish { label, bundle } => {
                // Only the built-in example is committed immediately during first use.
                let limit = if cmd.request_id == "seed" {
                    u64::MAX
                } else {
                    self.limit
                };
                Some(item.publish(label, bundle, limit, &dir)?)
            }
            Change::Accept(n) => {
                if item.main == Some(n) {
                    return Err(Error::Bad("Основная версия уже зафиксирована"));
                }
                for file in item.version(n)?.files.values() {
                    load_blob(&dir, file)?;
                }
                item.main = Some(n);
                item.versions.retain(|v| v.number == n);
                None
            }
            Change::Discard(numbers) => {
                item.discard(&numbers)?;
                None
            }
            Change::Cancel => {
                item.discard(&item.variants())?;
                None
            }
            Change::New { .. } => return Err(Error::Bad("При создании макета не указывайте id")),
        };
        item.revision += 1;
        let receipt = Receipt {
            id: item.id.clone(),
            revision: item.revision,
            published,
            main: item.main,
            remaining: item.versions.iter().map(|v| v.number).collect(),
        };
        // An empty document is an owner-scoped tombstone for removed deep links.
        tx.execute("INSERT INTO mockups(id,owner,document) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document WHERE owner=excluded.owner",
            params![item.id,owner,serde_json::to_string(&item)?])?;
        tx.execute(
            "INSERT INTO receipts VALUES(?,?,?,?)",
            params![
                owner,
                cmd.request_id,
                cmd.fingerprint,
                serde_json::to_string(&receipt)?
            ],
        )?;
        tx.execute("INSERT OR IGNORE INTO cleanup VALUES(?)", [&item.id])?;
        tx.commit()?;
        // Never report a committed operation as failed just because collection has to retry.
        let _ = self.collect(&item.id, Some(&item));
        Ok(receipt)
    }

    fn collect(&self, id: &str, item: Option<&Mockup>) -> Result<()> {
        let keep = item.map_or_else(HashMap::new, Mockup::blobs);
        let root = self.root.join(id);
        if root.exists() {
            for entry in fs::read_dir(&root)? {
                let entry = entry?;
                if !keep.contains_key(entry.file_name().to_string_lossy().as_ref()) {
                    fs::remove_file(entry.path())?;
                }
            }
            if keep.is_empty() {
                fs::remove_dir(&root)?;
            }
        }
        self.db.execute("DELETE FROM cleanup WHERE id=?", [id])?;
        Ok(())
    }

    fn recover(&self) -> Result<()> {
        // Include uncommitted uploads which may never have made it into the queue.
        let mut ids = self
            .db
            .prepare("SELECT id FROM cleanup")?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<HashSet<_>>>()?;
        for entry in fs::read_dir(&self.root)? {
            let entry = entry?;
            let id = entry.file_name().to_string_lossy().into_owned();
            if entry.file_type()?.is_dir()
                && id.len() == 32
                && id.bytes().all(|c| c.is_ascii_hexdigit())
            {
                ids.insert(id);
            }
        }
        for id in ids {
            let doc: Option<String> = self
                .db
                .query_row("SELECT document FROM mockups WHERE id=?", [&id], |row| {
                    row.get(0)
                })
                .optional()?;
            let item = doc.as_deref().map(serde_json::from_str).transpose()?;
            let _ = self.collect(&id, item.as_ref());
        }
        Ok(())
    }
}
