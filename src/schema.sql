PRAGMA synchronous=FULL;
PRAGMA secure_delete=ON;
CREATE TABLE IF NOT EXISTS mockups (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    document TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS by_owner ON mockups(owner);
CREATE TABLE IF NOT EXISTS receipts (
    owner TEXT NOT NULL,
    request_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    result TEXT NOT NULL,
    PRIMARY KEY(owner, request_id)
);
CREATE TABLE IF NOT EXISTS cleanup (id TEXT PRIMARY KEY);
