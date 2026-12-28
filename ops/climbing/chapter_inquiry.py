"""Owner-side diff of private reader proposals. Never grants permission to mutate a record."""
from collections import Counter
import argparse
from hashlib import sha256
from pathlib import Path
import re
from chapter_reconcile import STAGE, active, digest, encode, identity, index, read, require


def patch(state, revision, fields, human, logged):
    """Return one partial delta. Coupled fields succeed or fail together."""
    require(set(fields)<=set(['parentId','climb','printedLabel','description','spatial','media','grade','name']),
            'unsupported field')
    r=state['record']
    dirty={k:v for k,v in fields.items() if r.get(k)!=v}
    blocked={}
    if (r['revision']!=revision or not active(r) or r.get('review')=='PENDING' or
            any(state.get(k) for k in ('reviewHold','pendingCompletion','pendingCorrections','pendingUpdate'))):
        return {},dict.fromkeys(dirty,'stale or pending')
    protected=set(human)
    if state['createdByHuman']:
        protected.update(k for k in dirty if r.get(k) not in (None,'',[],{}))
    if logged:
        protected.update(['parentId','climb','grade','name','printedLabel'])
    if state.get('suppressedMediaIds') or state.get('providerMedia'):
        protected.add('media')
    if ((r.get('ratings') or {}).get('grade') or {}).get('voters'):
        protected.add('grade')
    if (r.get('climb') or {}).get('drawings'):
        protected.update(['climb','media','printedLabel'])
    if (r.get('spatial') or {}).get('measurement') or (r.get('spatial') or {}).get('point'):
        protected.add('spatial')
    for key in dirty.keys() & protected:
        blocked[key]='protected'
    if {'parentId','climb'} & dirty.keys():
        require('parentId' in fields and fields['climb']['rockId']==fields['parentId']
                and fields['climb']['ownership']=='ROCK','broken parent')
        if {'parentId','climb'} & blocked.keys():
            blocked.update({k:'protected ownership' for k in ('parentId','climb') if k in dirty})
    return {k:v for k,v in dirty.items() if k not in blocked},blocked


def compare(packet, decisions, owners, states, protections):
    require(packet['contract']=='rockingest.chapter-proposals.v1' and packet['catalogue']==digest(owners)
            and packet['chapter']==decisions['chapter'] and packet['stage']==STAGE
            and packet['reviewOnly'] and not packet['navigation'] and not packet['eligible'],'wrong snapshot')
    rows=index(owners,'id')
    graph={s['record']['id']:s for s in states}
    require(len(graph)==len(states),'duplicate owner')
    source=index([r for s in decisions['sectors'] for r in s['rocks']],'ref')
    index(packet['formations'],'id')
    actions=[]
    for group in packet['formations']:
        g=source[group['ref']]
        bid=group['id']
        sid=group['sector']
        require(bid==(g['rock'] or identity(packet['chapter'],'rock/'+sid+'/'+g['key']))
                and rows[sid]['revision']==group['revision'] and active(rows[sid])
                and group['map']==g['mapLabel'],'unbound formation')
        parent=rows.get(bid)
        require(not parent or (active(parent) and parent['parent']==sid and parent['kind']=='BOULDER'),
                'different formation')
        plan=dict(ref=g['ref'],id=bid,sector=sid,name=group['name'],lines=[],holds=[],patch={})
        if not parent:
            plan['holds'].append('review new formation against archive and aliases')
        if group['position']:
            pos=group['position']
            location=dict(point={'type':'Point','coordinates':pos['point']},footprint=None,
                          precision='SKETCH',horizontalUncertaintyMetres=pos['horizontalUncertaintyMetres'],
                          evidenceIds=[g['ref']])
            if not parent:
                plan['spatial']=location
            else:
                guard=protections[bid]
                require(guard['revision']==parent['revision'],'changed field provenance')
                plan['patch'],plan['blocked']=patch(graph[bid],parent['revision'],{'spatial':location},
                                                     guard['fields'],guard['logged'])
        require(len(group['changes'])==len(g['rows']),'partial membership')
        for change,e in zip(group['changes'],g['rows'],strict=True):
            pid=change['id']
            require(change['source']==e['source'] and change['panel']==e['panel'] and
                    change['printed']==e['printed'] and pid==(e['record'] or
                    identity(packet['chapter'],'problem/'+e['source'])), 'changed problem')
            row=dict(id=pid,source=e['source'],panel=e['panel'],number=e['printed'],patch={},blocked={})
            if pid not in rows:
                require(pid not in graph and change['action']=='create','retired identity')
                row.update(action='create',name=e['name'],grade=e['grade'],parent=bid,stage=STAGE)
                plan['holds'].append('check retired problem and marked photo')
            else:
                state=graph[pid]
                r=state['record']
                guard=protections[pid]
                require(guard['revision']==r['revision']==change['revision'] and
                        r['kind']=='PROBLEM' and r['climb']['sectorId']==sid and
                        r['climb'].get('rockId') in (None,bid),'identity drift')
                fields={'printedLabel':e['printed']}
                if r['parentId']!=bid:
                    fields.update(parentId=bid,climb=dict(r['climb'],ownership='ROCK',rockId=bid))
                delta,blocked=patch(state,r['revision'],fields,guard['fields'],guard['logged'])
                row.update(revision=r['revision'],patch=delta,blocked=blocked,
                           action='amend' if delta else 'review' if blocked else 'retain')
                if blocked or not r['media']:
                    plan['holds'].append('review protected fields or missing photo')
            plan['lines'].append(row)
        plan['holds']=sorted(set(plan['holds']))
        actions.append(plan)
    return dict(reviewOnly=True,eligible=False,navigation=False,packet=digest(packet),actions=actions,
                counts=dict(Counter(l['action'] for a in actions for l in a['lines'])),
                approaches=packet['approaches'],stage=STAGE)


def check_assets(result, decisions, assets):
    """Bind each numbered line to the exact original scan and marked crop."""
    groups=index([b for s in decisions['sectors'] for b in s['rocks']],'ref')
    checked=set()
    for plan in result['actions']:
        for row in plan['lines']:
            panel=groups[plan['ref']]['panels'][row['panel']]
            asset=panel['asset']
            native=decisions['scans'][panel['page']]['sha256']
            require(native==asset['native'] and row['source'] in panel['sources'],'wrong original')
            # Full scans are retained in the PDF. Verify their hashes against
            # the reading and verify the actual retained lossless panels here.
            key=asset['sha256']
            require(all(re.fullmatch('[a-f0-9]{64}',h) for h in (key,native)),'invalid digest')
            checked.add(native+'.jpg')
            name=key+'.png'
            if name not in checked:
                path=assets/name
                require(not path.is_symlink() and path.stat().st_size<=32000000
                        and sha256(path.read_bytes()).hexdigest()==key,'changed photo')
                checked.add(name)
            row['original']=dict(page=panel['page'],native=native,crop=asset['sha256'],rect=asset['rect'])
    return dict(scans=sum(n.endswith('.jpg') for n in checked),panels=sum(n.endswith('.png') for n in checked))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root')
    parser.add_argument('--assets',type=Path)
    args=parser.parse_args()
    inputs=[read(args.root,k) for k in ('proposals','decisions','owners','states','protections')]
    result=compare(*inputs)
    if args.assets:
        result['originals']=check_assets(result,inputs[1],args.assets)
    print(encode(result).decode())
