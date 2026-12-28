"""Compile independently checked chapter evidence into a CREATE-only owner request.

The private selection is an operator decision. It identifies exactly one new
boulder, its numbered lines on one original panel and any written approaches.
No point is inferred from paper coordinates. Signed owner validation is separate.
"""
import json
import sys
import uuid
from hashlib import sha256
from pathlib import Path


def check(ok, message):
    if not ok:
        raise ValueError(message)


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()


def digest(value):
    return sha256(encode(value)).hexdigest()


def one(items):
    item, = items
    return item


def compile_index(plan, decisions, review, owners, asset, selection):
    stage = 'DEVELOPMENT_ADVANCED'
    check(plan['contract'] == 'rockingest.chapter-plan.v1' and
          decisions['contract'] == 'rockingest.chapter-resolution.v1' and
          review['contract'] == 'rockingest.chapter-review.v1', 'chapter version')
    check(all(x['stage'] == stage and x['reviewOnly'] and not x['navigation']
              for x in (plan, decisions, review)), 'chapter policy')
    check(plan['catalogue'] == decisions['ownerDigest'] == review['ownerDigest'], 'owner snapshot')
    chapter = review['chapter']
    check(chapter == decisions['chapter'] == selection['chapter'], 'wrong chapter')
    sector = one(s for s in decisions['sectors'] if s['id'] == selection['sector'])
    rock = one(x for x in sector['rocks'] if x['ref'] == selection['ref'])
    check(rock['rock'] is None and rock['challenge']['map'] and rock['challenge']['identity']
          and rock['evidence']['status'] == 'single', 'unresolved boulder')
    panel = one(rock['panels'])
    check([panel] == rock['challenge']['panels'] == rock['evidence']['panels'], 'panel binding')
    image = one(x for x in plan['panels'] if x['panel'] == panel)
    check(image['asset'] == rock['panels'][panel]['asset'] and image['asset']['sha256'] == asset['original']
          and image['asset']['size'] == [asset['width'], asset['height']] and
          image['sectorId'] == sector['id'] and not image['replacement'], 'original marking')
    check(rock['mapLabel'] == selection['map'] and rock['holds'] == selection['resolved']
          and set(rock['holds']) <= {'source discrepancy'}, 'unresolved hold')
    if rock['holds']:
        one(x for x in plan['sourceCorrections'] if x['field'] == 'source-sector' and
            x['sectorId'] == sector['id'] and x['sources'] == image['members'] and x['map'] == rock['mapLabel'])
    entries = one(s for s in review['sectors'] if s['id'] == sector['id'])['entries']
    check(rock['heading'] == selection['heading'] and selection['rationale'].strip(), 'review required')
    rows = rock['rows']
    check(image['members'] == [x['source'] for x in rows] and
          selection['lines'] == [[x['printed'], x['name'], x['grade']] for x in rows], 'legend')
    check(len(set(image['members'])) == len(rows) and len({x['printed'] for x in rows}) == len(rows), 'duplicate')
    for x in rows:
        entry = one(e for e in entries if e['source'] == x['source'])
        candidate = one(e for e in plan['climbs'] if e['source'] == x['source'])
        check(entry['state'] == 'unmatched' and not entry['candidates'] and entry['printedMarking'] == 'topo'
              and not x['record'] and not x['issues'] and not candidate['record'] and
              not candidate['changes'] and candidate['sectorId'] == sector['id'] and
              candidate['photo'] == x['panel'] == panel and entry['page'] == x['page'] and
              entry['label'] == candidate['printed'] == x['printed'] and
              entry['grade'] == candidate['grade'] == x['grade'] and
              entry['name'] == candidate['name'] == x['name'] and
              set(candidate['holds']) <= set(rock['holds']) | {'check for duplicate and archived identities'},
              'unresolved problem')
    required = {}

    def require(key, kind, revision=None):
        owner = one(o for o in owners if o['id'] == key and o['kind'] == kind)
        check(owner['visibility'] == 'PUBLIC' and not owner['obsolete'] and owner['stage'] != 'ARCHIVED'
              and (revision is None or owner['revision'] == revision), 'stale reference')
        required[key] = {k: owner[k] for k in ('id', 'kind', 'name', 'parent', 'revision', 'point')}
        return owner

    area = require(require(sector['id'], 'SECTOR', sector['revision'])['parent'], 'AREA')
    source = selection['source']
    identity = lambda key: str(uuid.uuid5(uuid.NAMESPACE_URL, 'guide-chapter/' + chapter + '/' + key))
    bid = identity('rock/' + sector['id'] + '/' + rock['key'])
    children = [identity('problem/' + x['source']) for x in rows]
    spatial = dict(point=None, footprint=None, precision='UNKNOWN', horizontalUncertaintyMetres=None, evidenceIds=[])
    media = dict(id='guide-photo:' + asset['sha256'], kind='PHOTO', provider='CATALOG', status='READY',
                 revision=1, problemIds=children, attribution=selection['attribution'],
                 **{k: asset[k] for k in ('sha256', 'assetId', 'byteSize', 'mimeType')})
    records = []

    def add(key, kind, name, parent, claims, description, **more):
        fields = dict(kind=kind, name=name, parentId=parent, generated=False, visibility='PUBLIC', stage=stage,
                      description=description, spatial=spatial, sectorIds=[], sectorId=None, parkingId=None,
                      segmentIds=[], line=None, sources=[dict(source, subjectId=identity('subject/' + key))],
                      characteristics=[], establishment=[], grade=None, media=[])
        fields.update(more)
        records.append(dict(id=key, aliases=[], contribution=dict(key='guide_index:' + key,
                            revision=1, withdrawn=False, claimIds=claims, fields=fields)))

    add(bid, 'BOULDER', selection['name'], sector['id'], [rock['ref']], selection['hint'], media=[media])
    for key, x, text in zip(children, rows, selection['descriptions'], strict=True):
        processing = [dict(key=identity(key + '/' + field), element=field, status='PENDING', reason=reason)
                      for field, reason in [('location', 'Individual coordinates are unverified.'),
                                            ('line', 'Original photograph retains the numbered line.'),
                                            ('access', 'Walking geometry remains unverified.')]]
        climb = dict(schemaVersion=1, ownership='ROCK', rockId=bid, sectorId=sector['id'], areaId=area['id'],
                     regionId=area['parent'], routeId=None, drawings=[], omissions=[], processing=processing,
                     locationHint=dict(description=selection['hint'], evidenceIds=[x['source']]))
        add(key, 'PROBLEM', x['name'], bid, [x['source']], text, printedLabel=x['printed'],
            grade=dict(system='Font', value=x['grade']), media=[media], climb=climb)
    walks = []
    for sid, pid, minutes, metres in selection['walks']:
        w = one(w for w in plan['approaches'] if (w['sectorId'], w['parkingId']) == (sid, pid))
        check(not w['holds'] and w['kind'] == 'APPROACH' and w['stage'] == stage and
              w['segmentIds'] == [] and w['line'] is None and w['evidence'] and
              [minutes, metres] == [w['minutes'], w['metres']] and w['gaps'].strip(), 'written access only')
        s = require(sid, 'SECTOR', w['sectorRevision'])
        parking = require(pid, 'PARKING', w['parkingRevision'])
        check(area['id'] == w['parentId'] == s['parent'] == parking['parent'] and parking['point'], 'access parents')
        check(all(review['packets'][p] == v for p, v in w['evidence'].items()), 'walk source')
        add(identity('walk/' + sid + '/' + pid), 'APPROACH', w['name'], area['id'], [digest(w)],
            w['description'] + '\n\n' + w['gaps'], sectorId=sid, parkingId=pid,
            sourceAccess=dict(minutes=minutes, metres=metres, lineOrigin=None))
        walks.append(w)
    check(len(set(x['id'] for x in records)) == len(records), 'duplicate record')
    pages = {rock['mapLabel']['page'], rows[0]['page']}.union(*(w['evidence'] for w in walks))
    manifest = dict(contract='rockexplorer.chapter-create.v1', stage=stage, navigation=False, selection=selection,
                    run=review['run'], edition=review['edition'], chapter=chapter, parents=list(required.values()),
                    packets={p: review['packets'][p] for p in pages}, walks=walks, asset=asset,
                    idempotencyKey=identity('create/' + digest(sorted(r['id'] for r in records))),
                    recordsSha256=digest(records), climbs=len(rows))
    return manifest, records


if __name__ == '__main__':
    root = Path(sys.argv[1])
    inputs = {n: (root / (n + '.json')).read_bytes()
              for n in ('plan', 'decisions', 'review', 'owners', 'asset', 'selection')}
    manifest, records = compile_index(**{k: json.loads(v) for k, v in inputs.items()})
    manifest['checksums'] = {k: sha256(v).hexdigest() for k, v in inputs.items()}
    for name, value in [('records', records), ('draft', manifest)]:
        with (root / (name + '.json')).open('xb') as f:
            f.write(encode(value))
    print(manifest['idempotencyKey'], digest(manifest), digest(records),
          sha256((root.parent / 'ops/chapter.mjs').read_bytes()).hexdigest(), manifest['climbs'])
