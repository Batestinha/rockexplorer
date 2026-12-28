"""Compile a replayed inquiry against the live chapter and its original numbered panels."""
from chapter_reconcile import read, digest, index, active, require, encode, identity, STAGE
from chapter_inquiry import compare, check_assets
from pathlib import Path
import re
import sys


def estimate(group):
    pos=group.get('position')
    if not pos:
        return None
    require(pos['basis'].strip() and group['map']['page'] in pos['sources'] and
            pos['certainty'] in ('estimated','very_uncertain') and pos['horizontalUncertaintyMetres']>0,
            'unsupported placement')
    return dict(point=dict(type='Point',coordinates=pos['point']),footprint=None,
        precision='SKETCH',horizontalUncertaintyMetres=pos['horizontalUncertaintyMetres'],evidenceIds=[group['ref']])


def prepare(root, assets):
    get=lambda key:read(root,key)
    packet,decisions,owners,states,guard=[get(k) for k in ('proposals','decisions','owners','states','protections')]
    result=compare(packet,decisions,owners,states,guard)
    check_assets(result,decisions,assets)
    plan,baseline,review,book=[get(k) for k in ('plan','reconciliation','review','book')]
    require(plan['decisions']==digest(decisions) and decisions['review']==baseline['review']==digest(review)
            and review['edition']==digest(book) and packet['chapter']==baseline['chapter'],'changed evidence')
    by_id=index(owners,'id')
    graph={s['record']['id']:s for s in states}
    rows=index(baseline['rows'],'source')
    rocks=index(baseline['rocks'],'ref')
    panels=index(plan['panels'],'panel')
    listings={digest([p['page']['id'],i,line]):line.split('|') for p in book['rows']
              for i,line in enumerate(p['listings'])}
    original=index([b for s in decisions['sectors'] for b in s['rocks']],'ref')
    actions=index(result['actions'],'id')
    policy=get('origin')
    require(policy['chapter']==packet['chapter'] and policy['reading']==digest(review),'unbound source')
    policy.update(groups=[],positions=[],scopes={},inquiry=digest(packet),estimates={},archivedAliases=[])
    history=[]
    media={}
    for f in packet['formations']:
        sid,bid=f['sector'],f['id']
        a=actions[bid]
        sector=by_id[sid]
        require(sector['revision']==graph[sid]['record']['revision'] and active(sector),'sector drift')
        pos=estimate(f)
        if bid in by_id:
            if pos and a['patch'].get('spatial')==pos:
                r=by_id[bid]
                require(not r['point'] and r['stage']==STAGE and r['revision']==graph[bid]['record']['revision'],
                        'changed location')
                policy['positions'].append(dict(recordId=bid,sector=sid,sectorRevision=sector['revision'],
                  revision=r['revision'],name=r['name'],ref=f['ref'],spatial=pos,map=f['map']))
                policy['estimates'][bid]=f['position']
            continue
        b=original[f['ref']]
        name=b['heading'].strip()
        require(f['wasHeld'] and name and f['formation'] in ('group','single') and
                all(not x['blocked'] for x in a['lines']),'blocked group')
        names={name.casefold(),re.sub(r'\s*\(.*?\)$','',name).casefold()}
        names|={re.sub(r'^boulder\s+','',n) for n in names}
        same=[x for x in graph.values() if x['record']['kind']=='BOULDER' and
              x['record']['parentId']==sid and x['record']['name'].casefold() in names]
        require(len(same)<=1,'ambiguous parent')
        old=None
        if same:
            st=same[0]
            r=st['record']
            require(r['stage']=='ARCHIVED' and not st['createdByHuman'] and not guard[r['id']]['logged']
                    and not st.get('corrections') and all(c['withdrawn'] for c in st['contributions']),'protected parent')
            old=r['id']
            history.append(dict(id=old,revision=r['revision'],kind=r['kind'],stage=r['stage'],number=None,
                                name=r['name'],parent=sid,retirement=None,protected=False))
        rock=rocks[f['ref']]
        rock.update(action='create',id=bid)
        legend=[]
        text=[]
        pages=set()
        for e,ch in zip(b['rows'],f['changes'],strict=True):
            l=rows[e['source']]
            require(l['id']==ch['id'] and l['printed']==e['printed'],'source drift')
            require(e['grade']==l['grade'] and l['name']==e['name'] and e['panel']==l['panel']
                    and ch['action'] in ('create','reparent') and e['page'] in f['sourcePages'],'line drift')
            require(not {'grade','edition'}.intersection(e['issues']),'conflicting source')
            src=listings[e['source']]
            require(src[0]==e['printed'] and ('' if src[1]=='?' else src[1])==e['name'] and src[3]=='problem','changed legend')
            if ch['action']=='create':
                require(not any(active(y) and y['kind']=='PROBLEM' and y['sector']==sid and (
                    (e['name'] and y['name'].casefold()==e['name'].casefold()) or
                    (not e['name'] and not y['name'] and y['grade']==e['grade'] and
                     y['label']==e['printed'] and y['rock'] is None)) for y in owners),'possible duplicate')
            else:
                require(by_id[ch['id']]['revision']==ch['revision'] and not guard[ch['id']]['logged'],'changed climb')
            l.update(action=ch['action'],ownerRevision=ch['revision'])
            fig=panels[e['panel']]
            require(fig['sectorId']==sid and fig['asset']==b['panels'][e['panel']]['asset'] and
                    not fig['replacement'] and fig['packet']==review['packets'][e['page']],'unbound panel')
            fig['sectorRevision']=sector['revision']
            media[fig['asset']['sha256']]=fig['asset']['size']
            legend.append([e['printed'],e['name'],e['grade']])
            pages.add(str(decisions['scans'][e['page']]['page']))
            text.append(src[6].strip() or (name+' · '+e['printed']))
        title=policy['source']['guide']+' · '+sector['name']+' · '+name
        policy['groups'].append(dict(name=name,key=b['key'],ref=b['ref'],sector=sid,map=f['map'],legend=legend,
            text=text,reason='Independent chapter review and complete numbered photo association.',
            attribution=title+' · PDF '+', '.join(sorted(pages,key=int)),hint=title,old=old,spatial=pos))
        if pos:
            policy['estimates'][bid]=f['position']
    for sid in sorted({g['sector'] for g in policy['positions']+policy['groups']}):
        policy['scopes'][sid]=identity(policy['chapter'],'review/'+sid+'/'+policy['inquiry'])
    policy['history']=digest(history)
    baseline['ownerDigest']=digest(owners)
    for k,data in [('policy',policy),('history',history),('images',media),('bound',baseline),('bound-plan',plan)]:
        (root/(k+'.json')).write_bytes(encode(data))


if __name__=='__main__':
    prepare(*map(Path,sys.argv[1:]))
