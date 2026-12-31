"""Resolve a physical parent witness against retained signed index receipts.

Only the release operator installs receipt pins. No packet may nominate a path,
a past grant or a substitute source. Called by both projection and signing.
"""
import hashlib
import json
from pathlib import Path
import re
from uuid import UUID

RECEIPTS = Path('/var/lib/topomare/release-receipts')


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def book_page(entry, summary, original):
    # Release-time only. Reproduce the original compiler's commitment to the
    # entire observation. The key alone (or its section number) proves no page.
    data = json.dumps([summary, original], ensure_ascii=False, sort_keys=True,
                      separators=(',', ':'), allow_nan=False).encode()
    if sha(data) != entry['evidence'] or original.get('sha256') != entry['sha256']:
        return None
    prefix = 'book-' + entry['sha256'] + '/'
    key = entry['key']
    if not key.startswith(prefix) or summary.get('key') != key:
        return None
    item = key[len(prefix):]
    obs = original.get('reading', {}).get('observations', {}).get(item)
    if not isinstance(obs, dict):
        return None
    match = re.fullmatch(r'PDF p\. ([1-9][0-9]{0,5})', obs.get('detail') or '')
    if not match or not re.fullmatch(r'P' + match[1] + r'\.[0-9]+', obs.get('page') or ''):
        return None
    if item.rsplit('/', 1)[-1] != obs['page']:
        return None
    return int(match[1])


def read_packet(pin):
    legacy = pin.get('format') == 'book-inventory-v1'
    folder = RECEIPTS / pin['directory'] / ('proof' if legacy else 'packet')
    require(folder.resolve() == folder and folder.is_relative_to(RECEIPTS),
            'Invalid retained index directory')

    def load(name, key):
        path = folder / name
        require(not path.is_symlink() and path.is_file() and path.stat().st_size <= 16 * 1024**2,
                'Missing or oversized retained index')
        data = path.read_bytes()
        require(sha(data) == pin[key], 'Changed retained index ' + name)
        return json.loads(data)

    draft = load('draft.json', 'manifest')
    require(draft['contract'] == 'rocksuite.reviewed-guide-index.v1' and
            draft['recordsSha256'] == pin['records'] and
            ('reader' not in draft if legacy else draft.get('reader') == 'atlas-listings-v2'),
            'Unverified index format or records binding')
    records = load('records.json', 'records')
    listings = {row['id']: row for row in draft['climbs']}
    claims = {row['id']: row['contribution'] for row in records}
    require(len(listings) == len(draft['climbs']) and len(claims) == len(records),
            'Ambiguous index identities')
    if legacy:
        # Page attestations are part of the operator-pinned manifest. Never
        # substitute a user-provided page or synthesize one from a listing ID.
        pages = pin['bookPages']
        for rid, entry in tuple(listings.items()):
            page = pages.get(entry['evidence'])
            if type(page) is not int or not 1 <= page <= 999999 or 'page' in entry:
                del listings[rid]
                continue
            listings[rid] = dict(entry, page=entry['sha256'][:16] + '-' + str(page))
    return draft['idempotencyKey'], listings, claims


def history(query, heads):
    require(1 <= len(heads) <= 128 and all(str(UUID(k)) == k for k in heads),
            'Use 1–128 canonical witness IDs')
    ids = ','.join("'" + k + "'" for k in heads)
    # Match the immutable service CREATE, current public head and complete
    # unchanged contribution. Stage-only corrections remain on the owner.
    rows = query("""SELECT coalesce(json_agg(json_build_object(
        'id',r.id,'revision',r.revision,'mutation',c.mutation_id,
        'decision',c.decision_id,'claim',c.state#>'{contributions,0}')),'[]')
      FROM climbing.records r JOIN climbing.changes c ON c.record_id=r.id AND c.revision=1
      WHERE r.id IN (""" + ids + """) AND c.actor='service:rockingest' AND c.operation='CREATE'
        AND r.state#>>'{record,visibility}'='PUBLIC' AND r.state#>>'{record,stage}'<>'ARCHIVED'
        AND c.state->>'createdByHuman'='false' AND r.state->>'createdByHuman'='false'
        AND jsonb_array_length(c.state->'contributions')=1
        AND c.state->'contributions'=r.state->'contributions'
        AND r.state#>'{record,sources}'=c.state#>'{contributions,0,fields,sources}'
        AND r.state#>>'{record,parentId}'=c.state#>>'{contributions,0,fields,parentId}'
        AND r.state#>'{record,climb}'=c.state#>'{contributions,0,fields,climb}'
        AND r.state#>>'{record,climb,ownership}'='SECTOR'""")
    require(len(rows) == len(heads) and {x['id']: x['revision'] for x in rows} == heads,
            'Missing, stale or changed direct index witness')
    return rows


def resolve(rows, pins, original, source_id):
    require(re.fullmatch('[a-f0-9]{64}', original) and str(UUID(source_id)) == source_id,
            'Invalid original or source')
    cache, result = {}, {}
    for row in rows:
        rid, mutation = row['id'], row['mutation']
        pin = pins.get(mutation)
        require(pin and sha((row['decision'] + '\n').encode()) == pin['decisionSha256'],
                'Missing retained signed index or wrong CREATE grant for ' + rid)
        if mutation not in cache:
            require(len(cache) < 8, 'Too many distinct retained indexes in one inspection')
            cache[mutation] = read_packet(pin)
        key, listings, claims = cache[mutation]
        entry, claim = listings.get(rid), claims.get(rid)
        require(key == mutation and entry and claim and claim['key'] == 'guide_index:' + rid and
                row['claim']['key'] == claim['key'] and row['claim']['revision'] == claim['revision'] == 1 and
                row['claim']['withdrawn'] is False and claim['withdrawn'] is False and
                not row['claim'].get('markedReview') and not row['claim'].get('unverified') and
                row['claim']['claimIds'] == claim['claimIds'] == [entry['evidence']],
                'Changed guide index claim for ' + rid)
        fields = claim['fields']
        sources = fields['sources']
        require(len(sources) == 1 and sources == row['claim']['fields']['sources'] and
                sources[0]['kind'] == 'file' and not sources[0].get('url') and
                sources[0]['sourceId'] == source_id and sources[0]['guide'] == entry['book'] and
                entry['sha256'] == original and not entry.get('url') and not entry.get('rock') and
                entry['page'].startswith(original[:16] + '-') and
                entry['kind'] in ('PROBLEM', 'ROUTE') and entry['kind'] == fields['kind'] == row['claim']['fields']['kind'] and
                entry['sector'] == fields['parentId'] == row['claim']['fields']['parentId'],
                'Original, source, type or sector differs from signed index for ' + rid)
        result[rid] = dict(original=original, sourceId=source_id, guide=entry['book'], sectorId=entry['sector'],
                           page=entry['page'], beforeEvidence=entry['evidence'], manifest=pin['manifest'])
    return result


def verify(packet, query, pins):
    members = [m for e in packet['edits'] for m in e['value']['members']]
    heads = {m['id']: m['revision'] for m in members}
    require(len(heads) == len(members), 'Duplicate formation witnesses')
    found = resolve(history(query, heads), pins, packet['original'], packet['sourceId'])
    for member in members:
        evidence = found[member['id']]
        require(evidence['guide'] == packet['guide'] and evidence['sectorId'] == packet['plan']['sectorId']
                and evidence['beforeEvidence'] == member['beforeEvidence'],
                'Formation witness differs from retained signed listing')
