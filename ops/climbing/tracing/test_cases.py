import copy
import json
import threading
import unittest
from unittest.mock import patch
import casebook
import test_workflow
import workflow as w


class Cases(unittest.TestCase):
    setUp=test_workflow.Workflow.setUp
    invoke=test_workflow.Workflow.invoke

    def job(self):
        return self.db.execute('select * from job where live=1').fetchone()

    def test_oscillation_escalates_and_never_approves_itself(self):
        a=copy.deepcopy(self.answer)
        b=copy.deepcopy(a)
        b['lines'][0]['points'][-1]=[6,8]
        with patch.object(w,'invoke',wraps=self.invoke) as calls:
            for answer in [a,b,a]+[b,a]*6:
                self.answer=answer
                w.tick(self.db)
            turns=[c.kwargs for c in calls.call_args_list if c.args==('vision',)]
        self.assertEqual(len(turns),3+casebook.SUPERVISOR_TURNS)
        self.assertIn('independent supervisory',turns[3]['prompt'])
        self.assertIn('round 2 solid',turns[3]['prompt'])
        self.assertEqual(len(turns[3]['images']),6)
        self.assertEqual(self.job()['stage'],'needs-evidence')
        self.assertNotIn('apply',self.actions)
        self.assertFalse((self.state/self.job()['key']/'approved.json').exists())
        self.assertEqual(casebook.report(self.db)['cases'][0]['state'],'needs-evidence')

    def test_legacy_long_review_keeps_history_and_restores_exact_plan(self):
        w.tick(self.db)
        root=self.state/self.job()['key']
        a=copy.deepcopy(self.answer)
        b=copy.deepcopy(a)
        b['lines'][0]['points'][-1]=[6,8]
        w.write(root/'decision-97.json',dict(answer=a))
        w.write(root/'decision-98.json',dict(answer=dict(decision='revise',lines=b['lines'],reason='changed')))
        w.write(root/'review.json',dict(round=98,plan=b))
        self.answer=dict(decision='restore',round=97,reason='best supported')
        w.tick(self.db)
        self.assertFalse((root/'approved.json').exists())
        self.assertEqual(json.loads((root/'review.json').read_bytes())['plan'],a)
        self.answer=dict(decision='approve',reason='verified restored preview')
        w.tick(self.db)
        self.assertEqual(self.job()['stage'],'approved')
        self.assertEqual(json.loads((root/'decision-100.json').read_bytes())['role'],'supervisor')

    def test_inspection_and_consult_are_separate_turns(self):
        w.tick(self.db)
        self.answer=dict(decision='inspect',views=[dict(box=[0,0,9,6])],historyFrom=1,
                         reason='need pixels')
        w.tick(self.db)
        self.answer=dict(decision='consult',reason='is the dot ink?')
        def invoke(role,**data):
            if 'inspect' in data:return dict(view='YQ==',rgb=[[5,6,7]])
            return self.invoke(role,**data)
        with patch.object(w,'invoke',side_effect=invoke) as calls:
            w.tick(self.db)
            self.answer=dict(decision='defer',reason='need another view')
            w.tick(self.db)
        turns=[c.kwargs for c in calls.call_args_list if c.args==('vision',)]
        self.assertIn('original crop',turns[0]['prompt'])
        self.assertIn('5, 6, 7',turns[0]['prompt'])
        self.assertIn('is the dot ink?',turns[1]['prompt'])
        self.assertIn('independent supervisory',turns[1]['prompt'])
        self.assertEqual(self.job()['stage'],'needs-evidence')

    def test_partial_never_overwrites_a_shared_photo(self):
        self.row['members']=['p','q']
        self.page.update(rows=[self.row,{**self.row,'id':'q','label':'9'}],ids=['p','q'])
        self.answer.update(decision='partial',next='second face')
        self.answer['lines'][0]['climbId']='p'
        w.tick(self.db)
        self.assertEqual(self.job()['stage'],'partial')
        self.assertEqual(json.loads((self.state/self.job()['key']/'partial-1.json').read_bytes())['unresolved'],['q'])
        self.assertNotIn('stage',self.actions)

    def test_authority_hold_only_resumes_on_affected_change(self):
        w.scan(self.db)
        for _ in range(casebook.RETRY_LIMIT):
            w.await_owner(self.db,self.job()['key'],RuntimeError('owner: Error: inactive formation'))
        self.assertEqual(self.job()['stage'],'owner-hold')
        self.page.update(through=6,ids=['other'],rows=[])
        w.scan(self.db)
        self.assertEqual(self.job()['stage'],'owner-hold')
        self.page.update(through=7,ids=['rock'])
        w.scan(self.db)
        self.assertEqual(self.job()['stage'],'waiting-owner')

    def test_permanent_tool_failure_retains_the_original(self):
        def invoke(role,**data):
            if role=='artwork':raise RuntimeError('artwork: bad pixels')
            return self.invoke(role,**data)
        with patch.object(w,'invoke',side_effect=invoke):
            for _ in range(casebook.RETRY_LIMIT-1):
                with self.assertRaises(RuntimeError):w.tick(self.db,self.photo,True)
            w.tick(self.db,self.photo,True)
        self.assertEqual(self.job()['stage'],'tool-review')
        self.assertTrue((self.state/self.job()['key']/'original.jpg').exists())
        self.assertNotIn('bad pixels',json.dumps(casebook.report(self.db)))
        self.assertEqual(casebook.report(self.db)['cases'][0]['cause'],'artwork')

    def test_bad_public_readback_cannot_reapply_or_verify(self):
        job=test_workflow.Workflow.publication_jobs(self)[0]
        self.committed=True
        w.advance(self.db,job['key'],'committed')
        def invoke(role,**data):
            if data.get('action')=='verify':
                return dict(version=job['photo'],pages=[])
            return self.invoke(role,**data)
        with patch.object(w,'invoke',side_effect=invoke):
            for _ in range(casebook.RETRY_LIMIT-1):
                with self.assertRaisesRegex(ValueError,'wrong public trace'):
                    w.tick(self.db,photo=job['photo'])
                self.db.execute('update job set due=0')
            w.tick(self.db,photo=job['photo'])
        def stage():
            return self.db.execute('select stage from job where key=?',(job['key'],)).fetchone()[0]
        self.assertEqual(stage(),'readback-review')
        self.assertFalse((self.state/job['key']/'verified.json').exists())
        self.page.update(through=7,rows=[],ids=[json.loads(job['source'])['parent']])
        w.tick(self.db,photo=job['photo'])
        self.assertEqual(stage(),'verified')
        self.assertNotIn('apply',self.actions)

    def test_rendered_alternatives_survive_replacement(self):
        w.tick(self.db)
        root=self.state/self.job()['key']
        plan=copy.deepcopy(self.answer)
        self.answer['lines'][0]['points'][-1]=[6,8]
        w.tick(self.db)
        casebook.keep_render(root,'solid',b'new drawing',w.write)
        self.assertEqual(casebook.archived(root,1,plan),[b'a',b'c'])
        self.assertEqual((root/'solid.jpg').read_bytes(),b'new drawing')

    def test_upgrade_recovers_failures_once_and_repairs_corrupt_report(self):
        w.scan(self.db)
        self.db.execute('pragma user_version=6')
        w.advance(self.db,self.job()['key'],'pending','artwork: decoder failed',86400)
        (self.state/'handoff.json').write_text('broken')
        w.scan(self.db)
        self.assertEqual(self.job()['stage'],'recovery')
        self.assertEqual(self.job()['due'],0)
        self.assertEqual(json.loads((self.state/'handoff.json').read_bytes()),dict(schema=1,cases=[]))
        w.advance(self.db,self.job()['key'],'pending','artwork: decoder failed',86400)
        w.scan(self.db)
        self.assertEqual(self.job()['stage'],'pending')
        self.assertGreater(self.job()['due'],0)

    def test_rejected_action_preserved_and_exhaustion_survives_restart(self):
        self.answer=dict(decision='approve',reason='no rendering')
        with self.assertRaises(ValueError):w.tick(self.db)
        root=self.state/self.job()['key']
        self.assertEqual(json.loads(next(root.glob('answer-*.json')).read_bytes())['answer'],self.answer)
        w.write(root/'review.json',dict(round=22,supervisor=casebook.SUPERVISOR_TURNS,issue='missing view'))
        w.tick(self.db,self.photo,True)
        self.assertEqual(self.job()['stage'],'needs-evidence')
        self.assertEqual(self.actions.count('vision'),1)

    def test_supervisor_selects_another_decoder_without_approval(self):
        def invoke(role,**data):
            if role=='artwork' and data['decoder']=='auto':
                raise RuntimeError('artwork: original failed')
            if role=='vision' and 'failed photo decoder' in data['prompt']:
                return dict(decoder='pillow',reason='use another decoder')
            return self.invoke(role,**data)
        with patch.object(w,'invoke',side_effect=invoke):
            with self.assertRaises(RuntimeError):w.tick(self.db)
            w.tick(self.db,self.photo,True)
            self.assertEqual(self.job()['stage'],'recovery')
            w.tick(self.db)
        self.assertEqual(self.job()['stage'],'review')
        entry=casebook.decision(self.state/self.job()['key'],1)
        self.assertEqual(entry['context']['decoder'],'pillow')
        self.assertEqual(entry['role'],'supervisor')
        self.assertNotIn('apply',self.actions)

    def test_rebound_partial_becomes_evidence_only(self):
        self.test_partial_never_overwrites_a_shared_photo()
        key=self.job()['key']
        self.page.update(through=6)
        self.row['revision']+=1
        self.answer=dict(decision='inspect',reason='recheck evidence',historyFrom=1)
        w.tick(self.db)
        self.assertNotEqual(key,self.job()['key'])
        entry=casebook.decision(self.state/self.job()['key'],1)
        self.assertEqual(entry['context']['previousBindingWork']['lines'][0]['climbId'],'p')
        self.assertIsNone(entry['proposal'])
        self.assertNotIn('apply',self.actions)

    def test_hung_call_alert_does_not_authorize_another_claim(self):
        w.scan(self.db)
        item=casebook.report(self.db,[self.job()['key']])['cases'][0]
        self.assertEqual(item['state'],'check-progress')
        self.assertEqual(self.job()['stage'],'pending')

    def test_comparison_disagreement_has_an_end(self):
        w.tick(self.db)
        self.answer=dict(decision='approve',reason='checked')
        w.tick(self.db)
        self.comparisons=[dict(photo=self.photo,asset='other')]
        for choices in [[1],[],[1],[],[1]]:
            self.answer=dict(equivalent=choices,reason='view')
            w.tick(self.db)
        self.assertEqual(self.job()['stage'],'needs-evidence')
        self.assertNotIn('apply',self.actions)

    def test_distinct_inspections_of_one_drawing_do_not_signal_oscillation(self):
        w.tick(self.db)
        def invoke(role,**data):
            if 'inspect' in data:
                import base64
                self.assertEqual(w.sha(base64.b64decode(data['image'])),data['photo'])
                return dict(view=data['image'],rgb=[])
            return self.invoke(role,**data)
        with patch.object(w,'invoke',side_effect=invoke):
            for x in range(3):
                self.answer=dict(decision='inspect',views=[dict(source='both',box=[x,0,9,6])],
                                 reason=f'check region {x}')
                w.tick(self.db)
        root=self.state/self.job()['key']
        entry=casebook.decision(root,4)
        self.assertEqual(entry['role'],'reviewer')
        self.assertEqual(entry['context']['inspectionRequest'],'check region 1')
        self.assertEqual(entry['context']['extraImages'],[[5,'original crop'],[6,'clean crop']])
        self.assertEqual([r['source'] for r in entry['context']['toolResults']],['original','clean'])

    def test_new_tool_can_reopen_exhausted_drawing_once(self):
        w.tick(self.db)
        root=self.state/self.job()['key']
        w.write(root/'review.json',dict(round=1,plan=self.answer,supervisor=4,issue='need cleanup detail'))
        w.write(root/'clean.jpg',b'a')
        w.advance(self.db,self.job()['key'],'needs-evidence','look closer')
        self.db.execute('pragma user_version=7')
        self.answer=dict(decision='defer',reason='need original unmarked face')
        w.tick(self.db)
        entry=casebook.decision(root,2)
        self.assertEqual(entry['role'],'supervisor')
        self.assertIn('Matched original',entry['context']['newEvidence'])
        w.tick(self.db)
        self.assertEqual(self.job()['stage'],'needs-evidence')
        self.assertEqual(self.actions.count('vision'),2)

    def test_scoped_extension_allows_correction_and_matched_check_but_never_renews(self):
        w.tick(self.db)
        root=self.state/self.job()['key']
        first=copy.deepcopy(self.answer)
        w.write(root/'review.json',dict(plan=first,round=1,supervisor=3))
        self.answer.update(extraTurns=2,recoveryPlan='inspect lower edge then verify erased dot',
                           views=[dict(source='both',box=[0,0,9,6])])
        self.answer['lines'][0]['points'][-1]=[6,8]
        w.tick(self.db)
        self.assertEqual(self.job()['stage'],'review')
        def invoke(role,**data):
            if 'inspect' in data:return dict(view=data['image'],rgb=[])
            return self.invoke(role,**data)
        with patch.object(w,'invoke',side_effect=invoke):
            self.answer.update(extraTurns=6,recoveryPlan='repeat')
            w.tick(self.db)
            entry=casebook.decision(root,3)
            self.assertEqual(entry['context']['extraImages'],[[5,'original crop'],[6,'clean crop']])
            self.assertEqual(entry['context']['extension']['turns'],2)
            self.assertNotIn('extraTurns',entry['proposal'])
            w.tick(self.db)
        self.assertEqual(self.job()['stage'],'needs-evidence')
        self.assertEqual(json.loads((root/'review.json').read_bytes())['extension']['turns'],2)
        self.assertFalse((root/'approved.json').exists())

    def test_extension_requires_specific_supervisory_action(self):
        answer=dict(decision='inspect',extraTurns=2,recoveryPlan='check crop')
        self.assertEqual(casebook.extension({},answer,False),{})
        for change in (dict(extraTurns=True),dict(extraTurns=7),dict(recoveryPlan=' '),dict(decision='defer')):
            self.assertEqual(casebook.extension({},{**answer,**change},True),{})

    def test_existing_paired_review_gets_one_opportunity_for_new_strategy(self):
        w.tick(self.db)
        root=self.state/self.job()['key']
        w.write(root/'review.json',dict(round=1,plan=self.answer,supervisor=4,pairedTools=True,issue='residual ink'))
        w.write(root/'clean.jpg',b'a')
        w.advance(self.db,self.job()['key'],'needs-evidence','residual ink')
        self.db.execute('pragma user_version=8')
        self.answer=dict(decision='inspect',reason='need matched view',extraTurns=2,
                         recoveryPlan='verify and mask the isolated remaining dot')
        w.tick(self.db)
        memo=json.loads((root/'review.json').read_bytes())
        self.assertEqual(memo['supervisor'],4)
        self.assertEqual(memo['extension']['turns'],2)
        self.assertEqual(self.job()['stage'],'review')
        self.answer=dict(decision='approve',reason='no remaining ink')
        w.tick(self.db)
        self.assertEqual(self.job()['stage'],'approved')
