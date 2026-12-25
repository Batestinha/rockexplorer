"""Private, provider-independent RockExplorer tracing queue. Original assets are read only."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import time
import sys
import cv2 as cv
import numpy as np
from check import review
from detect import detect
from enroll import digest


def atomic(path, value):
    tmp=path.with_suffix('.next')
    tmp.write_text(json.dumps(value,ensure_ascii=False,sort_keys=True,allow_nan=False))
    tmp.replace(path)


def enqueue(db, manifest):
    db.execute("""CREATE TABLE IF NOT EXISTS work(
        key TEXT PRIMARY KEY, sha TEXT NOT NULL, payload TEXT NOT NULL, stage TEXT NOT NULL,
        result TEXT, error TEXT, at REAL NOT NULL)""")
    for item in manifest['items']:
        if item['state']!='ready':
            continue
        p=item['input']
        if not (p['contract']=='rockexplorer.trace-input.v1' and digest(p)==item['key'] and
                p['photo']==item['sha'] and len(bytes.fromhex(item['sha']))==32 and len(item['sha'])==64):
            raise ValueError('invalid binding')
        db.execute("""INSERT OR IGNORE INTO work VALUES(?,?,?,'pending',NULL,NULL,?)""",
                   (item['key'],item['sha'],json.dumps(p,ensure_ascii=False),time.time()))
    db.commit()


def attempt(root, job):
    key,photo,payload=job
    payload=json.loads(payload)
    if digest(payload)!=key or photo!=payload['photo']:
        raise ValueError('input changed')
    raw=(root/'originals'/(photo+'.jpg')).read_bytes()
    if hashlib.sha256(raw).hexdigest()!=photo or len(raw)>32000000:
        raise ValueError('asset digest')
    frame=cv.imdecode(np.frombuffer(raw,np.uint8),cv.IMREAD_COLOR|cv.IMREAD_IGNORE_ORIENTATION)
    if frame is None or frame.shape[0]*frame.shape[1]>12000000:
        raise ValueError('image dimensions')
    draft=detect(frame)
    check=review(frame,draft,payload['climbs'])
    result=dict(contract='rockexplorer.trace-draft.v1',source=payload,revision=key,
                candidates=draft,inspection=check)
    atomic(root/'drafts'/(key+'.json'),result)
    return check['status'],digest(result)


def run(root, gate):
    (root/'drafts').mkdir(exist_ok=True)
    with (root/'lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        db=sqlite3.connect(root/'queue.sqlite')
        try:
            manifest=json.loads((root/'input.json').read_bytes())
            enqueue(db,manifest)
            def status():
                counts=dict(db.execute('SELECT stage,count(*) FROM work GROUP BY stage'))
                atomic(root/'status.json',dict(at=time.time(),counts=counts,through=manifest['through']))
            status()
            for row in db.execute("SELECT key,sha,payload FROM work WHERE stage IN ('pending','missing') ORDER BY rowid").fetchall():
                if not gate():
                    break
                error=result=None
                try:
                    state,result=attempt(root,row)
                except FileNotFoundError:
                    state='missing'
                    if db.execute('SELECT stage FROM work WHERE key=?',(row[0],)).fetchone()[0]==state:
                        continue
                except (ValueError,TypeError,cv.error,KeyError) as e:
                    state='held'
                    error=str(e)[:160]
                with db:
                    db.execute('UPDATE work SET stage=?,result=?,error=?,at=? WHERE key=?',
                               (state,result,error,time.time(),row[0]))
                status()
                time.sleep(.15)
        finally:
            db.close()


if __name__=='__main__':
    os.umask(0o077)
    from guard import allowed
    run(Path(sys.argv[1]),allowed)
