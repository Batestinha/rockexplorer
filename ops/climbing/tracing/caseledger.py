"""Private event journal and transactional outbox. Only exact source keys may consume evidence."""
from contextlib import closing
import json
import sqlite3
import time
import uuid

import recovery
from workflow import encode

SCHEMA="""
CREATE TABLE IF NOT EXISTS topo_scope(photo text primary key, cohort text, enrolled integer);
CREATE TABLE IF NOT EXISTS topo_link(photo text, climb text, primary key(photo,climb));
CREATE TABLE IF NOT EXISTS topo_transfer(
 photo text, climb text, destination text, evidence text, primary key(photo,climb));
CREATE TABLE IF NOT EXISTS topo_case(
 key text primary key, photo text, phase text, revision integer default 0,
 due integer default 0, changed integer, progress integer, inventory text default '[]',
 directive text default '{}', failures integer default 0, proof text, alarm integer default 0);
CREATE INDEX IF NOT EXISTS topo_by_phase ON topo_case(phase,due);
CREATE TABLE IF NOT EXISTS topo_event(
 seq integer primary key, key text, at integer, kind text, detail text);
CREATE INDEX IF NOT EXISTS topo_by_case ON topo_event(key,seq);
CREATE TABLE IF NOT EXISTS topo_order(
 id text primary key, key text, at integer, role text, request text, state text, reply text);
CREATE TABLE IF NOT EXISTS topo_reply(
 id integer primary key, key text, at integer, detail text, consumed integer);
CREATE TABLE IF NOT EXISTS topo_run(
 token text primary key, key text, photo text, revision integer, phase text,
 lane text, state text, at integer, finished integer);
CREATE INDEX IF NOT EXISTS topo_turns ON topo_run(key,phase,state);
CREATE UNIQUE INDEX IF NOT EXISTS topo_one ON topo_run(photo) WHERE finished IS NULL;
CREATE TABLE IF NOT EXISTS topo_meta(name text primary key,value text);
"""

def get(db,name,default=None):
    row=db.execute('select value from topo_meta where name=?',(name,)).fetchone()
    return json.loads(row[0]) if row else default


def put(db,name,value):
    db.execute('insert or replace into topo_meta values(?,?)',(name,encode(value)))


def log(db,key,kind,detail):
    return db.execute('insert into topo_event(key,at,kind,detail) values(?,unixepoch(),?,?)',
                      (key,kind,encode(detail))).lastrowid


def migrate(db):
    db.executescript(SCHEMA)
    with db:
        db.execute('begin immediate')
        if get(db,'cutover') is None:
            db.execute("insert into topo_scope select distinct photo,'original',unixepoch() from baseline")
            db.execute('insert into topo_link select photo,climb from baseline')
            enroll(db,'cutover')
            put(db,'cutover',int(time.time()))
            log(db,None,'cutover',status(db))
        else:
            enroll(db)


def enroll(db,cohort='later'):
    # Do not silently drop a photo when its last public binding disappears.
    db.execute("""insert or ignore into topo_scope select photo,?,unixepoch()
                from job where live=1 and stage!='verified'""",(cohort,))
    for row in db.execute("""select j.*,s.observation from job j join topo_scope using(photo)
            left join source_wait s using(key) left join topo_case c using(key)
            where j.live and c.key is null""").fetchall():
        key,photo,stage=row['key'],row['photo'],row['stage']
        db.executemany('insert or ignore into topo_link values(?,?)',
                       [(photo,c) for c in recovery.members(row['source'])])
        phase=('publish' if stage in ('committed','ready','publication-review','readback-review')
               else 'draw' if stage=='approved' else 'inventory')
        if stage in ('owner-hold','binding-review') or row['observation']:
            phase='held'
        db.execute("""insert into topo_case(key,photo,phase,changed,progress)
                    values(?,?,?,unixepoch(),unixepoch())""",(key,photo,phase))
        log(db,key,'admitted',dict(stage=stage,phase=phase,reason=row['reason']))
        if phase=='held':
            order(db,key,'binding' if stage=='binding-review' else 'owner',
                  dict(need=row['observation'] or row['reason'] or 'Reconcile incomplete membership',
                       trigger='New owner observation clearing this binding or a corrected binding'))
    for key,phase,stage,held in db.execute("""select c.key,c.phase,j.stage,s.key from topo_case c
            join job j using(key) left join source_wait s using(key)
            where live and c.key not in (select key from topo_run where finished is null)
            and (phase='held' or stage in ('binding-review','owner-hold') or s.key is not null)""").fetchall():
        if held or stage in ('binding-review','owner-hold'):
            if phase!='held':
                move(db,key,'held',dict(reason=stage))
        elif phase=='held':
            move(db,key,'inventory',dict(reason='owner observation cleared'))
    db.execute("""update topo_order set state='resolved' where role in ('owner','binding')
        and state='open' and key in (select key from topo_case join job using(key)
        where live and phase!='held' and stage not in ('owner-hold','binding-review')
        and not exists(select 1 from source_wait s where s.key=topo_case.key))""")
    # A formerly inactive binding may return. Its old acceptance is no longer current.
    for key,phase,live in db.execute("""select key,phase,live from topo_case join job using(key)
             where (live=0 and phase!='superseded') or (live=1 and phase='superseded')""").fetchall():
        move(db,key,'inventory' if live else 'superseded',dict(prior=phase))


def order(db,key,role,request):
    db.execute("update topo_order set state='superseded' where key=? and role=? and state='open'",(key,role))
    ticket=uuid.uuid4().hex
    db.execute("insert into topo_order values(?,?,unixepoch(),?,?,'open',null)",
               (ticket,key,role,encode(request)))
    log(db,key,'assigned',dict(ticket=ticket,role=role,request=request))
    return ticket


def move(db,key,phase,detail,delay=0,progress=False):
    db.execute("""update topo_case set phase=?,revision=revision+1,changed=unixepoch(),
        due=unixepoch()+?,progress=case when ? then unixepoch() else progress end
        where key=?""",(phase,delay,progress,key))
    return log(db,key,phase,detail)


def ingest(db,path):
    cursor=get(db,'inbox',0)
    with closing(sqlite3.connect(f'file:{path}?mode=ro',uri=True)) as src:
        rows=src.execute("""select id,at,kind,detail from event where id>? and
                    kind in ('evidence','deployment') order by id limit 512""",(cursor,)).fetchall()
    with db:
        for i,at,kind,raw in rows:
            if kind=='deployment':
                put(db,'deployment',i)
                continue
            try:
                envelope=json.loads(raw)
                body=json.loads(envelope['description'])
                key=body['trace']
                if not isinstance(key,str) or not all(isinstance(body[k],str) and
                    0<len(body[k].strip())<=3200 for k in ('citation','finding')):
                    continue
                row=db.execute('select source from job where key=?',(key,)).fetchone()
                if not row or envelope['owner'] not in recovery.members(row[0]):
                    continue
            except (ValueError,TypeError,KeyError):
                continue
            db.execute('insert or ignore into topo_reply values(?,?,?,?,null)',(i,key,at,raw))
            log(db,key,'received',dict(id=i))
        if rows:
            put(db,'inbox',rows[-1][0])
    return len(rows)


def answers(db,key):
    return [dict(json.loads(json.loads(raw)['description']),id=i) for i,raw in db.execute(
        'select id,detail from topo_reply where key=? and consumed is null order by id',(key,))]


def consume(db,key,ids,seq,new_ticket=None):
    db.executemany('update topo_reply set consumed=? where key=? and id=? and consumed is null',
                   [(seq,key,i) for i in ids])
    if ids:
        db.execute("""update topo_order set state='answered',reply=? where key=? and state='open'
                   and role in ('research','engineering','association','external')
                   and id is not ?""",(encode(ids),key,new_ticket))


def awaken(db,signal):
    # Replies racing a turn remain unread until a later recorded decision cites their IDs.
    prior=get(db,'signal')
    for key,phase,unread in db.execute("""select c.key,c.phase,exists(
              select 1 from topo_reply r where r.key=c.key and consumed is null)
              from topo_case c join job using(key) where live and phase in
              ('research','engineering','external','association','accepted')
              and c.key not in (select key from topo_run where finished is null)""").fetchall():
        if unread or (prior and phase!='accepted' and signal!=prior):
            move(db,key,'investigate',dict(reason='new evidence' if unread else 'capability or source change'))
    for key, in db.execute('''select c.key from topo_case c join job j using(key)
            join topo_transfer t on t.photo=c.photo where j.live and c.phase='transferred'
            and exists(select 1 from topo_case d join job k using(key)
                where k.live and d.photo=t.destination and d.phase='accepted')''').fetchall():
        if transfers_clear(db,key):
            move(db,key,'investigate',dict(reason='destination accepted'))
    for key, in db.execute('''select distinct c.key from topo_case c join job j using(key)
            join topo_transfer t on t.photo=c.photo where j.live and c.phase='accepted' ''').fetchall():
        if not transfers_clear(db,key):
            move(db,key,'investigate',dict(reason='destination changed'))
    if prior!=signal:
        put(db,'signal',signal)


def claim(db,row,lane):
    token='topo-'+uuid.uuid4().hex
    db.execute("""insert into topo_run values(?,?,?,?,?,?,'queued',unixepoch(),null)""",
               (token,row['key'],row['photo'],row['revision'],row['phase'],lane))
    log(db,row['key'],'queued',dict(token=token,phase=row['phase'],lane=lane))
    return token


def status(db):
    phases=dict(db.execute("""select coalesce(phase,'lost-binding'),count(*) from topo_scope s
      left join job j on s.photo=j.photo and j.live left join topo_case c on c.key=j.key
      where cohort!='later' group by 1"""))
    counts=dict(db.execute('select cohort,count(*) from topo_scope group by 1'))
    n=counts.get('original',0)+counts.get('cutover',0)
    last=db.execute("select max(at) from topo_event where kind='accepted'").fetchone()[0]
    now=int(time.time())
    scalar=lambda q: db.execute(q).fetchone()[0]
    unverified=scalar("""select count(*) from topo_link l join topo_scope s using(photo)
        where cohort!='later' and not exists(select 1 from job j join coverage v using(key)
            where j.live and j.photo=coalesce((select destination from topo_transfer t
            where t.photo=l.photo and t.climb=l.climb),l.photo) and v.climb=l.climb)""")
    return dict(complete=bool(n and n==phases.get('accepted') and not unverified),
        openLinks=unverified,scope=n,cohorts=counts,phases=phases,accepted=phases.get('accepted',0),
        outstanding=n-phases.get('accepted',0),lastCompletion=last,
        secondsWithoutCompletion=now-(last or get(db,'cutover',now)),
        active=dict(db.execute("select lane,count(*) from topo_run where finished is null group by lane")),
        replies=scalar('select count(*) from topo_reply'),
        consumed=scalar('select count(*) from topo_reply where consumed is not null'),
        openOrders=dict(db.execute("""select role,count(*) from topo_order join job using(key)
                               where live and state='open' group by role""")),
        marks=scalar('select coalesce(sum(json_array_length(inventory)),0) from topo_case join job using(key) where live'),
        oldestActiveSeconds=scalar('select coalesce(unixepoch()-min(at),0) from topo_run where finished is null'),
        lastHour=dict(db.execute('''select kind,count(*) from topo_event where at>unixepoch()-3600
                and kind in ('accepted','intervention','received','assigned') group by kind''')),
        monitor=get(db,'heartbeat'))


def project(db,report):
    cases={item['key']:item for item in report['cases']}
    for key,source,phase,changed,directive in db.execute("""select key,source,phase,changed,directive
            from topo_case join job using(key) where live and phase!='accepted'"""):
        if phase=='held':
            continue
        if phase in ('research','association','external','engineering'):
            brief=json.loads(directive)
            text=' '.join(str(brief.get(k,'')) for k in ('owner','need','trigger'))
            cases[key]=dict(key=key,state='needs-evidence',updated=changed,
                            climbs=sorted(recovery.members(source)),evidence=text[:600])
        elif phase in ('browser','audit','publish'):
            cases.pop(key,None)
    for key,source,started in db.execute('''select key,source,at from topo_run join job using(key)
            where live and finished is null and at<unixepoch()-1800'''):
        cases.setdefault(key,dict(key=key,state='check-progress',updated=started,
                                   climbs=sorted(recovery.members(source))))
    stats=status(db)
    report['cases']=list(cases.values())
    backlog=report.setdefault('backlog',{})
    backlog.update(openPhotos=stats['outstanding'],cohortOpen=stats['outstanding'],
                   completedPhotos=stats['accepted'],openLinks=stats['openLinks'],cohortLinks=stats['openLinks'],
                   lastProgress=stats['lastCompletion'] or get(db,'cutover'),
                   stalledSeconds=stats['secondsWithoutCompletion']//60*60,
                   secondsWithoutCompletion=stats['secondsWithoutCompletion']//60*60,
                   waiting=sum(stats['phases'].get(phase,0) for phase in
                               ('research','association','external','held','engineering','transferred','lost-binding')))
    # This counter measures route readbacks, independently of photo acceptance.
    backlog['verifiedLinks']=db.execute('''select count(*) from topo_link join topo_scope using(photo)
        where cohort!='later' ''').fetchone()[0]-stats['openLinks']
    if 'readbacks' in report:
        report['readbacks']=[item for item in report['readbacks'] if item['key'] not in cases]


def sweep(db):
    # A reply deadline changes who investigates, never whether a photo is resolved.
    for key,phase,changed in db.execute("""select key,phase,changed from topo_case c join job using(key)
            where live and phase in ('research','association','engineering')
            and c.due<=unixepoch() and key not in (select key from topo_run where finished is null)""").fetchall():
        move(db,key,'recovery',dict(reason='assignment overdue',role=phase,since=changed))
    stats=status(db)
    if stats['outstanding'] and stats['secondsWithoutCompletion']>=1800:
        now=int(time.time())
        if get(db,'intervention',0)+900<=now:
            # One independent whole-backlog investigation at a time. Never reset
            # this clock on fractional progress or consume any owner hold.
            row=db.execute("""select key from topo_case join job using(key) join topo_scope using(photo)
                where live and cohort!='later' and phase in ('research','engineering','association',
                'investigate','draw','inventory','challenge') and key not in
                (select key from topo_run where finished is null)
                order by alarm,progress limit 1""").fetchone()
            if row:
                move(db,row[0],'recovery',dict(reason='no whole-photo completion',stats=stats))
                db.execute('update topo_case set alarm=unixepoch() where key=?',row)
            if row and stats['secondsWithoutCompletion']>=3600:
                order(db,row[0],'engineering',dict(need='Diagnose whole-photo delivery stall across the cohort, including recurring tool and evidence gaps',
                    trigger='Re-run affected cases after the repair is deployed and verify in the viewers'))
            log(db,None,'intervention',stats)
            put(db,'intervention',now)

def transfers_clear(db,key):
    # A corrected membership must not lose any climb inherited from this photo.
    photo,source=db.execute('select photo,source from job where key=?',(key,)).fetchone()
    inherited={r[0] for r in db.execute('select climb from topo_link where photo=?',(photo,))}
    missing=inherited-recovery.members(source)
    for climb in missing:
        row=db.execute("""select j.source from topo_transfer t join job j on j.photo=t.destination
            join topo_case c using(key) join coverage v using(key)
            where j.live and c.phase='accepted' and t.photo=? and t.climb=? and v.climb=t.climb""",
            (photo,climb)).fetchone()
        if not row or climb not in recovery.members(row[0]):
            return False
    return True


def transfer(db,key,decision):
    photo,source=db.execute('select photo,source from job where key=?',(key,)).fetchone()
    old={r[0] for r in db.execute('select climb from topo_link where photo=?',(photo,))}
    for item in decision['transfers']:
        dest,climb=item['photo'],item['climb']
        row=db.execute('select source from job where photo=? and live',(dest,)).fetchone()
        if (not row or dest==photo or climb not in old-recovery.members(source)
            or climb not in recovery.members(row[0]) or not str(item.get('citation') or '').strip()):
            raise ValueError('transfer requires corrected owner bindings, citation and destination')
        db.execute('insert or replace into topo_transfer values(?,?,?,?)',
                   (photo,climb,dest,encode(item)))
        db.execute("insert or ignore into topo_scope values(?,'later',unixepoch())",(dest,))
    enroll(db)
