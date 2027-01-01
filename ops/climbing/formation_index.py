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


def read_inventory(pin):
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
    return draft['idempotencyKey'], listings, claims


def read_packet(pin):
    key, listings, claims = read_inventory(pin)
    if pin.get('format') == 'book-inventory-v1':
        # Page attestations are part of the operator-pinned manifest. Never
        # substitute a user-provided page or synthesize one from a listing ID.
        pages = pin['bookPages']
        for rid, entry in tuple(listings.items()):
            page = pages.get(entry['evidence'])
            if type(page) is not int or not 1 <= page <= 999999 or 'page' in entry:
                del listings[rid]
                continue
            listings[rid] = dict(entry, page=entry['sha256'][:16] + '-' + str(page))
    return key, listings, claims


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'),
                      allow_nan=False).encode()


def grade_packets(query, rows):
    # Fetch each committed packet once even for a batch of witnesses from
    # the same amendment. Never follow a packet or path supplied by a caller.
    ids = {step['mutation'] for row in rows for step in (row.get('changes') or [])
           if step['revision'] > 1 and step['actor'] == 'service:rockingest'}
    require(len(ids) <= 128 and all(str(UUID(k)) == k for k in ids), 'Invalid grade mutation set')
    packets = {}
    keys = sorted(ids)
    for start in range(0, len(keys), 8):
        batch = ','.join("'" + k + "'" for k in keys[start:start + 8])
        for item in query("""SELECT coalesce(json_agg(json_build_object(
            'id',mutation_id,'digest',request_sha256,'grant',request->'grant','packet',request->'p')),'[]')
          FROM climbing.mutations WHERE actor='service:rockingest' AND mutation_id IN (""" + batch + """)
            AND response->'complete'='true'::jsonb AND response->>'payloadSha256'=request_sha256
            AND response->>'id'=mutation_id::text AND response->'actions'=request#>'{p,plan,actions}'"""):
            packet = item['packet']
            require(isinstance(packet, dict) and sha(canonical(packet)) == item['digest'],
                    'Grade packet differs from the committed manifest')
            packets[item['id']] = item
    require(set(packets) == ids, 'Missing completed grade mutation')
    return packets


def append_readings(state, step, item, original, source, guide):
    p, grant = item['packet'], item['grant']
    r, claim = state['record'], state['contributions'][0]
    plan = p['plan']
    require(p['contract'] == 'rockingest.guide-revision.v1' and p['operation'] == 'AMEND'
            and p['request'] == step['mutation'] == grant['request'] and grant['id'] == step['decision']
            and grant['contract'] == 'platform.guide-revision.v1' and grant['kind'] == 'SERVICE'
            and grant['operation'] == 'AMEND' and grant['destination'] == 'rockdb'
            and grant['manifest'] == item['digest'] and grant['importer'] == p['importer']
            and grant['scope'] == p['scope'] and grant['actions'] == len(plan['actions']) == len(p['edits'])
            and grant['original'] == p['original'] == original and p['sourceId'] == source and p['guide'] == guide
            and plan['subject'] == 'climbing' and plan['sectorId'] == grant['sector'] == r['parentId'],
            'Unbound grade amendment')
    matches = [(a, e) for a, e in zip(plan['actions'], p['edits']) if a['recordId'] == r['id']]
    require(len(matches) == 1, 'Expected one grade action for the witness')
    action, edit = matches[0]
    evidence = edit['assessment']
    require(action['revision'] == r['revision'] and action['finding'] == edit['finding']
            and action['decision'] in ('enrich', 'correct')
            and edit['field'] == {'ROUTE': 'ropedFacts', 'PROBLEM': 'boulderGrades'}.get(r['kind'])
            and set(edit['value']) == {'gradeReadings'} and re.fullmatch('[a-f0-9]{64}', evidence)
            and evidence not in claim['claimIds'], 'Expected fresh grade evidence only')
    info = claim['fields'].get('information', {})
    old = info.get('gradeReadings', [])
    added = edit['value']['gradeReadings']
    require(isinstance(added, list) and added and
            all(x['sourceId'] == source and x['evidenceIds'] == [evidence] for x in added)
            and len({x['id'] for x in old + added}) == len(old) + len(added),
            'Changed or replaced grade reading')
    updated = dict(info, schemaVersion=1, gradeReadings=old + added)
    revised = dict(claim, fields=dict(claim['fields'], information=updated),
                   revision=claim['revision'] + 1, claimIds=claim['claimIds'] + [evidence])
    return dict(state, record=dict(r, revision=r['revision'] + 1, information=updated),
                contributions=[revised])


def check_changes(row, original, source, guide):
    # Reconstruct the *entire* allowed transition, including owner state.
    # No field mask can silently discard a protected or subsequently reverted edit.
    steps = row['changes']
    require(len(steps) == row['revision'] and steps[0]['revision'] == 1, 'Incomplete witness history')
    state = steps[0]['state']
    require(set(state) == {'record', 'contributions', 'corrections', 'createdByHuman'}
            and state['createdByHuman'] is False and not state['corrections']
            and not state['record'].get('review') and state['record']['visibility'] == 'PUBLIC'
            and state['record']['stage'] != 'ARCHIVED' and state['record']['id'] == row['id']
            and state['record']['revision'] == 1 and state['contributions'] == [row['claim']],
            'Protected original witness')
    for revision, step in enumerate(steps[1:], 2):
        require(step['revision'] == revision and step['operation'] == 'EDIT', 'Broken witness lineage')
        if step['actor'] == 'service:rockexplorer:guide-stage':
            stage = step['state']['record']['stage']
            require(step['machineStage'] is True and stage != 'ARCHIVED', 'Unverified stage change')
            state = dict(state, record=dict(state['record'], stage=stage, revision=revision),
                         corrections={'stage': stage})
        else:
            require(step['actor'] == 'service:rockingest', 'Protected witness change')
            state = append_readings(state, step, row['packets'][step['mutation']], original, source, guide)
        require(canonical(state) == canonical(step['state']), 'Unexpected witness change')


def history(query, heads):
    require(1 <= len(heads) <= 128 and all(str(UUID(k)) == k for k in heads),
            'Use 1–128 canonical witness IDs')
    ids = ','.join("'" + k + "'" for k in heads)
    # Keep the original contribution for resolution against immutable CREATE.
    # Only expand history when a contribution changed, including a reversion.
    rows = query("""SELECT coalesce(json_agg(json_build_object(
        'id',r.id,'revision',r.revision,'mutation',c.mutation_id,
        'decision',c.decision_id,'claim',c.state#>'{contributions,0}',
        'changes',CASE WHEN c.state->'contributions'=r.state->'contributions'
          AND NOT EXISTS (SELECT FROM climbing.changes x WHERE x.record_id=r.id
            AND x.revision BETWEEN 2 AND r.revision-1
            AND x.state->'contributions' IS DISTINCT FROM c.state->'contributions') THEN NULL
          ELSE coalesce((SELECT json_agg(json_build_object('revision',h.revision,'actor',h.actor,
            'operation',h.operation,'state',h.state,'decision',h.decision_id,'mutation',h.mutation_id,
            'machineStage',m.request->>'operation'='GUIDE_STAGE'
              AND m.request->>'mutation'=h.mutation_id::text
              AND m.request->>'planHash' ~ '^[0-9a-f]{64}$'
              AND h.decision_id='guide-stage:'||(m.request->>'planHash')) ORDER BY h.revision)
            FROM climbing.changes h LEFT JOIN climbing.mutations m
              ON h.actor='service:rockexplorer:guide-stage' AND m.actor=h.actor AND m.mutation_id=h.mutation_id
            WHERE h.record_id=r.id AND h.revision BETWEEN 1 AND least(r.revision,128)
              AND (h.revision<>r.revision OR h.state=r.state)), '[]'::json) END)),'[]')
      FROM climbing.records r JOIN climbing.changes c ON c.record_id=r.id AND c.revision=1
      WHERE r.id IN (""" + ids + """) AND c.actor='service:rockingest' AND c.operation='CREATE'
        AND r.state#>>'{record,visibility}'='PUBLIC' AND r.state#>>'{record,stage}'<>'ARCHIVED'
        AND c.state->>'createdByHuman'='false' AND r.state->>'createdByHuman'='false'
        AND jsonb_array_length(c.state->'contributions')=1
        AND r.state#>'{record,sources}'=c.state#>'{contributions,0,fields,sources}'
        AND r.state#>>'{record,parentId}'=c.state#>>'{contributions,0,fields,parentId}'
        AND r.state#>'{record,climb}'=c.state#>'{contributions,0,fields,climb}'
        AND r.state#>>'{record,climb,ownership}'='SECTOR'""")
    require(len(rows) == len(heads) and {x['id']: x['revision'] for x in rows} == heads,
            'Missing, stale or changed direct index witness')
    packets = grade_packets(query, rows)
    for row in rows:
        if row.get('changes') is not None:
            row['packets'] = packets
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
        if row.get('changes') is not None:
            check_changes(row, original, source_id, entry['book'])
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


def retired_positions(packet, pairs, query, pins, sql):
    """Match private owner evidence to the exact signed CREATE. No page inference."""
    require(1 <= len(pairs) <= 128, 'Invalid retirement set')

    def literals(keys):
        require(all(str(UUID(k)) == k for k in keys), 'Expected canonical retirement UUIDs')
        return 'ARRAY[' + ','.join("'" + k + "'" for k in keys) + ']'

    children = [v['child']['id'] for v in pairs.values()]
    require(len(set(children)) == len(children), 'Repeated retirement witness')
    statement = sql.replace('$1', literals(pairs)).replace('$2', literals(children))
    rows = query("SELECT coalesce(json_agg(h),'[]') FROM (" + statement + ") h")
    require(len(rows) == len(pairs) and {r['holder'] for r in rows} == set(pairs),
            'Missing unique provider retirement naming this holder and child')
    cache = {}
    for row in rows:
        binding = pairs[row['holder']]
        child = binding['child']
        rid, mutation = row['child'], row['creation']
        require(rid == child['id'] and row['child_head'] == child['revision'] and
                row['retired'] == binding['revision'] and row['receipt'] == binding['receipt'],
                'Refresh the child and retirement receipt')
        require(row['continuous'] is True and row['child_verified'] is True,
                'Protected or incomplete provider or child history')
        pin = pins.get(mutation)
        require(pin and sha((row['decision'] + '\n').encode()) == pin['decisionSha256'],
                'Missing retained signed child index or wrong CREATE grant for ' + rid)
        if mutation not in cache:
            require(len(cache) < 8, 'Too many retained indexes')
            cache[mutation] = read_inventory(pin)
        key, entries, claims = cache[mutation]
        entry, claim = entries.get(rid), claims.get(rid)
        require(key == mutation and entry and claim and claim == row['claim'] and
                claim['key'] == 'guide_index:' + rid and claim['revision'] == 1 and
                claim['withdrawn'] is False and not claim.get('unverified') and not claim.get('markedReview') and
                claim['claimIds'] == [entry['evidence']] == [child['evidence']],
                'Changed original index claim for ' + rid)
        fields = claim['fields']
        sources = fields['sources']
        require(len(sources) == 1 and sources[0]['kind'] == 'file' and not sources[0].get('url') and
                sources[0]['sourceId'] == packet['sourceId'] and sources[0]['subjectId'] == child['subjectId'] and
                sources[0]['guide'] == packet['guide'] == entry['book'] and not entry.get('url') and
                entry['sha256'] == packet['original'] and entry['kind'] == fields['kind'] and
                fields['parentId'] == entry['sector'] == packet['plan']['sectorId'],
                'Different original, source, subject or sector for ' + rid)
    return rows
