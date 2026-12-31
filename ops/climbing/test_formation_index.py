import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

import formation_index as index


class FormationIndex(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.enterContext(patch.object(index, 'RECEIPTS', root))
        self.folder = root / 'delivery' / 'packet'
        self.folder.mkdir(parents=True)
        self.child, self.source, self.sector, decision, mutation = [str(uuid4()) for _ in range(5)]
        self.digest = index.sha(b'edition part 2')
        self.evidence = index.sha(b'listing')
        self.source_ref = dict(kind='file', sourceId=self.source, subjectId=str(uuid4()), guide='Shared')
        entry = dict(book='Shared', id=self.child, sha256=self.digest, evidence=self.evidence,
                     page=self.digest[:16]+'-6', kind='PROBLEM', sector=self.sector, rock=None)
        self.claim = dict(key='guide_index:'+self.child, claimIds=[self.evidence], revision=1, withdrawn=False,
                          fields=dict(kind='PROBLEM', parentId=self.sector, sources=[self.source_ref]))
        records = json.dumps([dict(id=self.child, contribution=self.claim)]).encode()
        draft = json.dumps(dict(idempotencyKey=mutation, climbs=[entry], recordsSha256=index.sha(records),
                                contract='rocksuite.reviewed-guide-index.v1', reader='atlas-listings-v2')).encode()
        (self.folder/'draft.json').write_bytes(draft)
        (self.folder/'records.json').write_bytes(records)
        self.pin = dict(directory='delivery', manifest=index.sha(draft), records=index.sha(records),
                        decisionSha256=index.sha((decision+'\n').encode()))
        self.pins = {mutation: self.pin}
        self.row = dict(id=self.child, revision=2, mutation=mutation, decision=decision, claim=self.claim)
        self.member = dict(id=self.child, revision=2, beforeEvidence=self.evidence)
        self.packet = dict(original=self.digest, sourceId=self.source, guide='Shared', plan=dict(sectorId=self.sector),
                           edits=[dict(value=dict(members=[self.member]))])

    def verify(self, **args):
        index.verify(dict(self.packet, **args), lambda _: [self.row], self.pins)

    def test_exact(self):
        self.verify()
        proof = index.resolve([self.row], self.pins, self.digest, self.source)[self.child]
        self.assertEqual(proof['beforeEvidence'], self.evidence)
        self.assertEqual(proof['page'], self.digest[:16]+'-6')
        self.assertNotIn('decision', proof)

    def test_wrong_chapter_or_source(self):
        for args in (dict(original=index.sha(b'edition part 1')), dict(guide='Different'),
                     dict(sourceId=str(uuid4())), dict(plan=dict(sectorId=str(uuid4())))):
            with self.assertRaises(ValueError):
                self.verify(**args)

    def test_stale_and_changed(self):
        for change in (dict(revision=1), dict(decision=str(uuid4())), dict(mutation=str(uuid4())),
                       *(dict(claim=dict(self.claim, **c)) for c in [dict(withdrawn=True), dict(markedReview=True),
                         dict(unverified=True), dict(revision=2), dict(claimIds=['f'*64])])):
            with patch.dict(self.row, change), self.assertRaises(ValueError):
                self.verify()
        with patch.dict(self.member, beforeEvidence='f'*64), self.assertRaises(ValueError):
            self.verify()
        self.source_ref['subjectId'] = str(uuid4())
        with self.assertRaises(ValueError):
            self.verify()

    def test_every_witness(self):
        self.packet['edits'].append(copy.deepcopy(self.packet['edits'][0]))
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            self.verify()
        self.packet['edits'][1]['value']['members'][0]['id'] = str(uuid4())
        with self.assertRaisesRegex(ValueError, 'Missing'):
            self.verify()

    def test_history(self):
        def query(sql):
            for part in ('c.revision=1', "c.actor='service:rockingest'", "c.operation='CREATE'",
                         "r.state#>>'{record,visibility}'='PUBLIC'", "c.state->'contributions'=r.state->'contributions'"):
                self.assertIn(part, sql)
            return []
        with self.assertRaisesRegex(ValueError, 'Missing'):
            index.history(query, {self.child: 2})
        with self.assertRaises(ValueError):
            index.history(self.fail, {'invalid': 2})

    def test_tamper(self):
        for name in ('draft.json', 'records.json'):
            f = self.folder/name
            raw = f.read_bytes()
            f.write_bytes(raw + b' ')
            with self.assertRaisesRegex(ValueError, 'Changed'):
                self.verify()
            f.write_bytes(raw)

    def test_book_page_requires_the_whole_attested_observation(self):
        item = '7/P32.2'
        key = 'book-' + self.digest + '/' + item
        summary = dict(key=key, label='É')
        obs = dict(page='P32.2', detail='PDF p. 32')
        original = dict(sha256=self.digest, reading=dict(observations={item: obs}))
        def evidence():
            return index.sha(json.dumps([summary, original], ensure_ascii=False, sort_keys=True,
                                        separators=(',', ':')).encode())
        entry = dict(sha256=self.digest, key=key, evidence=evidence())
        self.assertEqual(index.book_page(entry, summary, original), 32)
        self.assertIsNone(index.book_page(entry, dict(summary, label='E'), original))
        self.assertIsNone(index.book_page(dict(entry, sha256='0'*64), summary, original))
        for change in (dict(detail='PDF p. 33'), dict(detail='32'), dict(page='P32.3')):
            original['reading']['observations'][item] = dict(obs, **change)
            self.assertIsNone(index.book_page(dict(entry, evidence=evidence()), summary, original))

    def test_operator_book_pages(self):
        folder = self.folder.with_name('proof')
        self.folder.rename(folder)
        draft = json.loads((folder/'draft.json').read_bytes())
        draft.pop('reader')
        draft['climbs'][0].pop('page')
        def write():
            raw = json.dumps(draft).encode()
            self.pin['manifest'] = index.sha(raw)
            (folder/'draft.json').write_bytes(raw)
        write()
        self.pin.update(format='book-inventory-v1', bookPages={self.evidence: 32})
        self.verify()
        proof = index.resolve([self.row], self.pins, self.digest, self.source)[self.child]
        self.assertEqual(proof['page'], self.digest[:16] + '-32')
        for pages in ({}, {'0'*64: 32}, {self.evidence: True}, {self.evidence: '32'}):
            self.pin['bookPages'] = pages
            with self.assertRaises(ValueError):
                self.verify()
        self.pin['bookPages'] = {self.evidence: 32}
        draft['reader'] = 'another'
        write()
        with self.assertRaises(ValueError):
            self.verify()
        draft.pop('reader')
        draft['climbs'][0]['page'] = self.digest[:16]+'-32'
        write()
        with self.assertRaises(ValueError):
            self.verify()
