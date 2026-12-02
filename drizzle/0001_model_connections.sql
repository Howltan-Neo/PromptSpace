CREATE TABLE IF NOT EXISTS model_connections (
  owner TEXT PRIMARY KEY,
  iv TEXT NOT NULL,
  ciphertext TEXT NOT NULL
);
