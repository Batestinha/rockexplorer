BEGIN;
CREATE SCHEMA IF NOT EXISTS climbing;

CREATE TABLE climbing.records (
  id text PRIMARY KEY CHECK(length(id) BETWEEN 1 AND 512),
  revision bigint NOT NULL CHECK(revision > 0),
  state jsonb NOT NULL CHECK(jsonb_typeof(state)='object'),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(state#>>'{record,id}'=id),
  CHECK((state#>>'{record,revision}')::bigint=revision)
);
CREATE INDEX records_parent ON climbing.records((state#>>'{record,parentId}'));
CREATE INDEX records_kind_visibility ON climbing.records((state#>>'{record,kind}'),(state#>>'{record,visibility}'));

-- Every alias points directly to its permanent surviving identity. An alias is
-- never reassigned to a different physical record by an import or publication.
CREATE TABLE climbing.aliases (
  alias text PRIMARY KEY CHECK(length(alias) BETWEEN 1 AND 512),
  record_id text NOT NULL REFERENCES climbing.records(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX aliases_record ON climbing.aliases(record_id);

CREATE TABLE climbing.changes (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  record_id text NOT NULL REFERENCES climbing.records(id),
  revision bigint NOT NULL,
  operation text NOT NULL CHECK(operation IN ('CREATE','CONTRIBUTE','EDIT','MERGE')),
  actor text NOT NULL,
  decision_id text NOT NULL,
  mutation_id uuid NOT NULL,
  state jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(record_id,revision)
);
CREATE TABLE climbing.mutations (
  actor text NOT NULL,
  mutation_id uuid NOT NULL,
  request_sha256 text NOT NULL CHECK(request_sha256 ~ '^[0-9a-f]{64}$'),
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(actor,mutation_id)
);

CREATE FUNCTION climbing.immutable_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Climbing history is immutable'; END $$;
CREATE TRIGGER changes_immutable BEFORE UPDATE OR DELETE ON climbing.changes
  FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER changes_no_truncate BEFORE TRUNCATE ON climbing.changes
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER mutations_immutable BEFORE UPDATE OR DELETE ON climbing.mutations
  FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER mutations_no_truncate BEFORE TRUNCATE ON climbing.mutations
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();

CREATE TABLE climbing.migrations (version integer PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT clock_timestamp());
INSERT INTO climbing.migrations(version) VALUES(1);
COMMIT;
