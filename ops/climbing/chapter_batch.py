"""Compile independently reviewed rock groups. CREATE and AMEND require distinct grants."""
import hashlib
import json
from pathlib import Path
import sys
import uuid
from chapter_reconcile import STAGE, active, digest, encode, identity, index, read, reconcile, require


def compile_batch(report, plan, owners, history, images, policy, importer, preview):
    chapter = report['chapter']
    require(policy['chapter'] == chapter and report['ownerDigest'] == digest(owners)
            and policy['reading'] == report['review'] and policy['history'] == digest(history), 'stale policy')
    ids = index(owners, 'id')
    panels = index(plan['panels'], 'panel')
    lines = index(report['rows'], 'source')
    rocks = index(report['rocks'], 'ref')
    new, revisions, retired, groups = [], {}, [], []
    inquiry=bool(policy.get('inquiry'))
    expected = []
    uid = lambda name: identity(chapter, name)
    for check in policy['groups']:
        rock = rocks[check['ref']]
        expected.append(rock)
        require(rock['key'] == check['key'] and rock['sector'] == check['sector'] and
                check['map'] == rock['map'] and check['reason'].strip(), 'unreviewed map')
    require(expected and len(set(r['id'] for r in expected)) == len(expected), 'empty or duplicate scope')
    if all(r['action'] == 'retain' and all(lines[k]['action']=='retain' for k in r['lines']) for r in expected):
        for rock in expected:
            for panel in rock['panels']:
                members = [lines[k]['id'] for k in panels[panel]['members']]
                sha = images[panels[panel]['asset']['sha256']]['sha256']
                for target in [rock['id'],*members]:
                    require(any(m['sha256']==sha and m['problemIds']==members for m in ids[target]['media']),
                            'existing media drift')
        return dict(status='unchanged', creates=[], amendments={})
    for rock, check in zip(expected, policy['groups'], strict=True):
        sector = ids[rock['sector']]
        sid, bid = sector['id'], rock['id']
        area = ids[sector['parent']]
        require(rock['action']=='create' and bid not in ids, 'partial or unresolved group')
        rows = [lines[k] for k in rock['lines']]
        require(all(r['action'] in ('create','reparent') for r in rows), 'unsupported change')
        require(check['legend'] == [[x['printed'],x['name'],x['grade']] for x in rows], 'legend differs')
        require(len(check['text'])==len(rows) and all(t.strip() for t in check['text']), 'missing source text')
        require(all(x['printed'] and x['grade'] for x in rows), 'incomplete legend')
        name = check['name']
        if inquiry:
            old=next((h for h in history if h['id']==check['old']),None)
            require(old and old['parent']==sid and old['kind']=='BOULDER','unbound archive')
        else:
            old, = [h for h in history if h['parent']==sid and h['name']==name and h['kind']=='BOULDER']
        children = [h for h in history if h['parent']==old['id']]
        require(len(children)==(0 if inquiry else len(rows)), 'unaccounted retired problem')
        for h in [old,*children]:
            require(h['stage']=='ARCHIVED' and not h['protected'] and
                    h['retirement']==(None if h is old else policy['retirement']), 'protected history')
            retired.append({k:h[k] for k in ('id','revision','name','parent','kind','number')})
        media, attached = [], {}
        for panel in rock['panels']:
            figure = panels[panel]
            asset = figure['asset']
            image = images[asset['sha256']]
            require(preview or len(image.get('receipt',''))==64, 'unstaged asset')
            require(not figure['replacement'] and [image['width'],image['height']]==asset['size']
                    and figure['sectorRevision']==sector['revision'], 'stale photograph')
            members = [x for x in rows if x['panel']==panel]
            require(members and [x['source'] for x in members]==figure['members'], 'partial photograph')
            m = dict(id='guide-photo:'+image['sha256'],kind='PHOTO',provider='CATALOG',status='READY',
                     revision=1,problemIds=[x['id'] for x in members],attribution=check['attribution'],
                     **{k:image[k] for k in ('assetId','sha256','byteSize','mimeType')})
            media.append(m)
            for x in members:
                attached[x['source']] = m
        groups.append(dict(id=bid,sector=sid,revision=sector['revision'],map=rock['map'],key=rock['key'],
                           ref=rock['ref'],lines=rows,photos=media,old=old['id'],name=name))
        def add(key, kind, title, parent, evidence, description, photos, **extra):
            spatial=dict(point=None,footprint=None,precision='UNKNOWN',horizontalUncertaintyMetres=None,evidenceIds=[])
            fields=dict(kind=kind,name=title,parentId=parent,generated=False,visibility='PUBLIC',stage=STAGE,
                        spatial=spatial,sectorIds=[],sectorId=None,parkingId=None,segmentIds=[],line=None,
                        description=description,characteristics=[],establishment=[],media=photos,grade=None,
                        sources=[dict(policy['source'],subjectId=uid('subject/'+key))])
            fields.update(extra)
            new.append(dict(id=key,aliases=[],contribution=dict(key='guide_index:'+key,revision=1,
                       withdrawn=False,claimIds=[evidence],fields=fields)))
        add(bid,'BOULDER',name,sid,rock['ref'],check['hint'],media)
        if inquiry and check.get('spatial'):
            new[-1]['contribution']['fields']['spatial']=check['spatial']
        for item, text in zip(rows,check['text'],strict=True):
            pid, number, src = item['id'],item['printed'],item['source']
            previous=None
            if not inquiry:
                previous, = [x for x in children if x['number']==number and
                             x['name']==(item['name'] or 'Problem '+number)]
            photo=attached[src]
            if item['action']=='reparent':
                current=ids[pid]
                require(current['sources'] and current['sources'][0]['sourceId']==policy['source']['sourceId']
                        and current['stage']==STAGE and not current['rock'], 'unrelated owner')
                revisions.setdefault(sid,[]).append(dict(recordId=pid,revision=current['revision'],
                  name=item['name'],grade=item['grade'],printedLabel=number,rock=bid,sectorRevision=sector['revision'],
                  source=src,prior=previous and previous['id'],media=[photo],description=text))
                continue
            grade=item['grade']
            work=[dict(key=uid(pid+'/'+key),element=key,status='PENDING',reason=reason)
                  for key,reason in [('location','Individual location unverified.'),
                   ('line','See numbered original photograph.'),('access','No verified walking geometry.')]]
            climb=dict(schemaVersion=1,ownership='ROCK',rockId=bid,sectorId=sid,areaId=sector['parent'],
                       regionId=area['parent'],routeId=None,drawings=[],omissions=[],processing=work,
                       locationHint=dict(description=check['hint'],evidenceIds=[src]))
            add(pid,'PROBLEM',item['name'],bid,src,text,[photo],climb=climb,printedLabel=number,
                grade=dict(system='UNSPECIFIED' if grade=='Proj' else 'Font',value=grade))
    if inquiry:
        for location in policy['positions']:
            current=ids[location['recordId']]
            require(active(current) and current['kind']=='BOULDER' and not current['point'] and
                    current['revision']==location['revision'] and current['parent']==location['sector'],
                    'stale estimate')
            revisions.setdefault(location['sector'],[]).append(location)
    index(new,'id')
    count=sum(x['contribution']['fields']['kind']=='PROBLEM' for x in new)
    require(0<count<=len(new)<=500, 'requires a real new climb for CREATE authority')
    hashes = digest(new)
    request = uid('create/'+digest([importer, policy['scopes'], sorted(x['id'] for x in new)]))
    amendments={}
    for sid, edits in revisions.items():
        require(0<len(edits)<=128,'revision limit')
        index(edits,'recordId')
        actions=[dict(recordId=e['recordId'],revision=e['revision'],decision='enrich',finding=digest(e)) for e in edits]
        scope=str(uuid.UUID(policy['scopes'][sid]))
        change=dict(job=chapter,subject='climbing',comparison=hashes,sectorId=sid,actions=actions)
        amendments[sid]=dict(contract='rockingest.guide-revision.v1',operation='AMEND',scope=scope,
             original=chapter,guide=policy['source']['guide'],sourceId=policy['source']['sourceId'],
             request=uid('amend/'+scope+'/'+digest(change)),importer=importer,plan=change,review=digest(change),edits=edits)
    manifest=dict(contract='rockexplorer.chapter-batch.v1',stage=STAGE,groups=groups,retired=retired,
        request=request,chapter=chapter,run=report['run'],climbs=count,recordsSha256=hashes,images=digest(images),
        importer=importer,policy=digest(policy),reconciliation=digest(report),preview=preview,
        amendments={sid:digest(v) for sid,v in amendments.items()})
    return dict(status='preview' if preview else 'prepared',creates=new,amendments=amendments,manifest=manifest)


def build(root, operator, destination, preview):
    get=lambda k:read(root,k)
    policy=get('policy')
    owners=get('owners')
    history=get('history')
    if policy.get('inquiry'):
        result,plan=get('bound'),get('bound-plan')
        require(policy['inquiry']==digest(get('proposals')),'changed inquiry')
    else:
        plan=get('plan')
        result=reconcile(get('review'),get('decisions'),plan,owners,policy['network'])
    batch=compile_batch(result,plan,owners,history,get('images'),policy,
                        hashlib.sha256(Path(operator).read_bytes()).hexdigest(),preview)
    out=Path(destination)
    out.mkdir(mode=0o700)
    for key in ('images','policy'):
        (out/(key+'.json')).write_bytes(encode(get(key)))
    (out/'reconciliation.json').write_bytes(encode(result))
    if batch['status']!='unchanged':
        (out/'records.json').write_bytes(encode(batch['creates']))
        (out/'manifest.json').write_bytes(encode(batch['manifest']))
        for sid,payload in batch['amendments'].items():
            (out/sid).mkdir()
            (out/sid/'revision.json').write_bytes(encode(payload))
    return dict(status=batch['status'],created=len(batch['creates']),revisions=len(batch['amendments']))


if __name__=='__main__':
    mode,root,operator,destination=sys.argv[1:]
    require(mode in ('preview','prepare'),'invalid mode')
    print(json.dumps(build(root,operator,destination,mode=='preview')))
