use super::*;

struct Workspace(PathBuf);
impl Workspace {
    fn new() -> Self {
        let mut random = [0; 16];
        ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut random).unwrap();
        Self(std::env::temp_dir().join(hash(&random)))
    }
}
impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn update(item: &Mockup, change: Change, key: &str) -> Command {
    Command {
        request_id: key.into(),
        fingerprint: key.into(),
        id: Some(item.id.clone()),
        expected: item.revision,
        change,
    }
}
fn draft() -> Change {
    Change::Publish {
        label: "B".into(),
        bundle: Bundle::parse(Some("hello".into()), None, None).unwrap(),
    }
}

#[test]
fn quota_and_failed_integrity_check_preserve_main() {
    let root = Workspace::new();
    let db = Store::open(&root.0, 4).unwrap();
    let mut lib = db.0.lock().unwrap();
    let item = lib.list("user").unwrap().pop().unwrap();
    let changed = update(&item, draft(), "publish");
    assert!(matches!(
        lib.apply("user", changed),
        Err(Error::Quota { .. })
    ));
    assert_eq!(lib.get("user", &item.id).unwrap().revision, item.revision);
    lib.limit = 5;
    lib.apply("user", update(&item, draft(), "retry")).unwrap();
    let updated = lib.get("user", &item.id).unwrap();
    fs::write(lib.root.join(&item.id).join(hash(b"hello")), b"broken").unwrap();
    assert!(matches!(
        lib.apply("user", update(&updated, Change::Accept(2), "accept")),
        Err(Error::Storage)
    ));
    let survived = lib.get("user", &item.id).unwrap();
    assert_eq!(survived.main, Some(1));
    assert_eq!(survived.revision, updated.revision);
    assert_eq!(survived.variants(), [2]);
    assert!(lib.files(&survived, 1).is_ok());
}

#[test]
fn queued_and_uncommitted_files_are_removed_on_reopen() {
    let root = Workspace::new();
    let (id, main) = {
        let db = Store::open(&root.0, 1024).unwrap();
        let mut lib = db.0.lock().unwrap();
        let item = lib.list("user").unwrap().pop().unwrap();
        lib.apply("user", update(&item, draft(), "publish"))
            .unwrap();
        let revised = lib.get("user", &item.id).unwrap();
        let dir = lib.root.join(&item.id);
        // An unexpected directory causes remove_file to fail after commit.
        fs::create_dir(dir.join("upload.tmp")).unwrap();
        lib.apply("user", update(&revised, Change::Cancel, "discard"))
            .unwrap();
        assert_eq!(
            lib.db
                .query_row("SELECT count(*) FROM cleanup", [], |row| row
                    .get::<_, usize>(0))
                .unwrap(),
            1
        );
        assert!(matches!(
            lib.files(&lib.get("user", &item.id).unwrap(), 2),
            Err(Error::Gone)
        ));
        fs::remove_dir(dir.join("upload.tmp")).unwrap();
        fs::write(dir.join("upload.tmp"), b"incomplete").unwrap();
        let orphan = lib.root.join("a".repeat(32));
        fs::create_dir(&orphan).unwrap();
        fs::write(orphan.join("incomplete"), b"orphan").unwrap();
        let files = lib.files(&item, 1).unwrap();
        (item.id, files)
    };
    let db = Store::open(&root.0, 1024).unwrap();
    let lib = db.0.lock().unwrap();
    let item = lib.get("user", &id).unwrap();
    assert_eq!(lib.files(&item, 1).unwrap(), main);
    assert_eq!(fs::read_dir(lib.root.join(id)).unwrap().count(), main.len());
    assert_eq!(fs::read_dir(&lib.root).unwrap().count(), 1);
    assert_eq!(
        lib.db
            .query_row("SELECT count(*) FROM cleanup", [], |row| row
                .get::<_, usize>(0))
            .unwrap(),
        0
    );
}
