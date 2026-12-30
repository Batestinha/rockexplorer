import base64
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import workflow as w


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
        for obj,value in [('STATE',self.state),('invoke',self.invoke),('release_lock',lambda:(self.state/'lock').open('a')),('ensure_runtimes',lambda:None)]:
            p=patch.object(w,obj,value)
            p.start()
            self.addCleanup(p.stop)

    def invoke(self,role,**args):
        action=args.get('action',role)
        self.actions.append(action)
        if action=='scan':return self.page
        if action=='current':return dict(comparisons=getattr(self,'comparisons',[]))
        if action=='read':return dict(image=base64.b64encode(b'marked').decode())
        if role=='vision':return self.answer
        if role=='artwork':
            return dict(width=16,height=10,seeds=[],clean='YQ==',overlay='Yg==',mask='mask')
        if action in ('preview','rehearse'):return dict(seal='same')
        if action=='apply':
            self.committed=True
            raise OSError('lost acknowledgement')
        if action=='lookup':return dict(committed=self.committed)
        return {}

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

    def test_no_self_approval(self):
        self.answer=dict(decision='approve',reason='skipped drawing')
        with self.assertRaises(ValueError):w.tick(self.db)
        self.assertFalse(list(self.state.glob('*/approved.json')))
        self.assertNotIn('apply',self.actions)
