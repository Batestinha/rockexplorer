"""RockExplorer draft tracer. Inputs come from authorized immutable photo and label bindings.
Return a review draft. Never replace a displayed original from this process."""
import hashlib
import json
from pathlib import Path
import math
import sqlite3

import cv2 as cv
import numpy as np

cv.setNumThreads(1)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def trace(image,seed):
    """Sample ink in a narrow corridor between ordered evidence landmarks.
    Segments missing ink remain gaps. A shared section may be sampled for multiple routes.
    """
    h,w=image.shape[:2]
    targets=np.asarray(seed['anchors'],float)
    require(2<=len(targets)<=100 and targets.shape[1:]==(2,) and
            np.all((targets>=0)&(targets<=1)),'normalized landmarks required')
    color=np.array(seed['rgb'],dtype=float)
    require(color.shape==(3,) and np.all((color>=0)&(color<=255)),'invalid stroke color')
    targets=targets*[w-1,h-1]
    radius=max(3,round(min(w,h)*.006))
    samples=[]
    parts=[]
    for a,b in zip(targets,targets[1:]):
        length=np.linalg.norm(b-a)
        require(length>2,'repeated anchor')
        normal=np.array([a[1]-b[1],b[0]-a[0]])/length
        for p in np.linspace(a,b,math.ceil(length/2),endpoint=False):
            offsets=np.arange(-radius,radius+1)
            pts=np.rint(p+normal*offsets[:,None]).astype(int)
            x,y=pts.T
            candidates=(x>=0)&(x<w)&(y>=0)&(y<h)
            x,y=x[candidates],y[candidates]
            score=np.linalg.norm(image[y,x].astype(float)-color,axis=1)
            good=score<=48
            if not np.any(good):
                samples.append(None)
                continue
            shift=offsets[candidates][good]
            best=int(np.argmin(abs(shift)))
            if np.any(np.diff(shift)>1):
                samples.append(None)
                continue
            samples.append([float(x[good][best]/(w-1)),float(y[good][best]/(h-1))])
    fraction=sum(p is not None for p in samples)/len(samples)
    current=[]
    for p in samples+[None]:
        if p is None:
            if len(current)>=2:parts.append(current)
            current=[]
        else:
            current.append(p)
    dashed=seed['style']=='dashed'
    require(seed['style'] in ('solid','dashed'),'unknown style')
    require(parts and fraction>=(.20 if dashed else .9),'insufficient stroke evidence')
    require(len(parts)>1 if dashed else len(parts)==1,'line style mismatch')
    return dict(style=seed['style'],parts=parts,inkFraction=fraction)


def draft(task,photo,bindings=None):
    require(hashlib.sha256(photo).hexdigest()==task['photo'],'stale original')
    ids=task['climbIds']
    require(ids and len(set(ids))==len(ids),'missing or stale legend')
    if bindings is None:
        require(len(ids)==1,'multiple climbs require reviewed bindings')
    else:
        require(set(ids)==set(bindings),'missing or stale legend')
    image=cv.imdecode(np.frombuffer(photo,'uint8'),cv.IMREAD_COLOR | cv.IMREAD_IGNORE_ORIENTATION)
    require(image is not None and min(image.shape[:2])>32,'invalid photo')
    image=cv.cvtColor(image,cv.COLOR_BGR2RGB)
    if bindings is None:
        from ink import detect
        paths={ids[0]:detect(image)}
    else:
        paths={k:trace(image,bindings[k]) for k in ids}
    return dict(originalSha256=task['photo'],paths=paths,display='original',reviewRequired=True)


def process(db,task_id,photo,bindings=None):
    row=db.execute("select request from trace where id=? and state='pending'",(task_id,)).fetchone()
    require(row is not None,'not pending')
    task=json.loads(row[0])
    result=draft(task,photo,bindings)
    with db:
        updated=db.execute("update trace set state='review',result=? where id=? and state='pending' and request=?",
                          (json.dumps(result,allow_nan=False),task_id,row[0]))
        require(updated.rowcount==1,'stale job')
    return result


def advance(db,root,limit=8):
    """One bounded round using a read-only content-addressed asset export."""
    import re
    require(type(limit) is int and 1<=limit<=32,'invalid trace allowance')
    root=root.resolve(strict=True)
    stats=dict(review=0,held=0)
    # A missing original or ambiguous line must not starve other photos.
    db.execute("""create table if not exists trace_hold(
        id text primary key, reason text not null, checked integer not null)""")
    rows=db.execute("""select t.id,t.photo from trace t left join trace_hold h on t.id=h.id
                 where t.state='pending' order by h.checked is not null,h.checked,t.rowid limit ?""",
                 (limit,)).fetchall()
    for key,sha in rows:
        try:
            require(re.fullmatch('[a-f0-9]{64}',sha),'invalid photo digest')
            path=root/sha
            require(not path.is_symlink() and path.is_file() and path.stat().st_size<=32<<20,
                    'missing or excessive original')
            process(db,key,path.read_bytes())
        except (ValueError,OSError,cv.error) as error:
            reason=str(error) if isinstance(error,ValueError) else type(error).__name__
            with db:
                db.execute("""insert or replace into trace_hold select id,?,coalesce(
                    (select max(checked)+1 from trace_hold),1) from trace where id=? and state='pending'""",
                    (reason[:100],key))
            stats['held']+=1
        else:
            with db:db.execute('delete from trace_hold where id=?',(key,))
            stats['review']+=1
    return stats


if __name__=='__main__':
    import sys
    db_path,task_id,path,*labels=sys.argv[1:]
    require(len(labels)<=1,"one optional label file")
    db=sqlite3.connect(Path(db_path).resolve().as_uri()+'?mode=rw',uri=True)
    try:
        if task_id=='--batch':
            print(json.dumps(advance(db,Path(path),int(labels[0]) if labels else 8)))
        else:
            process(db,task_id,Path(path).read_bytes(),json.loads(Path(labels[0]).read_bytes()) if labels else None)
    finally:
        db.close()
