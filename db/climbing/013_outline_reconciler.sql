BEGIN;
-- Displayed outlines are calculated from the whole hierarchy (members' Voronoi cells, children clipped to
-- parents), so one moved boulder can reshape places it does not belong to. Writers used to bump every container
-- of the affected families inside their own transaction: ~900 revision-only rewrites per delivery (2026-11-09).
-- Now a writer only records that outlines may have moved; the outline reconciler recomputes them outside the
-- write lock and gives a revision only to the records whose displayed shape really changed.
CREATE TABLE climbing.outline_dirty (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mutation_id uuid NOT NULL,
  marked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- The shape each record was last published with, per reconciled audience scope: a container's outline and
-- label point (GeoJSON), or a rough boulder's drawn position (footprint null). It changes only together with the
-- revision that publishes it, in the same transaction. shape_sha256 is the hash of the shape last computed: equal
-- means unchanged; different is then compared with the published shape within a tolerance of about 1 cm.
CREATE TABLE climbing.outline_shapes (
  scope text NOT NULL,
  record_id text NOT NULL REFERENCES climbing.records(id),
  shape_sha256 text NOT NULL CHECK(shape_sha256 ~ '^[0-9a-f]{64}$'),
  point jsonb,
  footprint jsonb,
  PRIMARY KEY(scope,record_id)
);
-- One row per reconciled scope once its shapes are seeded: the change sequence its last snapshot covered.
CREATE TABLE climbing.outline_watermarks (
  scope text PRIMARY KEY,
  sequence bigint NOT NULL,
  reconciled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN
  GRANT SELECT,INSERT,DELETE ON climbing.outline_dirty TO climbing_runtime;
  GRANT USAGE,SELECT ON SEQUENCE climbing.outline_dirty_id_seq TO climbing_runtime;
  GRANT SELECT,INSERT,UPDATE,DELETE ON climbing.outline_shapes,climbing.outline_watermarks TO climbing_runtime;
 END IF;
END $$;
INSERT INTO climbing.migrations(version) VALUES(13);
COMMIT;
