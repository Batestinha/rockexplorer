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
        pages = pin.get('bookPages')
        for rid, entry in tuple(listings.items()):
            page = pages.get(entry['evidence']) if isinstance(pages, dict) else None
            if type(page) is not int or not 1 <= page <= 999999 or 'page' in entry:
                # Distinguish an unattested page from an absent listing without
                # rejecting other, independently attested rows in this packet.
                listings[rid] = None
                continue
            listings[rid] = dict(entry, page=entry['sha256'][:16] + '-' + str(page))
    return key, listings, claims


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'),
                      allow_nan=False).encode()


def template(name):
    # Same private snapshot and receipt predicates as the locked owner.
    source = Path(__file__).with_name('guide-revision.mjs').read_text()
    return source.split('export const ' + name + '=`', 1)[1].split('`', 1)[0]


def revision_packets(query, rows):
    ids = {step['mutation'] for row in rows for step in row['changes']
           if step['revision'] > 1 and step['actor'] == 'service:rockingest'}
    require(len(ids) <= 128 and all(str(UUID(k)) == k for k in ids), 'Invalid witness mutation set')
    packets = {}
    keys = sorted(ids)
    for start in range(0, len(keys), 8):
        batch = ','.join("'" + k + "'" for k in keys[start:start + 8])
        sql = template('formationPacketsSQL').replace('$1', 'ARRAY[' + batch + ']')
        for item in query("SELECT coalesce(json_agg(h),'[]') FROM (" + sql + ") h"):
            packet = item['packet']
            require(isinstance(packet, dict) and sha(canonical(packet)) == item['digest'],
                    'Witness packet differs from the committed manifest')
            packets[item['id']] = item
    require(set(packets) == ids, 'Missing completed witness mutation')
    return packets


def apply_revision(state, step, item, original, source, guide):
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
            and plan['sectorId'] == grant['sector'] == r['parentId'],
            'Unbound witness amendment')
    if plan['subject'] == 'placeTree':
        before, after = r['climb'], step['state']['record']['climb']
        expected = dict(before, areaId=after['areaId'], regionId=after['regionId'])
        require(step.get('reparent') is True and before != expected and
                re.fullmatch('[a-f0-9]{64}', plan['context']['seal'] or '') and
                p['review'] == sha(canonical(plan)) and
                all(a['recordId'] != r['id'] for a in plan['actions']),
                'Missing sealed parent transition for ' + r['id'])
        return dict(state, record=dict(r, revision=r['revision'] + 1, climb=expected),
                    corrections=dict(state['corrections'], climb=expected))
    if plan['subject'] == 'climbPlate':
        # Reconstruct the exact additive operation. A previous plate must
        # never strand a listing when its physical parent is identified.
        action, = plan['actions']
        edit, = p['edits']
        v = edit['value']
        require(action['recordId'] == r['id'] and action['revision'] == r['revision']
                and action['decision'] == 'enrich' and edit['field'] == 'climbPlate'
                and action['finding'] == edit['finding'] == sha(canonical([edit['assessment'], v]))
                and v['subjectId'] == r['sources'][0]['subjectId']
                and v['listing']['beforeEvidence'] == claim['claimIds'][0]
                and p['review'] == sha(canonical(plan)), 'Unbound listing plate')
        media = r['media'] + [dict(id='climb-plate:' + m['hash'], assetId=m['assetId'], kind='PHOTO',
                            provider='CATALOG', status='READY', revision=1, problemIds=[r['id']],
                            sha256=m['hash'], byteSize=m['byteSize'], mimeType='image/jpeg',
                            attribution=m['caption'] + ' · ' + guide + ' · PDF p. ' + str(m['page']))
                            for m in v['panels']]
        return dict(state, record=dict(r, revision=r['revision'] + 1, media=media),
                    corrections=dict(state['corrections'], media=media))
    require(plan['subject'] == 'climbing', 'Unsupported witness amendment')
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
                         corrections=dict(state['corrections'], stage=stage))
        else:
            require(step['actor'] == 'service:rockingest', 'Protected witness change')
            state = apply_revision(state, step, row['packets'][step['mutation']], original, source, guide)
        require(canonical(state) == canonical(step['state']),
                f"Unexpected witness change {row['id']} at revision {revision}")


def history(query, heads):
    require(1 <= len(heads) <= 128 and all(str(UUID(k)) == k for k in heads)
            and all(type(n) is int and 1 <= n <= 128 for n in heads.values()),
            'Use 1–128 canonical witness IDs and revisions 1–128')
    ids = ','.join("'" + k + "'" for k in heads)
    rows = query("SELECT coalesce(json_agg(h),'[]') FROM (" +
                 template('formationHistorySQL').replace('$1', 'ARRAY[' + ids + ']') + ") h")
    current = {row['id']: row['revision'] for row in rows}
    missing = heads.keys() - current.keys()
    require(not missing and len(rows) == len(heads),
            'Missing direct index witness or protected, disconnected or changed ancestry. '
            'Inspect the child and public parents ' + ', '.join(sorted(missing)[:4]))
    for rid, revision in heads.items():
        require(current[rid] == revision, f'Stale witness {rid}. Current revision {current[rid]}')
    packets = revision_packets(query, rows)
    for row in rows:
        row['packets'] = packets
    return rows


def resolve(rows, pins, original, source_id):
    require(re.fullmatch('[a-f0-9]{64}', original) and str(UUID(source_id)) == source_id,
            'Invalid original or source')
    cache, result = {}, {}
    for row in rows:
        rid, mutation = row['id'], row['mutation']
        pin = pins.get(mutation)
        require(pin, 'No signed index registered for CREATE of witness ' + rid)
        require(isinstance(pin, dict) and isinstance(row.get('decision'), str) and
                sha((row['decision'] + '\n').encode()) == pin.get('decisionSha256'),
                'CREATE grant differs from registered signed index for ' + rid)
        if mutation not in cache:
            require(len(cache) < 8, 'Too many distinct retained indexes in one inspection')
            cache[mutation] = read_packet(pin)
        key, listings, claims = cache[mutation]
        require(key == mutation, 'Retained index mutation differs from witness CREATE for ' + rid)
        require(rid in listings and rid in claims, 'Missing signed listing or contribution for ' + rid)
        entry, claim = listings[rid], claims[rid]
        require(entry is not None, 'Missing or conflicting book inventory page proof for ' + rid)
        require(entry and claim and claim['key'] == 'guide_index:' + rid and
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
        require(canonical(row['claim']) == canonical(claim), 'Changed original index contribution for ' + rid)
        check_changes(row, original, source_id, entry['book'])
        result[rid] = dict(original=original, sourceId=source_id, guide=entry['book'], sectorId=entry['sector'],
                           page=entry['page'], beforeEvidence=entry['evidence'], manifest=pin['manifest'])
        if any(s.get('reparent') for s in row['changes']):
            result[rid]['ancestry'] = dict(row['ancestry'], revision=row['revision'],
                                           treeRevisions=[s['revision'] for s in row['changes'] if s.get('reparent')])
    return result


def corrected(packet, chart):
    if packet['plan']['subject'] == 'physicalParent':
        targets = [m for e in packet['edits'] for m in e['value']['members']]
    else:
        targets = [dict(id=a['recordId'], revision=a['revision'])
                   for a, e in zip(packet['plan']['actions'], packet['edits'], strict=True)
                   if e['value']['mode'] == 'move']
    return [m for m in targets if 'climb' in chart[m['id']]['state']['corrections']]


def verify(packet, query, pins, members=None):
    if members is None:
        members = [m for e in packet['edits'] for m in e['value']['members']]
    heads = {m['id']: m['revision'] for m in members}
    require(len(heads) == len(members), 'Duplicate formation witnesses')
    rows = history(query, heads)
    found = resolve(rows, pins, packet['original'], packet['sourceId'])
    for member in members:
        evidence = found[member['id']]
        require(evidence['guide'] == packet['guide'] and evidence['sectorId'] == packet['plan']['sectorId']
                and (packet['plan'].get('subject') == 'hierarchy'
                     or evidence['beforeEvidence'] == member['beforeEvidence']),
                'Formation witness differs from retained signed listing')
        if packet['plan'].get('subject') == 'hierarchy':
            require('ancestry' in evidence, 'Missing machine ancestry for direct move')
        if 'ancestry' in evidence:
            scope = evidence['ancestry']
            context = packet['plan']['context']
            require(all(scope[k] == context[k] for k in ('area', 'region')) and
                    scope['sector'] == dict(id=evidence['sectorId'], revision=context['revision']),
                    'Stale formation ancestry for ' + member['id'])
    # Forward private proof once per mutation, only for corrected children.
    copied = [row for row in rows if 'ancestry' in found[row['id']]]
    if copied:
        packets = rows[0]['packets']
        for row in copied:
            del row['packets']
        return dict(rows=copied, packets=packets)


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


def plate_source(query, pins, policy, authorized, original, source, rid, revision):
    """Only public references leave the pinned CREATE and change-history check."""
    docs = [d for d in policy['documents'] if d['id'] == original]
    require(authorized == [original] and original not in policy['web'] and original not in policy.get('held', [])
            and len(docs) == 1 and docs[0].get('authorized') is True, 'Use one authorized, unheld index PDF')
    rows = history(query, {rid: revision})
    proof = resolve(rows, pins, original, source)[rid]
    row, = rows
    record = row['changes'][-1]['state']['record']
    require(proof['guide'] in [(docs[0].get('edition') or {}).get(k) for k in ('title', 'file')]
            and record['sources'] == row['claim']['fields']['sources'], 'Changed listing citation')
    ancestry = row['ancestry']
    public = dict(original=original, sourceId=source, subjectId=record['sources'][0]['subjectId'],
                  guide=proof['guide'], sectorId=proof['sectorId'],
                  context=dict(revision=ancestry['sector']['revision'], area=ancestry['area'], region=ancestry['region']),
                  listing={k: proof[k] for k in ('manifest', 'beforeEvidence', 'page')},
                  ownership=record['climb']['ownership'], drawingCount=len(record['climb']['drawings']),
                  mediaCount=len(record['media']))
    return public, dict(rows=rows, packets=row.pop('packets'))


def verify_plate(packet, query, pins, policy, authorized, assets):
    require(packet['operation'] == 'AMEND' and packet['plan']['subject'] == 'climbPlate'
            and len(packet['plan']['actions']) == len(packet['edits']) == 1,
            'Use a single climbPlate amendment')
    a, = packet['plan']['actions']
    e, = packet['edits']
    v = e['value']
    proof, audit = plate_source(query, pins, policy, authorized, packet['original'], packet['sourceId'],
                                a['recordId'], a['revision'])
    require(e['field'] == 'climbPlate' and a['decision'] == 'enrich'
            and proof['sectorId'] == packet['plan']['sectorId'] and proof['guide'] == packet['guide']
            and all(canonical(proof[k]) == canonical(v[k]) for k in ('subjectId', 'context', 'listing')),
            'Reinspect plateSourceId. Listing evidence, source subject or ancestry changed')
    panels = v['panels']
    require(1 <= len(panels) == len(assets) <= 32 and len({m['crop'] for m in panels}) == len(panels),
            'Stage only the reviewed PDF crops')
    for panel in panels:
        asset = assets.get(panel['crop'])
        require(asset and 'web' not in asset and asset['mimeType'] == 'image/jpeg'
                and asset['sha256'] == panel['hash']
                and all(asset[k] == panel[k] for k in ('assetId', 'byteSize', 'receipt')),
                'Missing or changed plate stage receipt')
    return audit
