CREATE TABLE IF NOT EXISTS assistant_records (
  owner TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(owner,id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS capture_rules (
  owner TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(owner,id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS mcp_grants (
  owner TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(owner,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS mcp_client_locator ON mcp_grants(id) WHERE id <> 'native';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS model_budget (
  owner TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(owner,id)
);
