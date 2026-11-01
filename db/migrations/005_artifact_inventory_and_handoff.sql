CREATE TABLE rockexplorer.artifact_inventory (
  kind text NOT NULL CHECK (kind IN ('ARCHIVE','GLOBAL_ARCHIVE','ARTIFACT','NAVIGATION')),
  key text NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(kind,key)
);
CREATE INDEX artifact_inventory_sha256 ON rockexplorer.artifact_inventory(sha256);
CREATE TABLE rockexplorer.quota_handoffs (
  id uuid PRIMARY KEY, producer text NOT NULL CHECK(producer IN ('rockdb','rockdev')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'), body jsonb NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE rockexplorer.quota_handoff_watermarks (
  producer text NOT NULL, provider text NOT NULL, day date NOT NULL,
  requests bigint NOT NULL CHECK(requests >= 0), PRIMARY KEY(producer,provider,day)
);
CREATE OR REPLACE FUNCTION rockexplorer.reject_identity_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Published identity is immutable'; END;
$$;
CREATE TRIGGER artifact_inventory_immutable BEFORE UPDATE OR DELETE ON rockexplorer.artifact_inventory FOR EACH ROW EXECUTE FUNCTION rockexplorer.reject_identity_change();
CREATE TRIGGER quota_handoffs_immutable BEFORE UPDATE OR DELETE ON rockexplorer.quota_handoffs FOR EACH ROW EXECUTE FUNCTION rockexplorer.reject_identity_change();
