"""Reconcile a sealed reading with a fresh owner snapshot. This module cannot authorize writes."""
from collections import Counter
import hashlib
import json
from pathlib import Path
import uuid


STAGE = 'DEVELOPMENT_ADVANCED'


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def digest(obj):
    return hashlib.sha256(encode(obj)).hexdigest()


def require(value, message):
    if not value:
        raise ValueError(message)


def index(rows, field):
    result = {x[field]: x for x in rows}
    require(len(result) == len(rows), 'duplicate ' + field)
    return result


def identity(chapter, key):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, 'guide-chapter/' + chapter + '/' + key))


def active(x):
    return x and x['stage'] != 'ARCHIVED' and not x.get('obsolete') and x['visibility'] == 'PUBLIC'


def agreement(s, b, plan, panels):
    """Only matching physical readings or an exact reviewed joint-heading correction."""
    ev, challenge = b['evidence'], b['challenge']
    if b['holds'] and b['holds'] != ['source discrepancy']:
        return False
    if not (challenge['map'] and challenge['identity'] and ev['status'] == 'single' and
            ev['sector'] == s['name'] and b['mapLabel'] and
            ev['map'] == b['mapLabel']['page'] and ev['mark'] == b['mapLabel']['mark']):
        return False
    if set(ev['panels']) != set(b['panels']) or set(challenge['panels']) != set(b['panels']):
        return False
    if b['holds']:
        fixes = [x for x in plan['sourceCorrections'] if x['field'] == 'source-sector' and
                 x['sectorId'] == s['id'] and x['sectorRevision'] == s['revision'] and
                 x['map'] == b['mapLabel'] and x['name'] == s['name']]
        if len(fixes) != 1 or fixes[0]['sources'] != [x['source'] for x in b['rows']]:
            return False
    return bool(b['panels']) and all(
        key in panels and panels[key]['sectorId'] == s['id'] and
        panels[key]['asset'] == value['asset'] and panels[key]['members'] == value['sources']
        for key, value in b['panels'].items())


def reconcile(review, decisions, plan, owners, network, registrations=None):
    """Match stored IDs before comparing labels. Never infer identity from a name alone."""
    require([review['contract'], decisions['contract'], plan['contract']] ==
            ['rockingest.chapter-review.v1','rockingest.chapter-resolution.v1','rockingest.chapter-plan.v1'],
            'unsupported inputs')
    require(all(x['stage'] == STAGE and x['reviewOnly'] and not x['navigation'] and not x['eligible']
                for x in (review, decisions, plan)), 'invalid review boundary')
    require(plan['review'] == decisions['review'] == digest(review) and plan['decisions'] == digest(decisions)
            and plan['catalogue'] == decisions['ownerDigest'] == review['ownerDigest']
            and review['chapter'] == decisions['chapter'], 'stale reading')
    chapter = review['chapter']
    by_id, panels = index(owners, 'id'), index(plan['panels'], 'panel')
    sectors = index(review['sectors'], 'id')
    entries = index([x for s in review['sectors'] for x in s['entries']], 'source')
    require(set(sectors) == set(index(decisions['sectors'], 'id')), 'incomplete sectors')
    rows, rocks, walks = [], [], []
    for s in decisions['sectors']:
        sid = s['id']
        sector = by_id.get(sid)
        fresh = active(sector) and sector['kind'] == 'SECTOR' and sector['revision'] == s['revision']
        for b in s['rocks']:
            bid = b['rock'] or identity(chapter, 'rock/' + sid + '/' + b['key'])
            parent = by_id.get(bid)
            valid = fresh and agreement(s, b, plan, panels)
            if parent:
                valid = valid and active(parent) and parent['kind'] == 'BOULDER' and parent['parent'] == sid
            elif b['rock']:
                valid = False
            problems = []
            for line in b['rows']:
                src = line['source']
                entry = entries[src]
                require(entry in sectors[sid]['entries'] and
                        (entry['page'],entry['label'],entry['name'],entry['grade']) ==
                        (line['page'],line['printed'],line['name'],line['grade']), 'changed source line')
                pid = line['record'] or identity(chapter, 'problem/' + src)
                record = by_id.get(pid)
                action, reason = 'review', 'sector, map or physical identity'
                if valid:
                    if not record:
                        if line['record'] or entry.get('candidates') or entry['state'] != 'unmatched':
                            reason = 'identity changed'
                        elif line['name'] and any(x['kind']=='PROBLEM' and x['sector']==sid and
                                x['name'].casefold()==line['name'].casefold() for x in owners):
                            reason = 'possible duplicate'
                        else:
                            action, reason = 'create', 'new source identity'
                    elif not (active(record) and record['kind']=='PROBLEM' and record['sector']==sid and
                              record['name']==line['name'] and record['grade']==line['grade']):
                        reason = 'record or grade conflict'
                    elif record['parent']==bid and record['rock']==bid and parent:
                        action, reason = 'retain', 'current parent'
                        if record['label']!=line['printed']:
                            action, reason = 'review', 'label conflict'
                    elif (record['parent']==sid and record['rock'] is None and not record['media'] and
                          record['revision']==line['revision'] and record['label'] in (None,line['printed'])):
                        action, reason = 'reparent', 'requires signed owner review'
                    else:
                        reason = 'existing work or stale revision'
                item = dict(source=src, id=pid, action=action, reason=reason, sector=sid, rock=bid,
                            ownerRevision=record['revision'] if record else None, panel=line['panel'],
                            printed=line['printed'], grade=line['grade'], name=line['name'])
                problems.append(item)
                rows.append(item)
            # Do not publish half a legend, or create an empty parent.
            if any(x['action']=='review' for x in problems) or len({x['printed'] for x in problems})!=len(problems):
                for x in problems:
                    if x['action']!='review':
                        x.update(action='review', reason='dependent line on reviewed rock')
            geo = (registrations or {}).get(sid, {})
            placement = 'existing' if parent and parent['point'] else 'unplaced'
            rocks.append(dict(id=bid, key=b['key'], sector=sid, ref=b['ref'], map=b['mapLabel'],
                placement=placement, registration=geo.get('reason'), panels=list(b['panels']),
                action='review' if not valid or any(x['action']=='review' for x in problems)
                else 'retain' if parent else 'create', lines=[x['source'] for x in problems]))
    require(set(index(rows,'source'))==set(entries), 'incomplete chapter')
    duplicates = {k for k,n in Counter(x['id'] for x in rows).items() if n>1}
    require(not duplicates, 'duplicate owner bindings')
    for w in plan['approaches']:
        sid,pid = w['sectorId'],w['parkingId']
        wid = identity(chapter, 'walk/' + sid + '/' + pid)
        current = by_id.get(wid)
        parking = by_id.get(pid)
        sound = bool(active(parking) and parking['kind']=='PARKING' and parking['point'] and
                     active(by_id.get(sid)) and parking['revision']==w['parkingRevision'] and
                     by_id[sid]['revision']==w['sectorRevision'] and not w['holds'] and w['evidence'] and
                     all(review['packets'].get(k)==v for k,v in w['evidence'].items()))
        matched = bool(active(current) and current['kind']=='APPROACH' and current['sector']==sid and
                       current['description']==w['description']+'\n\n'+w['gaps'])
        walks.append(dict(id=wid, sector=sid, parking=pid, name=w['name'], gaps=w['gaps'],
            written='retain' if sound and matched else 'review' if not sound or current else 'propose',
            currentNetwork=network==review['network']==decisions['network'], navigation=False,
            reason='verify continuous segments, named start and arrival at boundary'))
    index(walks,'id')
    return dict(contract='rockexplorer.chapter-reconciliation.v1', chapter=chapter, run=review['run'],
        review=digest(review), ownerDigest=digest(owners), rocks=rocks, rows=rows, approaches=walks,
        variants=decisions['alternatives']['rows'], stage=STAGE, navigation=False, complete=False,
        counts=dict(Counter(x['action'] for x in rows)))


def read(root, name):
    return json.loads((Path(root)/(name+'.json')).read_bytes())


if __name__ == '__main__':
    import sys
    root, network = sys.argv[1:]
    print(encode(reconcile(*(read(root,k) for k in ('review','decisions','plan','owners')),network)).decode())
