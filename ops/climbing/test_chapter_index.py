"""Synthetic fixtures. No production guide text or IDs."""
import copy
import runpy
import unittest
from pathlib import Path

compile_index = runpy.run_path(str(Path(__file__).with_name('chapter-index.py')))['compile_index']


def example():
    stage = 'DEVELOPMENT_ADVANCED'
    base = dict(stage=stage, reviewOnly=True, navigation=False)
    label = dict(page='map', mark=[300, 225])
    image = dict(sha256='png', size=[50, 80])
    panel = dict(panel='p#1', sectorId='s', replacement=False, members=['k'], asset=image)
    problem = dict(source='k', name='Line', grade='6A', record=None)
    row = dict(problem, printed='1', page='p', panel='p#1', issues=[])
    rock = dict(rock=None, key='a', heading='A', ref='rock', mapLabel=label, holds=[],
                challenge=dict(map=True, identity=True, panels=['p#1']),
                evidence=dict(status='single', panels=['p#1']), panels={'p#1': dict(asset=image)}, rows=[row])
    decisions = dict(base, contract='rockingest.chapter-resolution.v1', ownerDigest='catalogue',
                     chapter='book', sectors=[dict(id='s', revision=1, rocks=[rock])])
    walk = dict(stage=stage, kind='APPROACH', sectorId='s', sectorRevision=1, parkingId='p',
                parkingRevision=1, parentId='a', minutes=7, metres=None, name='Start', description='Walk',
                gaps='No surveyed route.', evidence={'access': 'page'}, holds=[], line=None, segmentIds=[])
    candidate = dict(problem, printed='1', sectorId='s', holds=[], changes={}, photo='p#1')
    plan = dict(base, contract='rockingest.chapter-plan.v1', catalogue='catalogue',
                climbs=[candidate], panels=[panel], approaches=[walk])
    entry = dict(problem, state='unmatched', candidates=[], printedMarking='topo', label='1', page='p')
    review = dict(base, contract='rockingest.chapter-review.v1', ownerDigest='catalogue', chapter='book',
                  run='run', edition='edition', packets={'map':'image','p':'panel','access':'page'},
                  sectors=[dict(id='s', entries=[entry])])
    owners = [dict(id=i, kind=k, revision=1, name=i, visibility='PUBLIC', obsolete=None, parent=parent,
                   point=[1, 2], stage=stage) for i,k,parent in
              [('a','AREA','r'),('s','SECTOR','a'),('p','PARKING','a')]]
    selection = dict(chapter='book', sector='s', ref='rock', map=label, resolved=[], heading='A',
                     rationale='Checked', lines=[['1', 'Line', '6A']], attribution='Guide', source={},
                     name='Rock', hint='A', descriptions=['Start'], walks=[['s','p',7,None]])
    asset = dict(original='png', width=50, height=80, assetId='media', sha256='hash', mimeType='image/jpeg', byteSize=10)
    return plan, decisions, review, owners, asset, selection


class Chapter(unittest.TestCase):
    def test_exact(self):
        manifest, inputs = compile_index(*example())
        self.assertEqual((manifest, inputs), compile_index(*example()))
        self.assertEqual(manifest['climbs'], 1)
        rock, line, walk = [x['contribution']['fields'] for x in inputs]
        self.assertTrue(all(x['stage'] == 'DEVELOPMENT_ADVANCED' for x in (rock, line, walk)))
        self.assertEqual(rock['media'][0]['problemIds'], [inputs[1]['id']])
        self.assertEqual(line['parentId'], inputs[0]['id'])
        self.assertEqual(line['media'], rock['media'])
        self.assertIsNone(rock['spatial']['point'])
        self.assertIsNone(walk['sourceAccess']['metres'])
        self.assertIsNone(walk['line'])
        self.assertEqual(walk['segmentIds'], [])

    def test_drift(self):
        for path, value in [((0,'approaches',0,'segmentIds'), ['legacy']), ((0,'approaches',0,'line'), {}),
                            ((0,'approaches',0,'metres'),450), ((0,'stage'),'EARLY'),
                            ((1,'sectors',0,'rocks',0,'challenge','identity'),False),
                            ((2,'sectors',0,'entries',0,'candidates'),['existing']),
                            ((3,2,'revision'),2), ((4,'original'),'different'), ((5,'lines'),[])]:
            with self.subTest(path=path):
                data = copy.deepcopy(example())
                obj = data
                for field in path[:-1]:
                    obj = obj[field]
                obj[path[-1]] = value
                with self.assertRaises(ValueError):
                    compile_index(*data)


if __name__ == '__main__':
    unittest.main()
