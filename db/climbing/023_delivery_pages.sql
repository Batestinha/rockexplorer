BEGIN;
CREATE TABLE climbing.delivery_page_sets (
 id uuid PRIMARY KEY, payload_sha256 text NOT NULL, wire_sha256 text NOT NULL,
 page_count integer NOT NULL CHECK(page_count BETWEEN 1 AND 256), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE climbing.delivery_pages (
 id uuid NOT NULL REFERENCES climbing.delivery_page_sets(id) ON DELETE CASCADE,
 ordinal integer NOT NULL CHECK(ordinal BETWEEN 0 AND 255), sha256 text NOT NULL,
 bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 262144),PRIMARY KEY(id,ordinal)
);
INSERT INTO climbing.migrations(version) VALUES(23);
COMMIT;
