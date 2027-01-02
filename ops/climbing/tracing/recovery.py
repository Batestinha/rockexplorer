"""Durable cohort and review assignments. Only owner readbacks earn coverage."""
import hashlib
import json
import time

# Change only for materially new tools. Each existing case gets one fresh look.
TOOLS='comparison-2'
WAIT=('partial','needs-evidence','deferred')


def setup(db):
    db.executescript("""
      CREATE TABLE IF NOT EXISTS baseline(photo text,climb text,primary key(photo,climb));
      CREATE TABLE IF NOT EXISTS recovery_clock(id integer primary key,started integer,slot integer default 0);
      CREATE TABLE IF NOT EXISTS assignment(key text primary key,tools text,evidence text,brief text);
      CREATE TABLE IF NOT EXISTS coverage(key text,climb text,version text,at integer,primary key(key,climb));
      CREATE TABLE IF NOT EXISTS returned_evidence(key text,digest text,primary key(key,digest));
      CREATE TABLE IF NOT EXISTS draft_queue(key text primary key,complete integer);
      CREATE TABLE IF NOT EXISTS assessment(at integer primary key,report text);
    """)


def members(raw):
    source=json.loads(raw)
    return {c['id'] for c in (source if isinstance(source,list) else source['climbs'])}


def begin(db):
    with db:
        if db.execute('select 1 from recovery_clock').fetchone():
            return
        db.execute('insert into recovery_clock(id,started) values(1,unixepoch())')
        for photo,raw in db.execute("select photo,source from job where live=1 and stage!='verified'"):
            db.executemany('insert or ignore into baseline values(?,?)',[(photo,c) for c in members(raw)])


def receipt(db,key,trace):
    with db:
        # A repair advances the proof version without claiming a newly delivered
        # route or resetting the first-coverage clock.
        db.executemany("""insert into coverage values(?,?,?,unixepoch())
            on conflict(key,climb) do update set version=excluded.version
            where coverage.version!=excluded.version""",
                       [(key,l['climbId'],trace['version']) for l in trace['lines']])


def progress(db,now=None):
    now=now or int(time.time())
    start=db.execute('select started from recovery_clock').fetchone()
    if not start:
        return {}
    start=start[0]
    baseline=set(tuple(r) for r in db.execute('select photo,climb from baseline'))
    seen={p for p,c in baseline}
    delivered=set()
    for photo,climb in db.execute('select photo,climb from coverage join job using(key) where live=1'):
        delivered.add((photo,climb))
    open_pairs=set()
    completed=set()
    waiting=0
    for photo,raw,stage in db.execute('select photo,source,stage from job where live=1'):
        if stage=='verified':
            completed.add(photo)
        else:
            open_pairs.update((photo,c) for c in members(raw))
            waiting+=stage in (*WAIT,'owner-hold','binding-review')
    last=db.execute('select max(at) from coverage').fetchone()[0]
    last=max(start,last or 0)
    reopened=db.execute("""select count(*) from job j where live=1 and stage!='verified'
        and exists(select 1 from job h where h.photo=j.photo and h.live=0 and h.stage='verified')""").fetchone()[0]
    left=baseline-delivered
    report=dict(start=start,baselinePhotos=len(seen),baselineLinks=len(baseline),
        cohortOpen=len((seen-completed)|{p for p,c in left}),cohortLinks=len(left),
        openPhotos=len({p for p,c in open_pairs}),openLinks=len(open_pairs-delivered),
        verifiedLinks=len(delivered),completedPhotos=len(seen&completed),waiting=waiting,
        reopened=reopened,lastProgress=last,stalledSeconds=max(0,now-last))
    last_photo=db.execute("""select max(c.at) from coverage c join job j using(key)
        where j.live=1 and j.stage='verified' and j.photo in (select photo from baseline)""").fetchone()[0]
    report['secondsWithoutCompletion']=max(0,now-(last_photo or start))
    return report


def assess(db):
    now=int(time.time())
    last=db.execute('select max(at) from assessment').fetchone()[0]
    if last and now-last<1800:
        return
    report=progress(db,now)
    if report:
        with db:
            db.execute('insert or ignore into assessment values(?,?)',(now,json.dumps(report)))
        print('backlog',json.dumps(report),flush=True)


def index_drafts(db,state,active):
    # Queue hints only. Cache one lookup per waiting draft. A worker never
    # publishes from this index, and a missing file cannot block a claim.
    rows=db.execute("""select key,source from job where live=1 and stage='reinspect'
        and key not in (select key from draft_queue)""").fetchall()
    hints=[]
    for key,raw in rows:
        if key in active:
            continue
        try:
            memo=json.loads((state/key/'review.json').read_bytes())
            plan=memo.get('plan') or {}
            lines=plan.get('lines') or []
            complete=bool(lines and not plan.get('missing') and len(lines)==len(members(raw)))
        except (OSError,ValueError,TypeError,KeyError,AttributeError):
            complete=False
        hints.append((key,int(complete)))
    if hints:
        with db:
            db.executemany('insert or ignore into draft_queue values(?,?)',hints)


def schedule(db,state,inbox,active=()):
    # Fresh evidence is scoped to one exact binding. Ignore incomplete writes,
    # holds, approvals and in-flight work, including a superseded photo key.
    try:
        replies=json.loads(inbox.read_bytes()) if inbox.is_file() else {}
    except (OSError,ValueError):
        replies={}
    if not isinstance(replies,dict):
        replies={}
    candidates=db.execute("""select key,photo,stage,reason,tools,evidence from job
        left join assignment using(key) where live=1 and stage in ('partial','deferred','needs-evidence')
        and key not in (select key from source_wait)""").fetchall()
    with db:
        for key,photo,stage,reason,tools,evidence in candidates:
            if key in active:
                continue
            root=state/key
            proof=root/'verified.json'
            if (root/'approved.json').exists() or (root/'edition.json').exists():
                if stage!='partial' or not proof.exists():
                    continue
            reply=replies.get(key)
            if not isinstance(reply,dict) or not all(isinstance(reply.get(k),str) and 0<len(reply[k])<=3200
                    for k in ('citation','finding')):
                reply=None
            if reply:
                reply={k:reply[k] for k in ('citation','finding')}
            signature=hashlib.sha256(json.dumps(reply,sort_keys=True).encode()).hexdigest() if reply else None
            if signature and db.execute('select 1 from returned_evidence where key=? and digest=?',(key,signature)).fetchone():
                signature=None
                reply=None
            capability=TOOLS
            if proof.exists() and not signature:
                continue
            if tools==capability and (not signature or signature==evidence):
                continue
            if proof.exists():
                # Archive an already verified revision before another offer.
                # A crash during link removal resumes from the immutable copy.
                version=json.loads(proof.read_bytes())['version']
                if not db.execute('select 1 from coverage where key=? and version=?',(key,version)).fetchone():
                    continue
                archive=root/('published-'+version)
                archive.mkdir(exist_ok=True)
                files=['approved','paired','comparison','preview','rehearsal','edition','commit','verified']
                for field in files:
                    original=root/(field+'.json')
                    saved=archive/original.name
                    if original.exists() and not saved.exists():
                        saved.hardlink_to(original)
                for field in files:
                    (root/(field+'.json')).unlink(missing_ok=True)
            if signature:
                db.execute('insert or ignore into returned_evidence values(?,?)',(key,signature))
            if not reply and evidence:
                # A new tool does not invalidate already supplied evidence.
                prior=brief(db,key)
                reply=prior.get('reply') if prior else None
            request=dict(previous=stage,request=reason,tools=capability,reply=reply)
            db.execute('delete from draft_queue where key=?',(key,))
            db.execute('insert or replace into assignment values(?,?,?,?)',
                       (key,capability,signature or evidence,json.dumps(request)))
            db.execute("update job set stage='reinspect',due=0,attempts=0 where key=?",(key,))

    index_drafts(db,state,active)

def brief(db,key):
    row=db.execute('select brief from assignment where key=?',(key,)).fetchone()
    return json.loads(row[0]) if row else None


def decorate(db,report):
    row=db.execute('select report from assessment order by at desc limit 1').fetchone()
    if row:
        report['backlog']=json.loads(row[0])
    covered={}
    for key,climb in db.execute("select key,climb from coverage join job using(key) where live=1 and stage!='verified'"):
        covered.setdefault(key,[]).append(climb)
    for case in report['cases']:
        if case['key'] in covered:
            case['published']=sorted(covered[case['key']])
