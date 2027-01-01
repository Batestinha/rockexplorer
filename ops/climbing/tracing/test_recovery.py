import json
import unittest
from unittest.mock import patch
import casebook
import recovery as r
import test_workflow
import workflow as w


class Recovery(unittest.TestCase):
    setUp=test_workflow.Workflow.setUp
    invoke=test_workflow.Workflow.invoke

    def start(self):
        w.scan(self.db)
        r.begin(self.db)
        return self.db.execute('select * from job').fetchone()['key']

    def test_return_is_scoped_and_consumed_once(self):
        k=self.start()
        p=self.state/'replies'
        def schedule():
            r.schedule(self.db,self.state,p)
            return self.db.execute('select stage from job').fetchone()[0]
        w.advance(self.db,k,'needs-evidence','key please')
        self.assertEqual(schedule(),'reinspect')
        w.advance(self.db,k,'needs-evidence','still missing')
        self.assertEqual(schedule(),'needs-evidence')
        reply=dict(citation='page 10',finding='number 8b')
        w.write(p,{'x':reply})
        self.assertEqual(schedule(),'needs-evidence')
        w.write(p,{k:reply})
        self.assertEqual(schedule(),'reinspect')
        with patch.object(w,'invoke',wraps=self.invoke) as calls:
            w.tick(self.db)
        self.assertIn('page 10',calls.call_args_list[-1].kwargs['prompt'])
        w.advance(self.db,k,'needs-evidence')
        self.assertEqual(schedule(),'needs-evidence')
        w.advance(self.db,k,'owner-hold','owner: Error: inactive formation')
        w.write(p,{k:dict(reply,citation='page 11')})
        self.assertEqual(schedule(),'owner-hold')

    def test_metrics_require_receipts_and_keep_removed_members(self):
        k=self.start()
        w.advance(self.db,k,'partial')
        self.assertEqual(r.progress(self.db)['cohortLinks'],1)
        w.advance(self.db,k,'committed')
        self.assertEqual(r.progress(self.db)['cohortLinks'],1)
        trace=dict(lines=[dict(climbId='p')],version='v')
        r.receipt(self.db,k,trace)
        r.receipt(self.db,k,trace)
        w.advance(self.db,k,'verified')
        self.assertEqual(r.progress(self.db)['cohortOpen'],0)
        self.db.execute('update job set live=0')
        r.begin(self.db)
        self.assertEqual(r.progress(self.db)['cohortLinks'],1)
        r.assess(self.db)
        r.assess(self.db)
        self.assertEqual(self.db.execute('select count(*) from assessment').fetchone()[0],1)

    def test_slots_persist_and_borrow_capacity(self):
        k=self.start()
        other=dict(self.row,id='q',members=['q'],sha='new')
        w.sync(self.db,dict(ids=['q'],rows=[other],through=5))
        for i in range(8):
            self.assertEqual(w.select_job(self.db,w.VISUAL)['key']==k,i%4!=3)
            self.db.execute('update recovery_clock set slot=slot+1')
        w.advance(self.db,k,'needs-evidence')
        self.assertEqual(w.select_job(self.db,w.VISUAL)['photo'],'new')

    def test_checkpoint_can_continue_but_identical_cycle_needs_evidence(self):
        k=self.start()
        root=self.state/k
        root.mkdir()
        w.write(root/'review.json',dict(round=5,plan=self.answer,supervisor=3))
        w.tick(self.db)
        self.assertIn('consult',json.loads((root/'review.json').read_text()))
        for _ in range(casebook.SUPERVISOR_TURNS):
            w.tick(self.db)
        self.assertEqual(self.db.execute('select stage from job').fetchone()[0],'needs-evidence')

    def test_edit_by_id_preserves_unrelated_lines(self):
        self.answer['lines']=[{'climbId':'a'},{'climbId':'b'}]
        change=dict(reason='repair',lineEdits=[dict(climbId='b',anchor=2)])
        x=w.revise(self.answer,change)
        self.assertEqual(x['lines'],[{'climbId':'a'},change['lineEdits'][0]])
        with self.assertRaises(ValueError):
            w.revise(self.answer,dict(change,lineEdits=[dict(climbId='unknown')]))

    def test_subset_is_public_only_after_independent_review_and_readback(self):
        self.row['members']=['p','q']
        self.page['rows'].append(dict(self.row,id='q',label='9'))
        self.page['ids'].append('q')
        k=self.start()
        self.answer['lines'][0]['climbId']='p'
        self.answer.update(missing=['q'])
        w.tick(self.db)
        self.answer=dict(decision='approve',reason='ink accounted for')
        w.tick(self.db)
        self.assertNotIn('apply',self.actions)
        self.answer.update(cleanSubset=True,next='second face')
        w.tick(self.db)
        with self.assertRaises(OSError):
            w.tick(self.db)
        self.assertEqual(r.progress(self.db)['cohortLinks'],2)
        self.db.execute('update job set due=0')
        w.tick(self.db)
        self.assertEqual(r.progress(self.db)['cohortLinks'],1)
        self.assertEqual(r.progress(self.db)['cohortOpen'],1)
        self.assertEqual(self.db.execute('select stage from job').fetchone()[0],'partial')
        self.assertEqual(self.actions.count('apply'),1)
        root=self.state/k
        proof=json.loads((root/'verified.json').read_bytes())
        r.schedule(self.db,self.state,self.state/'empty')
        self.assertTrue((root/'approved.json').exists())
        w.write(self.state/'new-evidence',{k:dict(citation='guide page 12',finding='another face')})
        r.schedule(self.db,self.state,self.state/'new-evidence')
        self.assertTrue((root/('published-'+proof['version'])/'verified.json').exists())
        self.assertFalse((root/'approved.json').exists())

    def test_existing_partial_is_rendered_without_inventing_a_route(self):
        self.row['members']=['p','q']
        self.page['rows'].append(dict(self.row,id='q',label='9'))
        self.page['ids'].append('q')
        k=self.start()
        self.answer['lines'][0]['climbId']='p'
        self.answer.update(decision='partial',next='second face')
        w.tick(self.db)
        r.schedule(self.db,self.state,self.state/'empty')
        self.answer=dict(decision='defer',reason='need guide key')
        with patch.object(w,'invoke',wraps=self.invoke) as calls:
            w.tick(self.db)
        call=calls.call_args_list[-1].kwargs
        self.assertEqual(len(call['images']),4)
        self.assertIn('"missing": ["q"]',call['prompt'])
        self.assertNotIn('apply',self.actions)
        self.assertFalse((self.state/k/'approved.json').exists())
