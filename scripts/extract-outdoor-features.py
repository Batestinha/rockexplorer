#!/usr/bin/env python3
"""Stream pinned Portugal OSM into independent outdoor DISPLAY features.

Development preparation uses pyosmium 4.1.1. Node locations are held in memory (flex_mem, about 1 GB for
Portugal, inside the stage's 3 GiB budget); no national feature collection is held in memory. The source
and output are hashed.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import os
import signal
import fcntl
from pathlib import Path
import sys
import sqlite3
import atexit

MAX_SOURCE_BYTES = 1024 * 1024 * 1024
MAX_FEATURE_BYTES = 2 * 1024 * 1024
MAX_OUTPUT_BYTES = 12 * 1024 * 1024 * 1024
LABEL_PAGE_BYTES = 64 * 1024
LABEL_CACHE_KIB = 256 * 1024

def sha256(path: Path, limit: int) -> tuple[str, int]:
    digest = hashlib.sha256(); size = 0
    with path.open("rb") as stream:
        while block := stream.read(1024 * 1024):
            size += len(block)
            if size > limit:
                raise ValueError("Input exceeds its size bound")
            digest.update(block)
    return digest.hexdigest(), size

def relevant(tags: dict[str, str]) -> bool:
    return any(key in tags for key in ("highway", "natural", "landuse", "water", "waterway", "wetland",
        "addr:housenumber", "addr:street", "aeroway", "route", "place", "building", "railway", "power", "man_made", "barrier", "boundary", "leisure", "amenity", "tourism", "shop", "historic"))

def label_family(tags):
    if tags.get("place"): return "settlement"
    if tags.get("natural")=="water" or tags.get("landuse")=="reservoir": return "water"
    if any(tags.get(k) for k in ("amenity","tourism","shop","historic")): return "poi"
    if tags.get("building") not in (None,"no"): return "building"
    return tags.get("natural") or tags.get("leisure") or tags.get("landuse") or "other"


def prepare_label_index(source, path):
    import osmium
    if path.exists(): raise ValueError("Refusing to replace a label index")
    connection=sqlite3.connect(path)
    # A rebuildable intermediate (11-10 stall: 8.7 GB written for ~2.4 GB of output): no journal, no syncs,
    # 64 KiB pages with a 256 MB cache so B-tree pages are not evicted and rewritten, temporary sorts in
    # memory, and each secondary index built once after its table is filled instead of during the inserts.
    connection.executescript(f"""PRAGMA page_size={LABEL_PAGE_BYTES}; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
      PRAGMA cache_size=-{LABEL_CACHE_KIB}; PRAGMA temp_store=MEMORY;
      CREATE TABLE relations(id INTEGER PRIMARY KEY,tags TEXT);
      CREATE TABLE members(way INTEGER,relation INTEGER,ordinal INTEGER,role TEXT,PRIMARY KEY(relation,ordinal));
      CREATE TABLE labels(id TEXT PRIMARY KEY,name TEXT,family TEXT,rank INTEGER,longitude REAL,latitude REAL,geometry TEXT);
      CREATE TABLE suppressed(id TEXT PRIMARY KEY);
    """)
    def cleanup():
        connection.close();path.unlink(missing_ok=True)
    atexit.register(cleanup)
    class Relations(osmium.SimpleHandler):
        count=0
        def relation(self, relation):
            tags={t.k:t.v for t in relation.tags}
            if not (tags.get("route") or tags.get("boundary")) or not (tags.get("name","").strip() or tags.get("name:pt","").strip() or tags.get("ref")):return
            # A relation's tags once, not once per member way: a boundary carries hundreds of name:xx tags
            # and thousands of members (on the 11-10 fixture this table alone was 108 MB).
            connection.execute("INSERT INTO relations VALUES(?,?)",(relation.id,json.dumps(tags)))
            for ordinal,member in enumerate(relation.members):
                if member.type!="w":continue
                self.count+=1
                if self.count>2_000_000:raise ValueError("Label relation membership exceeds its bound")
                connection.execute("INSERT INTO members VALUES(?,?,?,?)",(member.ref,relation.id,ordinal,member.role))
    Relations().apply_file(str(source))
    # The way pass looks members up by way: index them once, now that all are in.
    connection.execute("CREATE INDEX members_way ON members(way)")
    connection.commit()
    return connection


def index_label(connection, feature):
    from shapely.geometry import shape
    tags=feature["properties"];name=(tags.get("name","").strip() or tags.get("name:pt","").strip()).casefold()
    if not name or feature["geometry"]["type"] not in ("Point","Polygon","MultiPolygon"):return
    geometry=shape(feature["geometry"])
    if geometry.is_empty or not geometry.is_valid:return
    family=label_family(tags)
    if family=="other":return
    point=geometry.representative_point()
    # POI/area ownership precedes a same-named building or node, but two nearby
    # independent branches are never deduplicated merely by text or distance.
    rank=(0 if family=="poi" else 10)+(5 if geometry.geom_type=="Point" else 0)
    connection.execute("INSERT OR REPLACE INTO labels VALUES(?,?,?,?,?,?,?)",(feature["id"],name,family,rank,point.x,point.y,json.dumps(feature["geometry"])))


def suppress_labels(connection):
    """The labels a covering same-name area owns, decided from the finished label table. The feature pass that
    writes the output flags them as it goes, so the output is written once instead of rewritten."""
    from shapely.geometry import shape,Point
    from shapely.prepared import prep
    for identity,name,family,rank,raw in connection.execute("SELECT id,name,family,rank,geometry FROM labels WHERE geometry NOT LIKE '%\"Point\"%' ORDER BY rank,id"):
        polygon=shape(json.loads(raw));bounds=polygon.bounds;prepared=prep(polygon)
        families=("poi","building") if family in ("poi","building") else (family,)
        others=connection.execute("SELECT id,family,rank,longitude,latitude FROM labels WHERE name=? AND longitude>=? AND longitude<=? AND latitude>=? AND latitude<=? AND id<>? LIMIT 2001",(name,bounds[0],bounds[2],bounds[1],bounds[3],identity)).fetchall()
        if len(others)>2000:raise ValueError("Same-name label deduplication exceeds its bound")
        for other,other_family,other_rank,x,y in others:
            if other_family not in families or (rank,identity)>=(other_rank,other) or not prepared.covers(Point(x,y)):continue
            connection.execute("INSERT OR IGNORE INTO suppressed VALUES(?)",(other,))
    connection.commit()
    return {identity for (identity,) in connection.execute("SELECT id FROM suppressed")}

def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--source-url", required=True)
    parser.add_argument("--source-sha256", required=True)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--receipt", required=True, type=Path)
    parser.add_argument("--node-index", required=True, type=Path)
    parser.add_argument("--heavy-lock", type=Path,
                        help="SIGUSR1 yields the heavy-work lock; SIGUSR2 reacquires it and resumes")
    args = parser.parse_args()
    lock_fd = None
    if args.heavy_lock:
        lock_fd = os.open(args.heavy_lock, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        fcntl.flock(lock_fd, fcntl.LOCK_EX)
        paused, resume_requested = False, False
        def resume(_number, _frame):
            nonlocal resume_requested
            resume_requested = True
        def pause(_number, _frame):
            nonlocal paused, resume_requested
            if paused:
                return
            paused, resume_requested = True, False
            fcntl.flock(lock_fd, fcntl.LOCK_UN)
            print(json.dumps({"pid": os.getpid(), "heavyLock": "YIELDED"}), file=sys.stderr, flush=True)
            while not resume_requested:
                signal.pause()
            fcntl.flock(lock_fd, fcntl.LOCK_EX)
            paused = False
            print(json.dumps({"pid": os.getpid(), "heavyLock": "ACQUIRED"}), file=sys.stderr, flush=True)
        signal.signal(signal.SIGUSR1, pause)
        signal.signal(signal.SIGUSR2, resume)
        print(json.dumps({"pid": os.getpid(), "heavyLock": "ACQUIRED"}), file=sys.stderr, flush=True)
    source_hash, source_size = sha256(args.source, MAX_SOURCE_BYTES)
    if source_hash != args.source_sha256:
        raise ValueError("OSM source does not match its immutable receipt")
    if args.output.exists() or args.receipt.exists() or args.node_index.exists():
        raise ValueError("Refusing to replace an existing preparation artifact")
    import osmium
    reader = osmium.io.Reader(str(args.source)); header = reader.header()
    snapshot_at = header.get("osmosis_replication_timestamp"); reader.close()
    if not snapshot_at:
        raise ValueError("OSM source has no replication timestamp")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    label_index=prepare_label_index(args.source,args.output.with_name(args.output.name+".labels.sqlite"))
    factory = osmium.geom.GeoJSONFactory()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    # Two passes over the source (11-10: the old single pass wrote the output and then rewrote all of it to flag
    # suppressed labels). Pass 1 writes nothing: it fills the label table with exactly the features the output
    # would label. Suppression is decided from that table; pass 2 writes each feature once, already flagged.
    def feature_pass(output, suppressed):
        digest = hashlib.sha256(); total = 0; flagged = 0
        counts = {"points": 0, "lines": 0, "areas": 0, "invalidGeometry": 0, "oversizedGeometry": 0}
        class Handler(osmium.SimpleHandler):
            def emit(self, obj, kind: str, geometry_fn, overrides=None, identity=None) -> None:
                nonlocal total, flagged
                tags = overrides if overrides is not None else {tag.k: tag.v for tag in obj.tags}
                if not relevant(tags):
                    return
                try:
                    geometry = geometry_fn(obj)
                except (RuntimeError, ValueError):
                    counts["invalidGeometry"] += 1
                    return
                if len(geometry) > MAX_FEATURE_BYTES:
                    counts["oversizedGeometry"] += 1
                    return
                object_type = "node" if kind == "points" else "way" if kind == "lines" or obj.from_way() else "relation"
                object_id = obj.orig_id() if kind == "areas" else obj.id
                feature = {"type": "Feature", "id": f"osm:{object_type}:{object_id}:{'area' if kind == 'areas' else 'line' if kind == 'lines' else 'point'}",
                           "properties": {**tags, "@type": object_type, "@id": str(object_id)},
                           "geometry": json.loads(geometry)}
                if identity is not None:feature["id"]=identity
                if output is None:
                    index_label(label_index,feature)
                    return
                payload = (json.dumps(feature, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode()
                if len(payload) > MAX_FEATURE_BYTES:
                    counts["oversizedGeometry"] += 1
                    return
                if feature["id"] in suppressed:
                    feature["properties"]["@label_suppressed"] = True; flagged += 1
                    payload = (json.dumps(feature, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode()
                total += len(payload)
                if total > MAX_OUTPUT_BYTES:
                    raise ValueError("Geographic features exceed 12 GiB output bound")
                output.write(payload); digest.update(payload); counts[kind] += 1
                if sum(counts.values()) % 100000 == 0:
                    print(json.dumps({"features": sum(counts.values()), "bytes": total}), file=sys.stderr, flush=True)
            def node(self, node):
                self.emit(node, "points", factory.create_point)
            def way(self, way):
                original={tag.k:tag.v for tag in way.tags}
                for relation,ordinal,role,raw in label_index.execute("SELECT m.relation,m.ordinal,m.role,r.tags FROM members m JOIN relations r ON r.id=m.relation WHERE m.way=? ORDER BY m.relation,m.ordinal",(way.id,)):
                    tags=json.loads(raw)
                    relation_name=tags.get("name","").strip() or tags.get("name:pt","").strip()
                    way_name=original.get("name","").strip() or original.get("name:pt","").strip()
                    if relation_name and relation_name==way_name and tags.get("ref","")==original.get("ref",""):
                        if tags.get("boundary"):original["@label_suppressed"]=True
                        else:continue
                    tags.update({"@label_only":True,"@relation_members":f"way:{way.id}:{role}","@relation_id":str(relation)})
                    self.emit(way,"lines",factory.create_linestring,tags,f"osm:relation:{relation}:way:{way.id}:member:{ordinal}")
                # Polygon copies own area features. Keep lines for paths, waterways,
                # barriers and boundaries even when they form closed rings.
                if not any(key in way.tags for key in ("highway", "waterway", "railway", "power", "barrier", "boundary")) and way.is_closed():
                    return
                self.emit(way, "lines", factory.create_linestring, original)
            def area(self, area):
                tags={tag.k:tag.v for tag in area.tags}
                if area.from_way():
                    name=tags.get("name", "").strip() or tags.get("name:pt", "").strip()
                    for relation,raw in label_index.execute("SELECT m.relation,r.tags FROM members m JOIN relations r ON r.id=m.relation WHERE m.way=? ORDER BY m.relation",(area.orig_id(),)):
                        parent=json.loads(raw)
                        if parent.get("boundary") and name and name==(parent.get("name", "").strip() or parent.get("name:pt", "").strip()):
                            tags["@relation_id"]=str(relation);break
                self.emit(area, "areas", factory.create_multipolygon,tags)
        # Untagged ways may be members of named routes or boundaries. Keep their callbacks. Node locations
        # stay in memory: the on-disk sparse_file_array was rewritten and re-read under the stage's memory
        # limit (11-10: 3.8 GB read, 4.35 GB written in 21 min for a 428 MB PBF). --node-index is still refused if it
        # exists, so a stale index from an older attempt never stands in for this one.
        Handler().apply_file(str(args.source), locations=True, idx="flex_mem", filters=[])
        counts["suppressedLabels"] = flagged
        return counts, digest, total
    feature_pass(None, set())
    # Suppression looks labels up by name: index them once, after the label pass filled the table.
    label_index.execute("CREATE INDEX labels_name ON labels(name,family)")
    label_index.commit()
    suppressed = suppress_labels(label_index)
    with args.output.open("xb") as output:
        counts, digest, total = feature_pass(output, suppressed)
        output.flush(); os.fsync(output.fileno())
    receipt = {"schemaVersion": 1, "contract": "topomare.rockdev.outdoor-extraction.v1",
               "sourceUrl": args.source_url, "sourceSha256": source_hash, "sourceByteSize": source_size,
               "snapshotAt": snapshot_at, "license": "ODbL-1.0", "attribution": "© OpenStreetMap contributors",
               "featureSha256": digest.hexdigest(), "featureByteSize": total, "counts": counts,
               "implementationSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}
    args.receipt.write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(receipt, ensure_ascii=False))
    if lock_fd is not None:
        fcntl.flock(lock_fd, fcntl.LOCK_UN)
        os.close(lock_fd)

if __name__ == "__main__":
    main()
