BEGIN;
-- Approach evidence the owner issued to the producer (rocksuite.approach-evidence.v2). Intake verifies every
-- delivered PATH_SEGMENT's Valhalla comparison against these rows; shards are recorded by pinned identity.
CREATE TABLE climbing.approach_evidence_receipts (
 proof_sha256 text PRIMARY KEY CHECK(proof_sha256 ~ '^[a-f0-9]{64}$'),
 source_id uuid NOT NULL,
 request jsonb NOT NULL,
 coverage text CHECK(coverage IN ('INSIDE','OUTSIDE')),
 graph_sha256 text CHECK(graph_sha256 ~ '^[a-f0-9]{64}$'),
 trace jsonb,
 route jsonb,
 authored_sections jsonb NOT NULL,
 network jsonb,
 issued_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 referenced_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(CASE coverage WHEN 'INSIDE' THEN graph_sha256 IS NOT NULL ELSE graph_sha256 IS NULL END),
 CHECK(trace IS NULL OR route IS NULL)
);
-- Bounded retention of unreferenced proofs (30 days); referenced proofs are delivery evidence and kept.
CREATE INDEX approach_evidence_unreferenced ON climbing.approach_evidence_receipts(issued_at) WHERE referenced_by IS NULL;
INSERT INTO climbing.migrations(version) VALUES(24);
COMMIT;
