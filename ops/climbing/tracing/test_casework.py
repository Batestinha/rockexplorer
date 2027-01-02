"""Fault injection for the private dispatcher. No live RPCs or catalogue mutations."""
import base64
import contextlib
import json
from pathlib import Path
import sqlite3
import tempfile
import time
import unittest
from unittest.mock import patch
import uuid

import caseactions as a
import caseledger as l
import workflow as w
try:
    import caseworker as c
except ModuleNotFoundError as e:
    if e.name!='dbos':
        raise
    c=None


class Ledger(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.enterContext(patch.object(w,'STATE',self.root))
        self.enterContext(patch.object(w,'RESIDENT',self.root))
        self.enterContext(patch.object(w,'ROOT',self.root))
        self.db=w.connect(w.STATE/'queue.sqlite')
        self.addCleanup(self.db.close)
        self.photo=w.sha(b'marked')
        self.key=self.add(self.photo,'verified')
        self.db.execute('insert into baseline values(?,?)',(self.photo,'one'))
        self.db.commit()
        self.inbox=self.root/'events.sqlite'
        self.src=sqlite3.connect(self.inbox)
        self.addCleanup(self.src.close)
        self.src.execute('create table event(id integer primary key,at,kind,detail)')

    def add(self,photo,stage,ids=('one',)):
        source=dict(photo=photo,parent='parent',climbs=[dict(id=i) for i in ids])
        key=w.digest(source)
        with self.db:
            self.db.execute('insert into job(key,photo,source,stage,updated) values(?,?,?,?,unixepoch())',
                            (key,photo,w.encode(source),stage))
        return key

    def send(self,key,owner='one'):
        message=dict(owner=owner,description=w.encode(dict(trace=key,citation='page 11',finding='look closer')))
        with self.src:
            self.src.execute("insert into event values(null,unixepoch(),'evidence',?)",(w.encode(message),))

    def test_cutover_and_disappearing_binding(self):
        self.add('old','verified')
        held=self.add('held','owner-hold')
        self.add('unbound','binding-review')
        l.migrate(self.db)
        self.add('late','pending')
        l.migrate(self.db)
        stats=l.status(self.db)
        self.assertEqual(stats['scope'],3)
        self.assertEqual(stats['cohorts'],dict(original=1,cutover=2,later=1))
        self.assertEqual(stats['phases']['held'],2)
        self.db.execute('update job set live=0 where key=?',(self.key,))
        l.enroll(self.db)
        self.assertEqual(l.status(self.db)['phases']['lost-binding'],1)
        self.send(held)
        l.ingest(self.db,self.inbox)
        l.awaken(self.db,'changed')
        self.assertEqual(l.status(self.db)['phases']['held'],2)

    def test_cleared_hold_retires_only_its_request(self):
        cleared=self.add('cleared','owner-hold')
        self.add('held','binding-review')
        l.migrate(self.db)
        with self.db:
            self.db.execute("update job set stage='waiting-owner' where key=?",(cleared,))
            l.enroll(self.db)
        self.assertEqual(l.status(self.db)['openOrders'],{'binding':1})
        self.assertEqual(l.status(self.db)['accepted'],0)

    def test_reply_race_exact_binding_and_replay(self):
        l.migrate(self.db)
        self.send(self.key)
        self.send(self.key,'wrong')
        self.send('wrong')
        l.ingest(self.db,self.inbox)
        self.assertEqual(len(l.answers(self.db,self.key)),1)
        self.send(self.key)
        l.ingest(self.db,self.inbox)
        seq=l.move(self.db,self.key,'research',dict(consumed=[1]),100)
        l.consume(self.db,self.key,[1],seq)
        l.awaken(self.db,'same')
        self.assertEqual(l.status(self.db)['phases'],{'investigate':1})
        l.put(self.db,'inbox',0)
        l.ingest(self.db,self.inbox)
        self.assertEqual([x['id'] for x in l.answers(self.db,self.key)],[4])

    def test_unknown_ink_survives_omission(self):
        l.migrate(self.db)
        mark=dict(kind='unknown',at='right',climbs=[],why='extra mark')
        seq=l.log(self.db,self.key,'investigate',dict(decision=dict(marks=[mark])))
        l.log(self.db,self.key,'draw',dict(decision=dict(marks=[])))
        self.assertEqual(a.unresolved(self.db,self.key),{f'{seq}-0':mark})
        self.assertFalse(a.inventory([mark],{'one'}))

    def test_alarm_independent_of_partial_receipts(self):
        l.migrate(self.db)
        l.put(self.db,'cutover',int(time.time())-3600)
        w.recovery.receipt(self.db,self.key,dict(lines=[dict(climbId='one')],version='v'))
        l.sweep(self.db)
        self.assertEqual(l.status(self.db)['phases'],{'recovery':1})
        self.assertEqual(l.status(self.db)['accepted'],0)

    def test_transfer_requires_destination_acceptance(self):
        self.db.execute('insert into baseline values(?,?)',(self.photo,'two'))
        target=self.add('new','verified',['two'])
        l.migrate(self.db)
        l.transfer(self.db,self.key,dict(transfers=[dict(photo='new',climb='two',citation='p. 7')]))
        self.assertFalse(l.transfers_clear(self.db,self.key))
        w.recovery.receipt(self.db,target,dict(lines=[dict(climbId='two')],version='v'))
        self.assertFalse(l.transfers_clear(self.db,self.key))
        l.move(self.db,target,'accepted',{})
        self.assertTrue(l.transfers_clear(self.db,self.key))

    def test_interrupted_rotation_retains_approved_files(self):
        version=str(uuid.uuid4())
        root=self.root/self.key
        root.mkdir()
        w.write(root/'verified.json',dict(version=version))
        w.write(root/'edition.json',dict(trace=dict(version=version)))
        with self.assertRaises(ValueError):
            a.archive(self.db,self.key,root)
        w.recovery.receipt(self.db,self.key,dict(lines=[dict(climbId='one')],version=version))
        a.archive(self.db,self.key,root)
        a.archive(self.db,self.key,root)
        self.assertFalse((root/'edition.json').exists())
        self.assertTrue((root/('published-'+version)/'edition.json').exists())

    @unittest.skipUnless(c,'install requirements-casework.lock for durable workflow tests')
    def test_queue_recovery_and_fairness(self):
        for lane in ['publish','draw','recovery','audit','browser','inventory']:
            self.add(lane,'pending')
        l.migrate(self.db)
        with self.db:
            self.db.execute('update topo_case set phase=photo where key!=?',(self.key,))
        with patch.object(w,'visual_capacity',return_value=4),patch.object(c,'dispatch') as submit:
            c.schedule(self.db)
            self.assertEqual({call.args[1] for call in submit.call_args_list},set(c.LANES.values()))
            c.schedule(self.db)
            self.assertEqual(submit.call_count,6)
            token=submit.call_args_list[0].args[0]
            c.finish(self.db,token,error=w.Pause('pressure'))
            c.finish(self.db,token,('accepted',{},0))
            self.assertEqual(l.status(self.db)['accepted'],0)

    @unittest.skipUnless(c,'install requirements-casework.lock for durable workflow tests')
    def test_durable_delivery_through_both_viewers(self):
        root=w.STATE/self.key
        root.mkdir()
        trace=dict(lines=[dict(climbId='one')],version='v',clean='clean')
        w.write(root/'original.jpg',b'marked')
        w.write(root/'edition.json',dict(trace=trace))
        w.write(root/'verified.json',dict(version='v'))
        l.migrate(self.db)
        calls=[]
        def rpc(op,body):
            if op=='jobs':
                return dict(holds=[],admission='clear',browserInspections=[],activeBrowser={'ticket':'other'},heavySlot='shared')
            self.assertEqual(op,'browser')
            app=body[0]['app']
            calls.append(app)
            return dict(run='demo',ticket='receipt',views=[dict(app=app,selected='one',media=[dict(sha256='clean')],
                captureDigest=w.sha(b'view'),image=base64.b64encode(b'view').decode()) for _ in body])
        def adapter(role,**kw):
            if role=='owner':
                return dict(version='v',pages=[dict(id=i) for i in ('parent','one')])
            self.assertEqual(role,'vision')
            return dict(action='accept' if len(kw['images'])==5 else 'verify',reason='visible',next='check',
                marks=[dict(at='left',kind='route',climbs=['one'],why='visible')])
        with patch.object(w,'visual_capacity',return_value=4),patch.object(w,'check'),\
                patch.object(a,'rock',side_effect=rpc),patch.object(w,'invoke',side_effect=adapter):
            c.launch(self.root/'casework')
            try:
                for _ in range(160):
                    c.reconcile(self.db)
                    c.schedule(self.db)
                    if l.status(self.db)['accepted']:
                        break
                    time.sleep(.15)
                self.assertEqual(calls,['rockdb','rockdev'])
                self.assertEqual(l.status(self.db)['accepted'],1)
                self.assertEqual(l.status(self.db)['active'],{})
            finally:
                c.DBOS.destroy(workflow_completion_timeout_sec=10)

    def test_browser_reservation_without_submission_recovers(self):
        root=w.STATE/self.key
        root.mkdir()
        trace=dict(lines=[dict(climbId='one')],version='v',clean='clean')
        w.write(root/'edition.json',dict(trace=trace))
        l.migrate(self.db)
        row=dict(key=self.key)
        name='views-'+self.key
        with patch.object(a,'rock') as rpc,patch.object(a,'verify_owner'):
            rpc.return_value=dict(holds=[],admission='clear',browserInspections=[],heavySlot='free')
            a.reserve_screens(self.db,self.key,'rockdb',dict(version='v',visits={}),{},dict(trace=trace))
            self.assertEqual(a.browser(self.db,row,{},root)[2],10)
            with patch.object(a.time,'time',return_value=time.time()+91):
                self.assertIn('expiredReservation',a.browser(self.db,row,{},root)[1])
            self.assertEqual(l.get(self.db,name)['visits'],{})
            self.assertEqual(rpc.call_count,1)
            rpc.side_effect=[rpc.return_value,dict(queued='fresh')]
            a.browser(self.db,row,{},root)
            self.assertEqual(l.get(self.db,name)['visits']['rockdb']['ticket'],'fresh')

    def test_browser_ticket_survives_lost_ack(self):
        root=w.STATE/self.key
        root.mkdir()
        trace=dict(lines=[dict(climbId='one')],version='v',clean='clean')
        w.write(root/'edition.json',dict(trace=trace))
        l.migrate(self.db)
        (w.RESIDENT/'jobs/active').mkdir(parents=True)
        replies=[]
        def rpc(op,body):
            if op=='jobs':
                return dict(holds=[],admission='clear',browserInspections=[],activeBrowser={'ticket':'other'},heavySlot='shared')
            replies.append(body)
            if isinstance(body,list):
                path=w.RESIDENT/'jobs/active'/w.sha(b'browser'+w.encode(body).encode())
                w.write(path,'returned')
                raise TimeoutError()
            return dict(queued=body['ticket'])
        with patch.object(a,'rock',side_effect=rpc),patch.object(a,'verify_owner'):
            with self.assertRaises(TimeoutError):
                a.browser(self.db,dict(key=self.key),{},root)
            a.browser(self.db,dict(key=self.key),{},root)
        self.assertEqual(len(replies),2)
        self.assertEqual(replies[1],dict(ticket='returned'))

    @unittest.skipUnless(c,'install requirements-casework.lock for durable workflow tests')
    def test_resume_after_process_death(self):
        import subprocess,sys
        l.migrate(self.db)
        row=self.db.execute('select * from topo_case').fetchone()
        with self.db:
            token=l.claim(self.db,row,'research')
        script="""import caseworker as c,sys,time,os
from pathlib import Path
c.w.STATE=Path(sys.argv[1])
c.w.check=lambda: None
db=c.connection()
def work(db,row):
    if sys.argv[2]=='interrupt':
        (c.w.STATE/'first').touch()
        os._exit(17)
    raise AssertionError('must reconcile the earlier claim')
c.actions.execute=work
c.launch(c.w.STATE/'casework')
for _ in range(120):
    c.reconcile(db)
    if not c.ledger.status(db)['active']: break
    time.sleep(.15)
c.DBOS.destroy()
"""
        for mode,expected in [('interrupt',17),('resume',0)]:
            p=subprocess.run([sys.executable,'-B','-c',script,str(w.STATE),mode],
                             cwd=Path(__file__).parent,timeout=32,capture_output=True)
            self.assertEqual(p.returncode,expected,p.stderr[-800:])
        self.assertTrue((w.STATE/'first').exists())
        self.assertEqual(l.status(self.db)['active'],{})
        self.assertEqual(self.db.execute('select state from topo_run where token=?',(token,)).fetchone()[0],'failed')
        last=self.db.execute('select detail from topo_event order by seq desc limit 1').fetchone()[0]
        self.assertIn('interrupted action',last)

    def test_reply_does_not_close_new_assignment(self):
        l.migrate(self.db)
        first=l.order(self.db,self.key,'research',dict(need='first'))
        follow=l.order(self.db,self.key,'association',dict(need='another question'))
        l.consume(self.db,self.key,[1],2,follow)
        self.assertEqual(dict(self.db.execute('select id,state from topo_order')),
                         {first:'answered',follow:'open'})

    @unittest.skipUnless(c,'install requirements-casework.lock for durable workflow tests')
    def test_evidence_arriving_during_audit_prevents_acceptance(self):
        l.migrate(self.db)
        with self.db:
            l.move(self.db,self.key,'audit',{})
            token=l.claim(self.db,self.db.execute('select * from topo_case').fetchone(),'verification')
        self.send(self.key)
        l.ingest(self.db,self.inbox)
        c.finish(self.db,token,('accepted',dict(decision=dict(marks=[])),0))
        self.assertEqual(l.status(self.db)['phases'],{'investigate':1})
        self.assertEqual(l.status(self.db)['consumed'],0)

    def test_only_one_visit_waits_on_the_shared_queue(self):
        l.migrate(self.db)
        (w.RESIDENT/'jobs/inputs').mkdir(parents=True)
        (w.RESIDENT/'jobs/results').mkdir(parents=True)
        l.put(self.db,'views-'+self.key,dict(visits=dict(rockdb=dict(ticket='abc'))))
        (w.RESIDENT/'jobs/inputs/abc').touch()
        self.assertTrue(a.waiting_visit(self.db))
        (w.RESIDENT/'jobs/results/abc').touch()
        self.assertFalse(a.waiting_visit(self.db))

    def test_related_images_preserve_hash_and_strip_transport_wrapping(self):
        image=b'guide view'*20
        with patch.object(a,'rock',return_value=base64.encodebytes(image).decode()):
            self.assertEqual(base64.b64decode(a.related_bytes('one',w.sha(image)),validate=True),image)
            with self.assertRaises(ValueError):
                a.related_bytes('one',w.sha(b'wrong'))

    def test_disputed_resolution_preserves_investigation(self):
        claims={'173-0':dict(at='left',kind='unknown',climbs=[])}
        proposal=dict(id='173-0',kind='route',why='other panel',climbs=['missing'])
        answer=dict(action='association',resolutions=[proposal],
                    marks=[dict(at='left',kind='route',climbs=['missing'],why='other panel')])
        self.assertFalse(a.reconcile_marks(answer,claims,{'one'}))
        self.assertEqual(answer['action'],'association')
        self.assertEqual(answer['disputed'],[proposal])
        self.assertEqual(answer['marks'][0]['proposed'],['missing'])
        self.assertIn('173-0',claims)
        proposal=dict(id='173-0',kind='route',why='matched key',climbs=['one'])
        decision=dict(marks=[dict(at='left',kind='route',climbs=['one'],why='visible')],
                      resolutions=[proposal])
        self.assertTrue(a.reconcile_marks(decision,claims,{'one'}))
        self.assertFalse(claims)

    @unittest.skipUnless(c,'install requirements-casework.lock for durable workflow tests')
    def test_follow_through_and_fairness(self):
        old=self.add('old','review')
        underway=self.add('current','review')
        ready=self.add('approved','approved')
        follow=self.add('investigate','pending')
        l.migrate(self.db)
        with self.db:
            self.db.execute("update topo_case set phase='draw' where key!=?",(self.key,))
            self.db.execute("update topo_case set phase='investigate' where key=?",(follow,))
            self.db.execute("update topo_case set changed=1 where key=?",(old,))
            row=self.db.execute('select * from topo_case where key=?',(underway,)).fetchone()
            for _ in range(5):
                token=l.claim(self.db,row,'visual')
                self.db.execute("update topo_run set state='done',finished=unixepoch() where token=?",(token,))
        with patch.object(w,'visual_capacity',return_value=4),patch.object(c,'dispatch'):
            c.schedule(self.db)
            self.assertEqual({r[0] for r in self.db.execute('select key from topo_run where finished is null')},
                             {ready,underway,follow,self.key})
            with self.db:
                self.db.execute("update topo_run set state='done',finished=unixepoch() where key=?",(underway,))
            c.schedule(self.db)
            self.assertIn(old,{r[0] for r in self.db.execute('select key from topo_run where finished is null')})

    @unittest.skipUnless(c,'install requirements-casework.lock for durable workflow tests')
    def test_corrections_share_capacity_with_first_drawings(self):
        old=self.add('old','partial')
        intake=self.add('new','pending')
        follow=self.add('investigate','pending')
        l.migrate(self.db)
        with self.db:
            self.db.execute("update topo_case set phase='draw',directive=? where key=?",
                            (w.encode(dict(correction=True)),self.key))
            self.db.execute("update topo_case set phase='draw',changed=1 where key=?",(old,))
            self.db.execute("update topo_case set phase='investigate' where key=?",(follow,))
        with patch.object(w,'visual_capacity',return_value=2),patch.object(c,'dispatch'):
            c.schedule(self.db)
            active=lambda:dict(self.db.execute("select key,lane from topo_run where finished is null"))
            self.assertEqual(active(),{self.key:'verification',follow:'recovery'})
            with self.db:
                self.db.execute("update topo_run set state='done',finished=unixepoch()")
            c.schedule(self.db)
            self.assertEqual(active(),{old:'visual',intake:'research'})

    def test_model_director_has_no_artificial_deadline(self):
        prompt=w.casebook.instructions(20,True,0,dict(assignment=dict(caseOwner={})))
        self.assertNotIn('decisions left',prompt)
        self.assertIn('reported defect',prompt)

    def test_malformed_mark_can_still_request_research(self):
        request=dict(action='research',marks=[dict(at='left')])
        self.assertFalse(a.reconcile_marks(request,{},set()))
        self.assertEqual(request['action'],'research')
        self.assertEqual(request['marks'][0]['kind'],'unknown')
        self.assertEqual(request['unparsedMarks'],[dict(at='left')])

    def test_grouped_viewer_preserves_individual_receipts(self):
        peers=[self.add('second','pending',['two']),self.add('third','pending',['three'])]
        l.migrate(self.db)
        keys=[self.key]+peers
        for key in keys:
            root=w.STATE/key
            root.mkdir()
            w.write(root/'edition.json',dict(trace=dict(lines=[dict(climbId=key)],version=key,clean=key)))
        with self.db:
            self.db.execute("update job set stage='verified'")
            self.db.execute("update topo_case set phase='browser'")
        (w.RESIDENT/'jobs/active').mkdir(parents=True)
        sent=[]
        def rpc(op,body):
            if op=='jobs':
                return dict(holds=[],admission='clear',browserInspections=[],activeBrowser={'ticket':'prior'},heavySlot='shared')
            if isinstance(body,list):
                sent.append(body)
                index=w.RESIDENT/'jobs/active'/w.sha(b'browser'+w.encode(body).encode())
                w.write(index,'group-ticket')
                return dict(queued='group-ticket')
            self.assertEqual(body,dict(ticket='group-ticket'))
            return dict(run='demo',ticket='group-ticket',views=[
                dict(n=n,selected=item['id'],captureDigest=w.sha(item['id'].encode()),
                     image=base64.b64encode(item['id'].encode()).decode()) for n,item in enumerate(sent[0])])
        with patch.object(a,'rock',side_effect=rpc),patch.object(a,'verify_owner'):
            a.browser(self.db,dict(key=self.key),{},w.STATE/self.key)
            self.assertEqual(len(sent[0]),6)
            for key in reversed(keys):
                a.browser(self.db,dict(key=key),{},w.STATE/key)
                visit=l.get(self.db,'views-'+key)['visits']['rockdb']
                self.assertEqual([v['selected'] for v in visit['views']],[key,key])
                for n in (0,1):
                    self.assertEqual((w.STATE/key/f'rockdb{n}.png').read_bytes(),key.encode())
        self.assertEqual(len(sent),1)

    def test_corrected_delivery_keeps_initial_time_and_can_be_repaired_again(self):
        root=w.STATE/self.key
        root.mkdir()
        version=str(uuid.uuid4())
        trace=dict(lines=[dict(climbId='one')],version=version)
        w.write(root/'verified.json',dict(version=version))
        w.write(root/'edition.json',dict(trace=trace))
        with self.db:
            self.db.execute('insert into coverage values(?,?,?,?)',(self.key,'one','legacy',123))
        with patch.object(w,'invoke',return_value=dict(version='stale',pages=[])):
            with self.assertRaises(ValueError):
                a.archive(self.db,self.key,root)
        self.assertTrue((root/'verified.json').is_file())
        with patch.object(w,'invoke',return_value=dict(version=version,pages=[dict(id='parent'),dict(id='one')])):
            a.archive(self.db,self.key,root)
        self.assertEqual(tuple(self.db.execute('select version,at from coverage').fetchone()),(version,123))
        self.assertTrue((root/('published-'+version)/'verified.json').is_file())

    def test_identical_delivery_is_only_read_back(self):
        root=w.STATE/self.key
        root.mkdir()
        version=str(uuid.uuid4())
        old=root/('published-'+version)
        old.mkdir()
        trace=dict(lines=[dict(climbId='one')],version=version,clean='original-clean',render='same')
        w.write(old/'verified.json',dict(version=version))
        w.write(old/'edition.json',dict(trace=trace))
        w.recovery.receipt(self.db,self.key,trace)
        source=json.loads(self.db.execute('select source from job').fetchone()[0])
        l.migrate(self.db)
        proposal=dict(trace=dict(trace,version=str(uuid.uuid4())),inspection=dict(reason='fresh opinion'))
        w.write(root/'approved.json',dict(proposal,trace=dict(proposal['trace'],render='changed')))
        self.assertIsNone(a.unchanged_edition(self.db,self.key,root,source))
        w.write(root/'approved.json',proposal)
        with patch.object(w,'invoke',return_value=dict(version=version,pages=[dict(id='parent'),dict(id='one')])) as adapter:
            with patch.object(w,'process',side_effect=AssertionError('unexpected publication')):
                target,detail,_=a.execute(self.db,dict(key=self.key,stage='ready',phase='publish',source=w.encode(source)))
        self.assertEqual(adapter.call_count,1)
        self.assertEqual(adapter.call_args.kwargs['action'],'verify')
        self.assertEqual(target,'browser')
        self.assertEqual(detail,dict(version=version,unchanged=True))
        self.assertEqual(a.read(root/'edition.json')['trace']['version'],version)
