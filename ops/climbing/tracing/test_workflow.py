import base64
import fcntl
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
import workflow as w


class Capacity(unittest.TestCase):
    def test_headroom(self):
        for mb,limit in [(2800,2),(3200,3),(3700,4),(16000,4)]:
            with patch.object(Path,'read_bytes',return_value=w.encode(dict(availableMiB=mb)).encode()):
                self.assertEqual(w.visual_capacity(),limit)


class HostLocks(unittest.TestCase):
    def test_publication_shares_with_readers_but_excludes_runtime_switch(self):
        with tempfile.TemporaryDirectory() as root:
            heavy=Path(root)/'heavy'
            with patch.object(w,'RELEASES',Path(root)),patch.object(w,'HEAVY',heavy):
                with heavy.open('w') as peer:
                    fcntl.flock(peer,fcntl.LOCK_EX)
                    with w.release_lock(),w.release_lock():
                        pass
                    with self.assertRaisesRegex(w.Pause,'runtime switch busy'),w.runtime_lock():
                        self.fail()
                with w.release_lock(),self.assertRaisesRegex(w.Pause,'release active'),w.runtime_lock():
                    self.fail()
                with w.runtime_lock(),self.assertRaisesRegex(w.Pause,'release active'),w.release_lock():
                    self.fail()


def verified(packet):
    source=packet['source']
    ids={source['parent'],*(c['id'] for c in source['climbs']),
         *(c.get('parent',source['parent']) for c in source['climbs'])}
    return dict(version=packet['edition']['trace']['version'],pages=[dict(id=i) for i in ids])


class Workflow(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.state=Path(tmp.name)
        self.db=w.connect(self.state/'queue.sqlite')
        self.addCleanup(self.db.close)
        self.photo=w.sha(b'marked')
        self.row=dict(sha=self.photo,asset='asset',origin='guide-photo:'+self.photo,id='p',members=['p'],
                      parent='rock',kind='PROBLEM',name='Route',label='8b',revision=5)
        self.answer=dict(decision='draw',reason='ink',lines=[dict(label='8b',points=[[1,1],[2,2],[4,4],[5,5]],
                      gaps=[1],badge=[3,3],anchor=0)],erase=[])
        self.committed=False
        self.actions=[]
        self.page=dict(through=3,ids=['p'],rows=[self.row])
        for obj,value in [('STATE',self.state),('ROOT',self.state),('REVIEWERS',2),('visual_capacity',lambda:w.REVIEWERS),('invoke',self.invoke),('release_lock',lambda:(self.state/'lock').open('a')),('ensure_runtimes',lambda **_:None)]:
            p=patch.object(w,obj,value)
            p.start()
            self.addCleanup(p.stop)

    def invoke(self,role,**args):
        action=args.get('action',role)
        self.actions.append(action)
        if action=='scan':return self.page
        if action=='readiness':
            return [dict(key=w.digest(p['source']),blocker=getattr(self,'blocker',None)) for p in args['batch']]
        if action=='current':return dict(comparisons=getattr(self,'comparisons',[]))
        if action=='read':return dict(image=base64.b64encode(b'marked').decode())
        if role=='vision':return self.answer
        if role=='artwork':
            return dict(width=16,height=10,seeds=[],clean='YQ==',overlay='Yg==',solid='Yw==',mask='mask')
        if action in ('preview','rehearse'):return dict(seal='same')
        if action=='apply':
            self.committed=True
            raise OSError('lost acknowledgement')
        if action=='verify':return verified(args)
        if action=='lookup':return dict(committed=self.committed)
        return {}

    def publication_jobs(self):
        for i in range(1,6):
            name=str(i)
            row={**self.row,'id':name,'sha':w.sha(name.encode()),'members':[name],'parent':'rock'+name}
            self.page['rows'].append(row)
            self.page['ids'].append(name)
        w.scan(self.db)
        jobs=self.db.execute('select * from job order by key').fetchall()
        for job in jobs:
            w.advance(self.db,job['key'],'ready')
            root=self.state/job['key']
            root.mkdir()
            w.write(root/'approved.json',dict(asset=dict(sha256=w.sha(b'clean'))))
            w.write(root/'edition.json',dict(receipt={},trace=dict(version=job['photo'])))
        return self.db.execute('select * from job order by key').fetchall()

    def test_publication_coalesces_disjoint_subjects_and_checks_each_receipt(self):
        jobs=self.publication_jobs()
        group=w.publication_group(self.db,jobs[0],{jobs[1]['photo']})
        self.assertEqual(len(group['companions']),3)
        self.assertNotIn(jobs[1],group['companions'])
        actions=[]
        def invoke(role,**data):
            action=data.get('action')
            if 'batch' in data:
                batch=data['batch']
                actions.append((action,len(batch)))
                if action=='verify':
                    return [verified(p) for p in data['batch']]
                for packet in batch:
                    self.assertEqual(packet['expected'],'same')
                if action=='apply':
                    self.committed=True
                return [dict(seal='same') for p in batch]
            return self.invoke(role,**data)
        with patch.object(w,'invoke',invoke):
            w.process(self.db,group,False)
        self.assertEqual(actions,[('rehearse',4),('apply',4),('verify',4)])
        self.assertEqual(self.actions.count('lookup'),8)
        self.assertEqual(w.summary(self.db)['counts'],{'verified':4,'ready':2})
        for row in [group,*group['companions']]:
            self.assertTrue((self.state/row['key']/'verified.json').exists())

    def test_owner_refusal_only_defers_the_declined_photos(self):
        jobs=self.publication_jobs()
        group=w.publication_group(self.db,jobs[0],set())
        blocked={group['photo'],group['companions'][1]['photo']}
        expected=[row['photo'] for row in group['companions'] if row['photo'] not in blocked]
        passes=[]
        def invoke(role,**data):
            action=data.get('action')
            if action=='preview' and data['source']['photo'] in blocked:
                raise RuntimeError('owner: Error: Record unavailable')
            if 'batch' in data:
                passes.append(action)
                self.assertEqual([p['source']['photo'] for p in data['batch']],expected)
                if action=='verify':
                    return [verified(p) for p in data['batch']]
                if action=='apply':
                    self.committed=True
                return [dict(seal='same') for _ in expected]
            return self.invoke(role,**data)
        with patch.object(w,'invoke',invoke):
            w.process(self.db,group,False)
        self.assertEqual(passes,['rehearse','apply','verify'])
        self.assertEqual(w.summary(self.db)['counts'],{'verified':2,'ready':2,'waiting-owner':2})
        for row in self.db.execute("select * from job where stage='waiting-owner'"):
            self.assertIn(row['photo'],blocked)
            self.assertFalse((self.state/row['key']/'commit.json').exists())

    def test_all_declined_skips_rehearsal_and_verification(self):
        group=w.publication_group(self.db,self.publication_jobs()[0],set())
        def invoke(role,**data):
            if data.get('action')=='preview':
                raise RuntimeError('owner: Error: Record unavailable')
            return self.invoke(role,**data)
        with patch.object(w,'invoke',invoke):
            w.process(self.db,group,False)
        self.assertEqual(w.summary(self.db)['counts'],{'waiting-owner':4,'ready':2})
        self.assertFalse({'rehearse','apply','verify'}.intersection(self.actions))

    def test_declined_group_still_verifies_prior_commit_without_replay(self):
        group=w.publication_group(self.db,self.publication_jobs()[0],set())
        committed=group['companions'][1]
        def invoke(role,**data):
            if data.get('action')=='lookup':
                return dict(committed=data['source']['photo']==committed['photo'])
            if data.get('action')=='preview':
                raise RuntimeError('owner: Error: Record unavailable')
            return self.invoke(role,**data)
        with patch.object(w,'invoke',invoke):
            w.process(self.db,group,False)
        self.assertEqual(self.actions.count('verify'),1)
        self.assertNotIn('apply',self.actions)
        self.assertTrue((self.state/committed['key']/'verified.json').exists())
        self.assertEqual(w.summary(self.db)['counts'],{'waiting-owner':3,'verified':1,'ready':2})

    def test_lost_batch_ack_never_reapplies_the_primary(self):
        jobs=self.publication_jobs()
        group=w.publication_group(self.db,jobs[0],set())
        def invoke(role,**data):
            if 'batch' in data:
                if data['action']=='rehearse':
                    return [dict(seal='same') for p in data['batch']]
                self.committed=True
                raise RuntimeError('lost response')
            return self.invoke(role,**data)
        with patch.object(w,'invoke',invoke):
            w.process(self.db,group,False)
        self.assertNotIn('apply',self.actions)
        self.assertEqual(w.summary(self.db)['counts'],{'verified':1,'ready':5})

    def test_no_batch_shares_a_parent_or_bypasses_owner_scope(self):
        for job in self.enqueue(3):
            w.advance(self.db,job['key'],'ready')
        first=w.select_job(self.db,w.PUBLICATION)
        self.assertIs(w.publication_group(self.db,first,set()),first)
        with patch.object(w,'publish',side_effect=RuntimeError('owner: Error: Record unavailable')):
            w.process(self.db,first,False)
        self.assertEqual(w.summary(self.db)['counts'],{'waiting-owner':1,'ready':2})

    def test_frame_upgrade_reoffers_only_gallery_refusals_once(self):
        a,b,c,d,*_=self.publication_jobs()
        for job,reason in [(a,'Record unavailable'),(b,'protected holder'),(c,'inactive formation')]:
            w.advance(self.db,job['key'],'waiting-owner','owner: Error: '+reason+' [',3600)
        w.advance(self.db,d['key'],'pending')
        self.db.execute('pragma user_version=5')
        w.scan(self.db)
        def due(job):
            return self.db.execute('select due from job where key=?',(job['key'],)).fetchone()[0]
        self.assertEqual((due(a),due(b)),(0,0))
        self.assertGreater(due(c),0)
        self.assertEqual(w.select_job(self.db,w.VISUAL)['stage'],'waiting-owner')
        w.advance(self.db,a['key'],'waiting-owner','owner: Error: Record unavailable [',3600)
        w.scan(self.db)
        self.assertGreater(due(a),0)
        self.assertEqual(w.summary(self.db)['counts']['waiting-owner'],3)
        # A legacy migration may advance a timer, but cannot lift an
        # independent source hold, even on a clear initial observation.
        self.assertIsNone(w.select_job(self.db,w.VISUAL,photo=b['photo'],early=True))
        w.resume_staged(self.db,set())
        self.assertEqual(w.summary(self.db)['counts']['waiting-owner'],3)
        self.assertNotIn('apply',self.actions)
        self.assertNotIn('vision',self.actions)

    def test_staged_owner_retry_needs_no_visual_slot(self):
        a,b,c,d,e,f=self.publication_jobs()
        for job in [a,b,c,d,e,f]:
            w.advance(self.db,job['key'],'waiting-owner','declined',3600 if job==e else 0)
        (self.state/b['key']/'approved.json').unlink()
        (self.state/c['key']/'edition.json').unlink()
        self.db.execute('update job set live=0 where key=?',(f['key'],))
        w.resume_staged(self.db,{d['photo']})
        self.assertEqual(w.summary(self.db)['counts'],{'ready':1,'waiting-owner':4})
        self.assertEqual(w.select_job(self.db,w.PUBLICATION)['key'],a['key'])
        # Put the active claim back on hold before simulating a cooldown.
        w.advance(self.db,d['key'],'waiting-owner','declined',3600)
        w.advance(self.db,a['key'],'waiting-owner','declined')
        with patch.object(w,'cooling_down',return_value=True):
            w.drain(self.db,threading.Event())
            # The fixture loses the apply response. A fresh lookup recovers
            # that receipt on the scheduled retry, without a second write.
            self.assertTrue(self.committed)
            self.db.execute('update job set due=0 where key=?',(a['key'],))
            self.db.commit()
            w.drain(self.db,threading.Event())
        self.assertEqual(self.actions.count('apply'),1)
        self.assertEqual(w.summary(self.db)['counts'],{'verified':1,'waiting-owner':4})
        self.assertNotIn('vision',self.actions)
        for action in ['check','lookup','preview','rehearse','apply','verify']:
            self.assertIn(action,self.actions)

    def test_priority_is_not_authority(self):
        second={**self.row,'sha':w.sha(b'other'),'id':'q','members':['q'],'compare':True}
        self.page.update(rows=[self.row,second],ids=['p','q'])
        w.scan(self.db)
        self.assertEqual(list(map(tuple,self.db.execute('select * from comparison_queue'))),[(second['sha'],)])
        self.assertEqual(w.summary(self.db)['counts'],{'pending':2})
        self.assertEqual(w.binding([second]),w.binding([{**second,'compare':False}]))
        self.page.update(through=4,rows=[self.row,{**second,'id':'p','members':['p'],'compare':False}])
        w.scan(self.db)
        self.assertEqual(self.db.execute('select count(*) from comparison_queue').fetchone()[0],2)

    def test_changefeed(self):
        w.scan(self.db)
        w.scan(self.db)
        self.assertEqual(self.db.execute('select count(*) from job').fetchone()[0],1)
        self.row.update(revision=6,members=['p','q'])
        self.page.update(through=4)
        w.scan(self.db)
        self.assertEqual(w.summary(self.db)['counts'],{'binding-review':1})
        self.page.update(through=5,rows=[])
        w.scan(self.db)
        self.assertEqual(w.summary(self.db)['counts'],{})

    def test_shared_plate_preserves_each_claim(self):
        second={**self.row,'id':'q','parent':'second','members':['q'],'label':'9'}
        self.page.update(rows=[self.row,second],ids=['p','q'])
        w.scan(self.db)
        source=json.loads(self.db.execute('select source from job where live=1').fetchone()[0])
        self.assertEqual([c['members'] for c in source['climbs']],[['p'],['q']])
        self.assertEqual([c['parent'] for c in source['climbs']],['rock','second'])
        with self.assertRaises(ValueError):w.validate(self.answer,source)
        self.answer['lines'].append({**self.answer['lines'][0],'climbId':'q','label':'9'})
        w.validate(self.answer,source)

    def test_revision_and_lost_receipt(self):
        w.tick(self.db)
        w.tick(self.db)
        self.answer=dict(decision='approve',reason='verified')
        w.tick(self.db)
        w.tick(self.db,private=True)
        self.assertNotIn('stage',self.actions)
        with self.assertRaises(OSError):w.tick(self.db)
        self.db.execute('update job set due=0')
        w.tick(self.db)
        w.tick(self.db)
        self.assertEqual(w.summary(self.db)['counts'],{'verified':1})
        for action in ['preview','rehearse','apply','stage','verify']:
            self.assertEqual(self.actions.count(action),1)
        ticket=json.loads(next(self.state.glob('*/approved.json')).read_bytes())
        self.assertEqual(ticket['trace']['lines'][0]['gaps'],[1])

    def test_model_can_repair_invalid_output(self):
        self.answer['lines'][0]['label']='8'
        w.tick(self.db)
        self.answer['lines'][0]['label']='8b'
        w.tick(self.db)
        self.answer=dict(decision='defer',reason='unreadable')
        w.tick(self.db)
        w.tick(self.db)
        self.assertEqual(w.summary(self.db)['counts'],{'deferred':1})
        self.assertEqual(self.actions.count('vision'),3)
        self.assertNotIn('stage',self.actions)

    def test_alternate_scan_requires_independent_confirmation(self):
        self.comparisons=[dict(photo=self.photo,asset='legacy',render='drawing',revision='first',background='base')]
        w.tick(self.db)
        self.answer=dict(decision='approve',reason='faithful trace')
        w.tick(self.db)
        self.answer=dict(reason='different angle',equivalent=[])
        w.tick(self.db,self.photo,True)
        self.answer=dict(reason='same panel, trees, edges, holds and ink',equivalent=[1])
        w.tick(self.db,self.photo,True)
        self.assertFalse(list(self.state.glob('*/paired.json')))
        w.tick(self.db,self.photo,True)
        self.assertNotIn('stage',self.actions)
        ticket=json.loads(next(self.state.glob('*/paired.json')).read_bytes())
        self.assertEqual(ticket['trace']['equivalents'],self.comparisons)
        self.assertEqual(ticket['inspection']['equivalents'],self.comparisons)

    def enqueue(self,n):
        for i in range(1,n):
            key=str(i)
            row={**self.row,'id':key,'members':[key],'sha':w.sha(key.encode())}
            self.page['rows'].append(row)
            self.page['ids'].append(key)
        w.scan(self.db)
        return self.db.execute('select * from job order by key').fetchall()

    def test_drain_overlaps_reviews_and_refills_before_slow_sibling(self):
        jobs=self.enqueue(4)
        slow,fast=jobs[:2]
        overlap=threading.Barrier(2,timeout=5)
        refilled=threading.Event()
        visited=[]
        def fake_review(db,job,source,root):
            visited.append(job['photo'])
            if job['key'] in (slow['key'],fast['key']):
                overlap.wait()
                if job['key']==slow['key']:
                    self.assertTrue(refilled.wait(5))
            else:
                refilled.set()
            w.advance(db,job['key'],'deferred','done',3600)
        with patch.object(w,'review',fake_review):
            w.drain(self.db,threading.Event())
        self.assertCountEqual(visited,[j['photo'] for j in jobs])
        self.assertEqual(w.summary(self.db)['counts'],{'deferred':4})

    def test_serial_publication_during_parallel_review(self):
        jobs=self.enqueue(4)
        for job in jobs[:2]:
            w.advance(self.db,job['key'],'ready')
        together=threading.Barrier(3,timeout=5)
        publishing=threading.Lock()
        published=[]
        def fake_publish(db,job,source,root):
            self.assertTrue(publishing.acquire(blocking=False))
            try:
                if not published:
                    together.wait()
                published.append(job['key'])
                w.advance(db,job['key'],'verified')
            finally:
                publishing.release()
        def fake_review(db,job,source,root):
            together.wait()
            w.advance(db,job['key'],'ready')
        with patch.object(w,'review',fake_review),patch.object(w,'publish',fake_publish):
            w.drain(self.db,threading.Event())
        self.assertCountEqual(published,[j['key'] for j in jobs])
        self.assertEqual(w.summary(self.db)['counts'],{'verified':4})
        self.assertEqual(self.db.execute('select sum(attempts) from job').fetchone()[0],0)

    def test_pressure_recovery_does_not_wait_for_systemd(self):
        stop=threading.Event()
        with patch.object(w,'drain',side_effect=[w.Pause('pressure'),w.Pause('operator hold'),
                w.Pause('following new owner release'),w.Pause('following new catalog release'),None]) as run, \
                patch.object(stop,'wait') as wait:
            w.serve(self.db,stop)
        self.assertEqual(run.call_count,5)
        self.assertEqual(wait.call_count,2)
        wait.assert_called_with(3)

    def test_shutdown_interrupts_host_pause(self):
        stop=threading.Event()
        with patch.object(w,'drain',side_effect=w.Pause('pressure')) as run, \
                patch.object(stop,'wait',side_effect=lambda _:stop.set()):
            w.serve(self.db,stop)
        run.assert_called_once()

    def test_committed_verification_does_not_need_publication_slot(self):
        job=self.publication_jobs()[0]
        w.advance(self.db,job['key'],'committed')
        self.committed=True
        with patch.object(w,'release_lock',side_effect=AssertionError('unexpected write gate')):
            w.tick(self.db,photo=job['photo'])
        self.assertIn('verify',self.actions)
        self.assertNotIn('stage',self.actions)
        self.assertEqual(w.summary(self.db)['counts']['verified'],1)

    def test_pin_change_after_verification_preserves_commit_for_fresh_read(self):
        job=self.publication_jobs()[0]
        w.advance(self.db,job['key'],'committed')
        self.committed=True
        def check(**_):
            if 'verify' in self.actions:
                raise w.Pause('deployment in progress')
        with patch.object(w,'ensure_runtimes',check),self.assertRaises(w.Pause):
            w.tick(self.db,photo=job['photo'])
        root=self.state/job['key']
        self.assertTrue((root/'commit.json').exists())
        self.assertFalse((root/'verified.json').exists())
        self.assertEqual(w.summary(self.db)['counts']['committed'],1)
        w.tick(self.db,photo=job['photo'])
        self.assertEqual(self.actions.count('verify'),2)
        self.assertNotIn('apply',self.actions)
        self.assertTrue((root/'verified.json').exists())

    def test_unconfirmed_commit_is_never_blindly_reapplied(self):
        job=self.publication_jobs()[0]
        w.advance(self.db,job['key'],'committed')
        with self.assertRaisesRegex(ValueError,'committed mutation missing'):
            w.tick(self.db,photo=job['photo'])
        self.assertNotIn('apply',self.actions)
        self.assertNotIn('stage',self.actions)

    def test_busy_publisher_yields_to_reviews_and_resumes_without_job_delay(self):
        a,b=self.enqueue(2)
        w.advance(self.db,a['key'],'ready')
        events=[]
        def lock():
            if not events:
                raise w.Pause('release active')
            return (self.state/'lock').open('a')
        def review(db,job,source,root):
            events.append('review')
            w.advance(db,job['key'],'deferred','uncertain',3600)
        def publish(db,job,source,root):
            events.append(job['stage'])
            if job['stage']=='ready':
                w.advance(db,job['key'],'committed')
                raise w.Pause('release active')
            w.advance(db,job['key'],'verified')
        with patch.object(w,'release_lock',lock),patch.object(w,'review',review),patch.object(w,'publish',publish):
            w.drain(self.db,threading.Event())
        self.assertEqual(events,['review','ready','committed'])
        self.assertEqual(w.summary(self.db)['counts'],{'verified':1,'deferred':1})

    def test_busy_publication_only_is_interruptible_without_staging(self):
        job=self.enqueue(1)[0]
        w.advance(self.db,job['key'],'ready')
        stop=threading.Event()
        with patch.object(w,'release_lock',side_effect=w.Pause('release active')),patch.object(stop,'wait',side_effect=lambda _:stop.set()):
            w.drain(self.db,stop)
        self.assertNotIn('stage',self.actions)
        self.assertEqual(w.select_job(self.db,w.PUBLICATION)['key'],job['key'])

    def test_private_drain_and_resume_after_cooldown(self):
        self.enqueue(1)
        w.tick(self.db)
        self.answer=dict(decision='approve',reason='verified')
        (self.state/'review-only').touch()
        w.drain(self.db,threading.Event())
        self.assertEqual(w.summary(self.db)['counts'],{'ready':1})
        self.assertNotIn('stage',self.actions)
        (self.state/'review-only').unlink()
        w.write(self.state/'resume.json',dict(after=w.time.time()+3600))
        self.committed=True
        w.drain(self.db,threading.Event())
        self.assertEqual(w.summary(self.db)['counts'],{'verified':1})
        self.assertEqual(self.actions.count('stage'),1)
        self.assertEqual(self.actions.count('apply'),0)

    def test_claim_survives_change_of_key(self):
        old=self.enqueue(1)[0]
        self.row['revision']+=1
        self.page['through']+=1
        w.scan(self.db)
        self.assertNotEqual(w.select_job(self.db,w.VISUAL)['key'],old['key'])
        self.assertIsNone(w.select_job(self.db,w.VISUAL,{old['photo']}))

    def test_failure_isolated_and_stop_drains(self):
        jobs=self.enqueue(4)
        stop=threading.Event()
        together=threading.Barrier(2,timeout=5)
        def fake_review(db,job,source,root):
            together.wait()
            stop.set()
            if job['key']==jobs[0]['key']:
                raise ValueError('bad source')
            w.advance(db,job['key'],'review')
        with patch.object(w,'review',fake_review):
            w.drain(self.db,stop)
        self.assertEqual(w.summary(self.db)['counts'],{'pending':3,'review':1})
        self.assertEqual(self.db.execute('select count(*) from job where attempts=1 and due>unixepoch()').fetchone()[0],1)

    def test_new_repair_tool_reopens_only_existing_art_once(self):
        w.tick(self.db)
        key=self.db.execute('select key from job').fetchone()[0]
        self.answer=dict(decision='defer',reason='edge damage')
        w.tick(self.db)
        state=self.state/key/'review.json'
        memo=json.loads(state.read_bytes())
        del memo['plan']  # pre-upgrade deferral
        w.write(state,memo)
        self.db.execute('pragma user_version=4')
        with patch.object(w,'invoke',wraps=self.invoke) as calls:
            w.tick(self.db)
            w.tick(self.db)
        requests=[c for c in calls.call_args_list if c.args==('vision',)]
        self.assertEqual(len(requests),1)
        self.assertEqual(len(requests[0].kwargs['images']),4)
        self.assertIn('feather',requests[0].kwargs['prompt'])
        self.assertIn('edge damage',requests[0].kwargs['prompt'])
        self.assertEqual(w.summary(self.db)['counts'],{'needs-evidence':1})
        self.assertNotIn('apply',self.actions)

    def test_targeted_repair_keeps_geometry_and_requires_new_visual_review(self):
        self.answer['erase']=[dict(points=[[2,2]],width=3),dict(points=[[6,6]],width=4)]
        self.answer['reason']='first observation'
        w.tick(self.db)
        key=self.db.execute('select key from job').fetchone()[0]
        prior=self.answer
        mask=dict(points=[[6,6]],width=2)
        self.answer=dict(decision='revise',reason='more precise',maskEdits=[dict(index=1,mask=mask)])
        w.tick(self.db)
        self.assertEqual(w.summary(self.db)['counts'],{'review':1})
        latest=json.loads((self.state/key/'review.json').read_text())['plan']
        self.assertEqual(latest['lines'],prior['lines'])
        self.assertEqual(latest['erase'],[prior['erase'][0],mask])
        self.assertFalse((self.state/key/'approved.json').exists())
        self.answer=dict(decision='approve',reason='checked')
        with patch.object(w,'invoke',wraps=self.invoke) as calls:
            w.tick(self.db)
        call=next(c for c in calls.call_args_list if c.args==('vision',))
        self.assertEqual(len(call.kwargs['images']),4)
        self.assertIn('first observation',call.kwargs['prompt'])
        self.assertIn('more precise',call.kwargs['prompt'])
        self.assertEqual(w.summary(self.db)['counts'],{'approved':1})

    def test_invalid_revision_never_silently_keeps_an_old_plan(self):
        for index in (-1,True,0,'0'):
            with self.assertRaises(ValueError):
                w.revise(self.answer,dict(reason='edit',maskEdits=[dict(index=index,mask={})]))
        with self.assertRaises(ValueError):
            w.revise(None,dict(reason='edit',lines=[]))
        with self.assertRaises(ValueError):
            w.revise(self.answer,dict(reason='edit'))

    def test_draw_yields_one_turn_without_sleeping(self):
        jobs=self.enqueue(2)
        visits=[]
        stop=threading.Event()
        def record(db,job,source,root):
            visits.append(job['key'])
            if len(visits)==6:
                stop.set()
            w.advance(db,job['key'],'review')
            return len(visits)==4
        w.prioritize(self.db,jobs[0]['photo'])
        with patch.object(w,'REVIEWERS',1),patch.object(w,'review',record):
            w.drain(self.db,stop)
        self.assertEqual(visits,[jobs[0]['key']]*4+[jobs[1]['key'],jobs[0]['key']])

    def test_only_old_draw_pauses_are_retired(self):
        jobs=sorted(self.enqueue(4),key=lambda j:j['photo']!=self.photo)
        for job,(stage,delay) in zip(jobs,[('review',3600),('review',240),('deferred',86400),('approved',3600)]):
            w.advance(self.db,job['key'],stage,'reason',delay)
        self.db.execute('pragma user_version=2')
        w.scan(self.db)
        self.assertEqual(w.select_job(self.db,w.VISUAL)['key'],jobs[0]['key'])
        self.assertIsNone(w.select_job(self.db,w.VISUAL,{jobs[0]['photo']}))
        for _ in range(5):
            w.tick(self.db)
        self.assertEqual(self.actions.count('vision'),5)

    def test_no_self_approval(self):
        self.answer=dict(decision='approve',reason='skipped drawing')
        with self.assertRaises(ValueError):w.tick(self.db)
        self.assertFalse(list(self.state.glob('*/approved.json')))
        self.assertNotIn('apply',self.actions)

    def test_user_priority_does_not_change_decisions_or_bypass_delays(self):
        a,b=self.enqueue(2)
        self.assertEqual(w.prioritize(self.db,b['photo']),1)
        self.assertEqual(w.select_job(self.db,w.VISUAL)['key'],b['key'])
        w.advance(self.db,b['key'],'review','repair',60)
        self.assertEqual(w.select_job(self.db,w.VISUAL)['key'],a['key'])
        self.assertEqual(w.prioritize(self.db,'unknown'),0)
        self.assertIsNone(w.select_job(self.db,w.PUBLICATION))
        w.advance(self.db,b['key'],'verified')
        self.assertEqual(self.db.execute('select count(*) from priority').fetchone()[0],0)

    def test_curve_follows_requested_knots_and_preserves_gap_and_leader(self):
        line=dict(label='8b',points=[[0,0],[12,0],[14,2],[15,9]],gaps=[1],badge=[8,8],anchor=2,
                  curves=[dict(segment=0,controls=[[0,8],[12,8]])])
        plan=dict(lines=[line],erase=[])
        display=w.paths(plan,[16,10])['lines'][0]
        self.assertEqual(line['points'],[[0,0],[12,0],[14,2],[15,9]])
        self.assertGreater(len(display['points']),4)
        self.assertAlmostEqual(max(pt[1] for pt in display['points'][:-2]),6,delta=.2)
        self.assertEqual(display['points'][-3:],line['points'][1:])
        self.assertEqual(display['gaps'],[len(display['points'])-3])
        self.assertEqual(display['points'][display['anchor']],[14,2])
        self.assertEqual(w.paths(self.answer,[16,10]),self.answer)
        line['curves'][0]['segment']=1
        with self.assertRaises(ValueError):w.paths(plan,[16,10])

    def test_published_path_is_the_reviewed_curve(self):
        self.answer['lines'][0]['curves']=[dict(segment=2,controls=[[8,4],[8,5]])]
        w.tick(self.db)
        display=w.paths(self.answer,[16,10])['lines'][0]
        self.answer=dict(decision='approve',reason='solid review')
        w.tick(self.db)
        ticket=json.loads(next(self.state.glob('*/approved.json')).read_bytes())
        self.assertEqual(ticket['trace']['lines'][0]['points'],[dict(x=x/16,y=y/10) for x,y in display['points']])
        self.assertTrue(list(self.state.glob('*/solid.jpg')))
