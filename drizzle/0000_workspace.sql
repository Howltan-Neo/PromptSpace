CREATE TABLE IF NOT EXISTS workspace (
  owner TEXT PRIMARY KEY, rev INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS mutation_guard (
  id TEXT PRIMARY KEY, valid INTEGER NOT NULL CHECK (valid = 1)
);

CREATE TABLE IF NOT EXISTS assets (
  owner TEXT NOT NULL, id TEXT NOT NULL, version_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','archived','trash')),
  data TEXT NOT NULL, PRIMARY KEY(owner,id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS assets_status ON assets(owner,status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS versions (
  owner TEXT NOT NULL, id TEXT NOT NULL, asset_id TEXT NOT NULL,
  n INTEGER NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(owner,id), UNIQUE(owner,asset_id,n),
  FOREIGN KEY(owner,asset_id) REFERENCES assets(owner,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS collections (
  owner TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sources (
  owner TEXT NOT NULL, id TEXT NOT NULL, canonical_url TEXT, data TEXT NOT NULL,
  PRIMARY KEY(owner,id), UNIQUE(owner,canonical_url)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS source_snapshots (
  owner TEXT NOT NULL, id TEXT NOT NULL, source_id TEXT NOT NULL, hash TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(owner,id), UNIQUE(owner,source_id,hash),
  FOREIGN KEY(owner,source_id) REFERENCES sources(owner,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS files (
  owner TEXT NOT NULL, id TEXT NOT NULL, source_id TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(owner,id), FOREIGN KEY(owner,source_id) REFERENCES sources(owner,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS jobs (
  owner TEXT NOT NULL, id TEXT NOT NULL, source_id TEXT NOT NULL, state TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(owner,id), FOREIGN KEY(owner,source_id) REFERENCES sources(owner,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS jobs_state ON jobs(owner,state);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS proposals (
  owner TEXT NOT NULL, id TEXT NOT NULL, source_id TEXT, status TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(owner,id), FOREIGN KEY(owner,source_id) REFERENCES sources(owner,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS proposals_status ON proposals(owner,status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS embeddings (
  owner TEXT NOT NULL, id TEXT NOT NULL, version_id TEXT NOT NULL, model TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(owner,id), FOREIGN KEY(owner,id) REFERENCES assets(owner,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS compositions (
  owner TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS runs (
  owner TEXT NOT NULL, id TEXT NOT NULL, asset_id TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(owner,id), FOREIGN KEY(owner,asset_id) REFERENCES assets(owner,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS usage (
  owner TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS audit (
  owner TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS settings (
  owner TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,id)
);
