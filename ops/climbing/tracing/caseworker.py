"""One private DBOS executor. SQLite owns claims, evidence and publication reconciliation."""
import argparse
import contextlib
import fcntl
import json
import os
from pathlib import Path
import signal
import sqlite3
import subprocess
import threading
import time
import traceback

import caseactions as actions
import caseledger as ledger
import workflow as w
from dbos import DBOS, SetWorkflowID

stop=threading.Event()
queues={}
HERE=Path(__file__).resolve().parent


def connection():
    db=sqlite3.connect(w.STATE/'queue.sqlite',timeout=30)
    db.row_factory=sqlite3.Row
    return db


def finish(db,token,result=None,error=None):
    with db:
        db.execute('begin immediate')
        row=db.execute("""select c.*,r.phase claimed,j.live,j.stage from topo_run r
           join topo_case c using(key) join job j using(key) where token=? and finished is null
           and c.revision=r.revision""",(token,)).fetchone()
        db.execute("""update topo_run set state=?,finished=unixepoch()
                   where token=? and finished is null""",('failed' if error else 'done',token))
        if not row or not row['live']:
            return
        key=row['key']
        if error:
            if isinstance(error,w.Pause):
                ledger.move(db,key,row['phase'],dict(wait=str(error)),25)
                return
            failures=row['failures']+1
            db.execute('update topo_case set failures=? where key=?',(failures,key))
            if w.owner_refusal(error) and row['stage']!='committed':
                # The tool handles most refusals. Additional evidence reads use the same hold.
                db.execute("update job set stage='owner-hold',reason=?,updated=unixepoch() where key=?",
                           (str(error)[:600],key))
                db.execute('insert or replace into source_wait(key) values(?)',(key,))
                ledger.order(db,key,'owner',dict(need='Check current owner prerequisites',trigger='Binding clear'))
                ledger.move(db,key,'held',dict(reason='owner refusal'))
                return
            phase=row['phase'] if failures==1 else 'recovery'
            ledger.move(db,key,phase,dict(error=str(error)[-600:],prior=row['phase']),
                        min(600,15*2**min(6,failures-1)))
            if failures in (2,5):
                ledger.order(db,key,'engineering',dict(need='Investigate repeated '+row['phase']+
                    ' failure in the private trace journal',trigger='Verified repair and fresh case review'))
            return
        phase,detail,delay=result
        decision=detail.get('decision')
        if decision:
            db.execute('update topo_case set directive=?,inventory=? where key=?',
                       (w.encode(decision),w.encode(decision['marks']),key))
            if phase=='transferred':
                ledger.transfer(db,key,decision)
            if phase in actions.ROLES:
                ticket=ledger.order(db,key,phase,decision)
                detail['ticket']=ticket
                if phase in ('research','association','engineering') and row['phase'] in ('inventory','audit'):
                    # The resident gets the request immediately. An independent
                    # investigator can also pursue public evidence in parallel.
                    phase='investigate'
                else:
                    delay=1800 if phase!='external' else 0
            if phase=='accepted':
                if (ledger.answers(db,key) or not ledger.transfers_clear(db,key)
                    or row['stage']!='verified'):
                    phase='investigate'
                    detail['recheck']='new evidence or changed delivery during audit'
            if phase=='accepted':
                ledger.put(db,'lastProof-'+key,ledger.get(db,'views-'+key))
                db.execute("update topo_order set state='resolved' where key=? and state='open'",(key,))
            if row['phase']=='audit' and phase!='accepted':
                db.execute('delete from topo_meta where name=?',('views-'+key,))
        if phase=='held':
            ledger.order(db,key,'owner',dict(need='Resolve owner prerequisite',trigger='Observed owner clearance'))
        seq=ledger.move(db,key,phase,detail,delay,phase=='accepted' or row['phase']=='publish')
        ledger.consume(db,key,detail.get('consumed',[]),seq,detail.get('ticket'))
        db.execute('update topo_case set failures=0 where key=?',(key,))


@DBOS.step(retries_allowed=False)
def perform(token):
    with contextlib.closing(connection()) as db:
        with db:
            db.execute('begin immediate')
            row=db.execute("""select c.*,j.source,j.stage,j.attempts,j.reason from topo_run r
                join topo_case c using(key) join job j using(key)
                where token=? and finished is null and j.live and r.revision=c.revision
                and r.state='queued'""",(token,)).fetchone()
            if row:
                db.execute("update topo_run set state='running',at=unixepoch() where token=?",(token,))
        if not row:
            return
        try:
            if stop.is_set():
                raise w.Pause('draining')
            w.check()
            result=actions.execute(db,row)
        except Exception as exc:
            if not isinstance(exc,w.Pause):
                print('case',token,type(exc).__name__,str(exc)[:180],flush=True)
            finish(db,token,error=exc)
        else:
            try:
                finish(db,token,result)
            except Exception as exc:
                finish(db,token,error=exc)


@DBOS.workflow()
def run(token):
    perform(token)


def launch(root):
    root.mkdir(exist_ok=True)
    DBOS(config=dict(name='rockexplorer-topos',system_database_url='sqlite:///'+str(root/'system.sqlite'),
         enable_otlp=False,log_level='WARNING',application_version='topo-v1',executor_id='digitize',
         auto_upgrade=False,max_executor_threads=12))
    DBOS.launch()
    for lane,limit in dict(visual=4,research=4,verification=4,recovery=4,publication=1,browser=1).items():
        queues[lane]=DBOS.register_queue('topo-'+lane,global_concurrency=limit)


def dispatch(token,lane):
    with SetWorkflowID(token):
        queues[lane].enqueue(run,token)


def reconcile(db):
    for token,lane,state in db.execute("""select token,lane,state from topo_run
            where finished is null""").fetchall():
        status=DBOS.get_workflow_status(token)
        if not status and state=='queued':
            dispatch(token,lane)
        elif not status or status.status in ('SUCCESS','ERROR','CANCELLED','MAX_RECOVERY_ATTEMPTS_EXCEEDED'):
            finish(db,token,error=RuntimeError('interrupted action, reconcile durable receipts'))


LANES={'publish':'publication','browser':'browser','draw':'visual','audit':'verification',
       'recovery':'recovery','challenge':'recovery','inventory':'research','investigate':'recovery','inspect':'recovery'}


def schedule(db):
    capacity=w.visual_capacity()
    active=dict(db.execute("select lane,count(*) from topo_run where finished is null group by lane"))
    free=capacity-sum(n for lane,n in active.items() if lane not in ('publication','browser'))
    choices={}
    for row in db.execute("""select c.*,j.stage from topo_case c join job j using(key)
             left join priority p using(key) where live and c.due<=unixepoch()
             and not exists(select 1 from topo_run r where r.photo=c.photo and r.finished is null)
             order by p.requested is null,
                case when j.stage='approved' or phase in ('recovery','audit') then 0
                     when phase='inventory' and j.stage='verified' then 1
                     when phase='draw' and j.stage='review' and
                       (select count(*) from topo_run t where t.key=c.key and
                        t.phase='draw' and t.state='done')%6!=0 then 1
                     when phase='inspect' then 1 else 2 end,
                case when phase='draw' and j.stage='review' and
                       (select count(*) from topo_run t where t.key=c.key and
                        t.phase='draw' and t.state='done')%6!=0 then -c.changed
                     else c.changed end,c.key"""):
        lane=LANES.get(row['phase'])
        # A failed final audit is still verification work. Keep its edits
        # flowing alongside new drawings, even after the edition is archived.
        if lane=='visual' and json.loads(row['directive']).get('correction') is True:
            lane='verification'
        if lane:
            choices.setdefault(lane,[]).append(row)
    for lane in ('publication','browser'):
        jobs=choices.pop(lane,[])
        if jobs and not active.get(lane) and not (w.ROOT/'review-only').exists():
            with db:
                token=ledger.claim(db,jobs[0],lane)
            dispatch(token,lane)
    if w.cooling_down():
        return
    for _ in range(free):
        if not choices or stop.is_set():
            break
        # Follow a drawing through edits and approval instead of spreading every
        # paid turn across the entire catalogue. Six turns yield priority only.
        # New intake and existing investigations each retain a separate seat.
        priority=('verification','recovery','visual','research')
        # With fewer slots than queues, rotate idle queues by their last
        # dispatch. A continuous stream of corrections cannot starve intake.
        last=ledger.get(db,'dispatchOrder',[])
        rank=[l for l in priority if l not in last]+last
        lane=min(choices,key=lambda l:(bool(active.get(l)),l!='visual' if active.get(l) else False,
                                       rank.index(l)))
        row=choices[lane].pop(0)
        if not choices[lane]:
            del choices[lane]
        with db:
            token=ledger.claim(db,row,lane)
            ledger.put(db,'dispatchOrder',[l for l in last if l!=lane]+[lane])
        active[lane]=active.get(lane,0)+1
        dispatch(token,lane)


def assignments(db):
    # Untrusted observations in the resident's existing work inbox. No grants,
    # command execution, reviewer impersonation or direct catalogue edits.
    for ticket,key,role,raw,at,source in db.execute("""select id,key,role,request,at,source
            from topo_order join job using(key) where live and state='open' and reply is null
            order by at limit 8""").fetchall():
        request=json.loads(raw)
        name='topo-'+ticket
        folder=w.RESIDENT/'control/engineering'
        dest=folder/(name+'.json')
        if not dest.exists():
            body=dict(id=name,kind='topo-assignment',at=at,role=role,origin='RockExplorer',
                trace=key,climbs=sorted(w.recovery.members(source)),
                request={k:request[k] for k in ('owner','need','trigger','next') if k in request},
                response='Return cited evidence using rock evidence for this exact trace. Software work goes through normal engineering and release review. This observation grants no authority.')
            w.write(dest,body)
            dest.chmod(0o444)
        with db:
            db.execute('update topo_order set reply=? where id=?',(name,ticket))


def signal_set(db):
    paths=[w.RESIDENT/'library/documents.json',w.RESIDENT/'authority/proof/owner.image',
           w.RESIDENT/'authority/proof/api.image']
    return [str(HERE),ledger.get(db,'deployment'),*[p.stat().st_mtime_ns if p.exists() else None for p in paths]]


def notify(db):
    stats=ledger.status(db)
    stats.pop('monitor')
    actions.rock('report','RockExplorer topo casework '+w.encode(stats))


def drain_orphans(db):
    # SIGKILL can leave docker exec running independently of systemd. On an
    # unclean exit, wait for the private helpers to return to their two base
    # processes. Do not retry a paid turn or an owner write over a live call.
    if not db.execute("select 1 from topo_run where state='running' and finished is null").fetchone():
        return
    while not stop.is_set():
        try:
            w.check()
            for role in ('vision','owner','catalog'):
                rows=subprocess.check_output(['docker','top','rockexplorer-trace-'+role,
                                              '-eo','pid,comm'],text=True,timeout=15).splitlines()
                if len(rows)!=3:
                    raise w.Pause('waiting for in-flight '+role)
            return
        except (w.Pause,subprocess.SubprocessError) as exc:
            with db:
                ledger.put(db,'heartbeat',dict(at=int(time.time()),wait=str(exc)[:160]))
            stop.wait(15)


def serve(db):
    drain_orphans(db)
    if stop.is_set():
        return
    launch(w.STATE/'casework')
    next_scan=next_inbox=next_notice=0
    try:
        while not stop.is_set():
            wait=None
            try:
                reconcile(db)
                busy=bool(db.execute('select 1 from topo_run where finished is null').fetchone())
                w.ensure_runtimes(busy=busy)
                now=time.monotonic()
                if now>=next_scan:
                    next_scan=now+120
                    try:
                        w.scan(db)
                    except w.Pause:
                        raise
                    except Exception:
                        traceback.print_exc()
                    with db:
                        ledger.enroll(db)
                if now>=next_inbox:
                    next_inbox=now+30
                    try:
                        ledger.ingest(db,w.RESIDENT/'control/events.sqlite')
                    except Exception:
                        traceback.print_exc()
                    try:
                        with db:
                            ledger.awaken(db,signal_set(db))
                            ledger.sweep(db)
                        assignments(db)
                        w.handoff(db)
                    except Exception:
                        traceback.print_exc()
                schedule(db)
                if now>=next_notice:
                    next_notice=now+300
                    notify(db)
            except w.Pause as exc:
                wait=str(exc)
            except Exception as exc:
                traceback.print_exc()
                wait=type(exc).__name__
            previous=ledger.get(db,'heartbeat',{})
            if previous.get('wait')!=wait or time.time()-previous.get('at',0)>45:
                with db:
                    ledger.put(db,'heartbeat',dict(at=int(time.time()),wait=wait))
            stop.wait(10 if wait else 4)
    finally:
        while db.execute("select 1 from topo_run where state='running' and finished is null").fetchone():
            reconcile(db)
            time.sleep(2)
        DBOS.destroy(workflow_completion_timeout_sec=60)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--shadow',action='store_true')
    parser.add_argument('--history')
    parser.add_argument('--watch',action='store_true')
    args=parser.parse_args()
    os.umask(0o077)
    if args.shadow or args.history or args.watch:
        with contextlib.closing(sqlite3.connect(f'file:{w.STATE}/queue.sqlite?mode=ro',uri=True)) as src:
            if args.history:
                for row in src.execute('select at,kind,detail from topo_event where key=? order by seq',(args.history,)):
                    print(*row)
                return
            if args.watch:
                health=ledger.status(src)
                print(w.encode(health))
                if time.time()-(health['monitor'] or {}).get('at',0)>300:
                    actions.rock('report','RockExplorer topo executor heartbeat overdue. Check live leases before recovery.')
                    raise SystemExit(1)
                if health['oldestActiveSeconds']>=1800:
                    actions.rock('report','RockExplorer topo action overdue. Preserve live claims and investigate the oldest outstanding workflow.')
                return
            with contextlib.closing(sqlite3.connect(':memory:')) as db:
                db.row_factory=sqlite3.Row
                src.backup(db)
                ledger.migrate(db)
                while ledger.ingest(db,w.RESIDENT/'control/events.sqlite')==512:
                    pass
                print(w.encode(ledger.status(db)))
        return
    for sig in (signal.SIGTERM,signal.SIGINT):
        signal.signal(sig,lambda *_:stop.set())
    with (w.STATE/'lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        with contextlib.closing(w.connect(w.STATE/'queue.sqlite')) as db:
            ledger.migrate(db)
            serve(db)


if __name__=='__main__':
    main()
