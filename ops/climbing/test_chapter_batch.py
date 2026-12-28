"""Synthetic chapter fixture shared with the single-rock operator."""
from copy import deepcopy
import unittest

from test_chapter_index import example
from chapter_batch import compile_batch
from chapter_reconcile import STAGE, digest, reconcile


def fixture():
    plan, decisions, review, owners, asset, selection = example()
    for doc in (review, decisions, plan):
        doc.update(eligible=False, network='osm')
    decisions['alternatives'] = {'rows': []}
    sector = decisions['sectors'][0]
    sector['name'] = 's'
    b = sector['rocks'][0]
    b['evidence'].update(sector='s', map='map', mark=b['mapLabel']['mark'])
    b['panels']['p#1']['sources'] = ['k']
    plan['panels'][0]['sectorRevision'] = 1
    plan['sourceCorrections'] = []
    plan['review'] = decisions['review'] = digest(review)
    plan['decisions'] = digest(decisions)
    history = [dict(id=i, kind=k, name=n, revision=2, protected=False, stage='ARCHIVED',
                    parent=p, number=num, retirement='retired' if num else None)
               for i, k, n, p, num in [('x','BOULDER','Rock','s',None),('y','PROBLEM','Line','x','1')]]
    policy = dict(chapter='book', history=digest(history), reading=digest(review), retirement='retired',
                  source={}, scopes={}, archivedAliases=[],
                  groups=[dict(selection, key='a', reason='Compared', legend=selection['lines'], text=['Start'])])
    return review, decisions, plan, owners, history, {'png':asset}, policy


class ChapterBatch(unittest.TestCase):
    def setUp(self):
        self.r, self.d, self.p, self.o, self.h, self.i, self.policy = fixture()

    def compare(self, network='osm'):
        return reconcile(self.r, self.d, self.p, self.o, network)

    def build(self):
        return compile_batch(self.compare(), self.p, self.o, self.h, self.i, self.policy, 'operator', True)

    def test_create_and_repeat(self):
        one = self.build()
        self.assertEqual(self.build(), one)
        self.assertEqual(len(one['creates']), 2)
        for x in one['creates']:
            f = x['contribution']['fields']
            self.assertEqual(f['stage'], STAGE)
            self.assertIsNone(f['spatial']['point'])
            self.assertNotIn('presentation', f['media'][0])
            self.o.append(dict(f, id=x['id'], revision=1, parent=f['parentId'], point=None,
                               grade=f['grade'] and f['grade']['value'], label=f.get('printedLabel'),
                               sector='s', rock=f['parentId']))
        self.assertEqual(self.build()['status'], 'unchanged')
        self.o[-1]['media'] = []
        with self.assertRaises(ValueError):
            self.build()

    def test_lost_evidence_or_pressure_to_publish(self):
        self.d['sectors'][0]['rocks'][0]['challenge']['identity'] = False
        with self.assertRaises(ValueError):
            self.compare()
        self.p['decisions'] = digest(self.d)
        self.assertEqual(self.compare()['counts'], {'review': 1})
        with self.assertRaises(ValueError):
            self.build()
        self.p['navigation'] = True
        with self.assertRaises(ValueError):
            self.compare()

    def test_protected_history_and_duplicates(self):
        self.h[1]['protected'] = True
        self.policy['history'] = digest(self.h)
        with self.assertRaises(ValueError):
            self.build()
        self.o.append(deepcopy(self.o[0]))
        with self.assertRaises(ValueError):
            self.compare()

    def test_access_does_not_inherit_a_route(self):
        walk, = self.compare('updated')['approaches']
        self.assertEqual(walk['written'], 'propose')
        self.assertFalse(walk['currentNetwork'] or walk['navigation'])
        self.o[2]['revision'] += 1
        self.assertEqual(self.compare()['approaches'][0]['written'], 'review')


class Registration(unittest.TestCase):
    def setUp(self):
        self.sector = dict(id='s', rocks=[dict(
            key=k, challenge=dict(identity=True),
            mapLabel=dict(page=p, space='page-1000', mark=[x, y]))
            for k, p, x, y in [('a','p',500,500),('b','q',500,500),('c','q',500,0),('d','q',250,0)]])
        self.sheet = dict(insets=['d'], pages=[
            dict(page=p, left=x, top=0, width=100, height=200) for p,x in [('p',0),('q',100)]],
            controls=[dict(key=k, point=xy, source='Printed', basis='individual')
                      for k,xy in [('a',[0,0]),('b',[.001,0]),('c',[.001,.001])]])

    def test_join_and_exclude_displaced_inset(self):
        from chapter_evidence import assess
        r = assess(self.sector, self.sheet)
        self.assertNotIn('d', r['labels'])
        self.assertFalse(r['automatic'])
        self.assertLess(max(r['residuals'].values()), 1)
        self.assertTrue(all(v['reviewOnly'] and v['precision']=='APPROXIMATE' for v in r['labels'].values()))

    def test_group_is_not_an_anchor(self):
        from chapter_evidence import assess
        self.sheet['controls'][2]['basis']='group'
        self.assertIsNone(assess(self.sector,self.sheet)['labels']['a']['spreadMetres'])
        self.sector['rocks'][0]['challenge']['identity']=False
        self.assertEqual(assess(self.sector,self.sheet)['labels'], {})
        self.sheet['insets'].append('b')
        with self.assertRaises(ValueError):
            assess(self.sector,self.sheet)


if __name__ == '__main__':
    unittest.main()
