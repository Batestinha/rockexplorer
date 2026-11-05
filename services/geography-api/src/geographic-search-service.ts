import { createHash } from "node:crypto";
import {
  canonicalJson, normalizeSearchText, normalizeSearchQuery, GeographicOfflineRequestSchema,
  
  
  type GeographicSearchQuery,
  type GeographicSearchResult,
} from "@topomare/geography-contracts";
import { geographicSearchEntry, geographicEntryFields as entryFields, loadGeographicSnapshot as activeSnapshot, loadGeographicRegion,
  type GeographicEntryRow as EntryRow } from "@topomare/geography-map-delivery";
import type { DatabasePool } from "./database.js";

export class GeographicSearchError extends Error {
  constructor(readonly code: "search_unavailable" | "invalid_cursor" | "search_extent_too_large", message: string) {
    super(message); this.name = "GeographicSearchError";
  }
}

function cursorScope(query: GeographicSearchQuery): string {
  return createHash("sha256").update(canonicalJson({ q: normalizeSearchQuery(query.q),
    longitude: query.longitude ?? null, latitude: query.latitude ?? null })).digest("hex");
}
function readCursor(cursor: string | undefined, snapshotId: string, scope: string): { featureId: string; rank: number } | null {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as Record<string, unknown>;
    if (Object.keys(value).sort().join(",") !== "featureId,rank,scope,snapshotId" || value.snapshotId !== snapshotId ||
        value.scope !== scope || typeof value.featureId !== "string" || !value.featureId || value.featureId.length > 255 ||
        typeof value.rank !== "number" || !Number.isFinite(value.rank) || value.rank < 0 || value.rank > 121_001_000) throw new Error();
    return { featureId: value.featureId, rank: value.rank };
  } catch { throw new GeographicSearchError("invalid_cursor", "The geographic search source or query changed. Refresh the results."); }
}

/** Called within the API's rockexplorer.view authorization boundary; the Rockdev branch retains domain authorization. */
export class GeographicSearchService {
  constructor(private readonly pool:DatabasePool) {}

  async geographic(query: GeographicSearchQuery): Promise<GeographicSearchResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await client.query("SET LOCAL statement_timeout='5s'");
      await client.query("SET LOCAL pg_trgm.word_similarity_threshold='0.5'");
      const snapshot = await activeSnapshot(client), scope = cursorScope(query);
      const cursor = readCursor(query.geographicCursor, snapshot.snapshotId, scope), q = normalizeSearchQuery(query.q);
      const literal = Boolean(q && !normalizeSearchText(query.q));
      // A symbol-only literal has no indexable trigrams. Keep its national
      // scan bounded while allowing it to finish under normal concurrent load.
      if (literal) await client.query("SET LOCAL statement_timeout='10s'");
      if (cursor) {
        const exists = await client.query("SELECT 1 FROM rockexplorer.geographic_search_entries WHERE snapshot_id=$1 AND feature_id=$2", [snapshot.snapshotId, cursor.featureId]);
        if (!exists.rowCount) throw new GeographicSearchError("invalid_cursor", "The geographic results changed. Refresh the search.");
      }
      if (!q) {
        await client.query("COMMIT");
        return { state: "READY", entries: [], nextCursor: null, message: null, snapshot,
          coverage: snapshot.territories.length === 3 ? "PORTUGAL" : "UNAVAILABLE" };
      }
      // The cursor carries the previous score, so PostgreSQL can perform a
      // bounded top-N sort instead of materializing every wide matching row.
      const rows = await client.query<EntryRow & { rank: number }>(`WITH matched AS (
        SELECT *, CASE WHEN $2='' THEN 1 WHEN $7::boolean THEN 85 WHEN normalized_name=$2 THEN 120
          WHEN search_text LIKE '%'||$2||'%' AND $2=ANY(ARRAY(SELECT rockexplorer.normalize_search_text(alias) FROM unnest(aliases) alias)) THEN 115
          WHEN normalized_name LIKE $2||'%' THEN 95 WHEN search_text LIKE '%'||$2||'%' THEN 85
          ELSE 40+greatest(similarity(normalized_name,$2),word_similarity($2,search_text))*30 END AS text_score
        FROM rockexplorer.geographic_search_entries WHERE snapshot_id=$1 AND
          (CASE WHEN $7::boolean THEN
            (strpos(name||chr(10)||array_to_string(aliases,chr(10)),$2)>0 OR
              (NOT (name||chr(10)||array_to_string(aliases,chr(10))) IS NFKC NORMALIZED AND
                strpos(normalize(name||chr(10)||array_to_string(aliases,chr(10)),NFKC),$2)>0)) AND
            (strpos(lower(normalize(name,NFKC)),$2)>0 OR
              EXISTS(SELECT 1 FROM unnest(aliases) alias WHERE strpos(lower(normalize(alias,NFKC)),$2)>0))
            ELSE $2='' OR search_text LIKE '%'||$2||'%' OR (length($2)>=4 AND search_text %> $2) END)
      ), ranked AS (
        SELECT feature_id, text_score*1000000+importance*1000-CASE WHEN $4::double precision IS NULL THEN 0
          ELSE least(ST_DistanceSphere(location,ST_SetSRID(ST_MakePoint($4,$5),4326)),1000000)/1000000 END AS rank
        FROM matched
      ), page AS MATERIALIZED (
        SELECT feature_id,rank FROM ranked
        WHERE $3::double precision IS NULL OR rank<$3 OR (rank=$3 AND feature_id>$8)
        ORDER BY rank DESC,feature_id LIMIT $6
      )
      SELECT ${entryFields},page.rank FROM page
      JOIN rockexplorer.geographic_search_entries USING(feature_id)
      WHERE snapshot_id=$1 ORDER BY page.rank DESC,feature_id`, [snapshot.snapshotId, q, cursor?.rank ?? null,
        query.longitude ?? null, query.latitude ?? null, query.limit + 1, literal, cursor?.featureId ?? null]);
      const entries = rows.rows.slice(0, query.limit).map(geographicSearchEntry);
      const nextCursor = rows.rows.length > query.limit
        ? Buffer.from(JSON.stringify({ snapshotId: snapshot.snapshotId, scope, featureId: entries.at(-1)!.featureId,
          rank: Number(rows.rows[query.limit-1]!.rank) })).toString("base64url") : null;
      await client.query("COMMIT");
      return { state: "READY", entries, nextCursor, message: null, snapshot,
        coverage: snapshot.territories.length === 3 ? "PORTUGAL" : "UNAVAILABLE" };
    } catch (error) { await client.query("ROLLBACK").catch(() => undefined); throw error; }
    finally { client.release(); }
  }

  /** The nearest place of these categories on a general map, to name a place nobody named. */
  async nameNear(longitude: number, latitude: number, categories: readonly string[], metres: number): Promise<string | null> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await client.query("SET LOCAL statement_timeout='5s'");
      const snapshot = await activeSnapshot(client);
      const row = (await client.query<{ name: string }>(`SELECT name FROM rockexplorer.geographic_search_entries
        WHERE snapshot_id=$1 AND category=ANY($2::text[])
          AND location && ST_MakeEnvelope($3::float8-$5::float8/(111320*cos(radians($4::float8))),$4::float8-$5::float8/110540,$3::float8+$5::float8/(111320*cos(radians($4::float8))),$4::float8+$5::float8/110540,4326)
          AND ST_DWithin(location::geography,ST_SetSRID(ST_Point($3,$4),4326)::geography,$5)
        ORDER BY ST_Distance(location::geography,ST_SetSRID(ST_Point($3,$4),4326)::geography),feature_id LIMIT 1`,
        [snapshot.snapshotId, [...categories], longitude, latitude, metres])).rows[0];
      await client.query("COMMIT");
      return row?.name ?? null;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }

  async offlineRegion(_actorUserId: string, rawBounds: unknown) {
    const bounds = GeographicOfflineRequestSchema.parse(rawBounds), client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await client.query("SET LOCAL statement_timeout='10s'");
      const snapshot = await activeSnapshot(client);
      const region = await loadGeographicRegion(client, bounds, snapshot);
      await client.query("COMMIT"); return region;
    } catch (error) { await client.query("ROLLBACK").catch(() => undefined); throw error; }
    finally { client.release(); }
  }
}
