"""Synthetic preflight checks beside the pinned authorize.py and ops importer.

The database is stubbed. The separate guide-documentary-check.mjs exercises
the owner's signed import history, linked images, holds and media projection.
"""
import sys
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
from unittest import TestCase, main
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path.cwd()))
import authorize


class PhotoSource(TestCase):
    def setUp(self):
        self.pdf = sha256(b'volume').hexdigest()
        self.other = sha256(b'other').hexdigest()
        self.source, self.subject, self.rid = (str(uuid4()) for _ in range(3))
        guide = 'Collected chapters'
        self.doc = dict(id=self.pdf, edition=dict(title=guide, file='Volume'))
        self.sibling = dict(id=self.other, edition=dict(title=guide, file='Part'), authorized=True)
        self.policy = dict(documents=[self.doc], web={}, held=[])
        self.action = dict(recordId=self.rid, revision=12, decision='correct')
        self.edit = dict(field='classifyPhoto', value=dict(subjectId=self.subject, role='DOCUMENTARY'))
        self.packet = dict(operation='AMEND', original=self.pdf, guide=guide, sourceId=self.source,
                           plan=dict(subject='documentaryPhoto', actions=[self.action]), edits=[self.edit])
        citation = dict(kind='file', sourceId=self.source, guide=guide, subjectId=self.subject)
        self.record = dict(id=self.rid, kind='PROBLEM', climb=dict(sectorId=str(uuid4())), revision=12,
                           visibility='PUBLIC', stage='DEVELOPMENT_ADVANCED', sources=[citation.copy()])
        self.claim = dict(key=f'rocksuite:{self.source}:{self.rid}', revision=2, withdrawn=False,
                          fields=dict(sources=[citation]), claimIds=[str(uuid4())])
        self.state = dict(record=self.record, contributions=[dict(withdrawn=True), self.claim])
        entry = dict(revision=2, fields=deepcopy(self.claim['fields']), evidenceIds=self.claim['claimIds'][:])
        self.row = dict(id=self.rid, head=12, source=self.source, digest=self.pdf, entry=entry)

    def resolve(self, *, rows=None, sealed=None, docs=None):
        policy = self.policy if docs is None else dict(self.policy, documents=docs)
        with patch.object(authorize, 'query', return_value=[self.row] if rows is None else rows) as query:
            authorize.exact_access_document(self.packet, policy, [self.pdf] if sealed is None else sealed,
                                            False, {self.rid: dict(state=self.state)})
            return query

    def test_exact_delivery_for_legacy_volume_and_shared_title(self):
        for docs in ([self.doc], [self.sibling, self.doc], [self.sibling, dict(self.doc, authorized=True)]):
            query = self.resolve(docs=docs)
            query.assert_called_once()
            sql = query.call_args.args[0]
            self.assertIn('rocksuite.climb-seal.v1', sql)
            self.assertIn(self.source, sql)
            self.assertIn(self.rid, sql)
            self.assertRaisesRegex(ValueError, 'sealed climb delivery', self.resolve, docs=docs, rows=[])
            self.assertRaisesRegex(ValueError, 'differs from sealed', self.resolve, docs=docs,
                                   rows=[dict(self.row, digest=self.other)])
        self.resolve(docs=[dict(self.doc, authorized=True)]).assert_not_called()

    def test_broker_and_catalogue(self):
        for sealed in ([], [self.other], [self.pdf, self.other]):
            self.assertRaises(ValueError, self.resolve, sealed=sealed)
        for value in (False, None, 1, 'true'):
            denied = dict(self.doc, authorized=value)
            for docs in ([denied], [self.sibling, denied]):
                self.assertRaisesRegex(ValueError, 'denies', self.resolve, docs=docs)
        for docs in ([self.sibling], [self.doc, self.doc], [dict(self.doc, edition=dict(file='Other'))]):
            self.assertRaises(ValueError, self.resolve, docs=docs)
        for change in (dict(held=[self.pdf]), dict(web={self.pdf: {}})):
            with patch.dict(self.policy, change):
                self.assertRaises(ValueError, self.resolve)

    def test_exact_operation_scope(self):
        for target, change in (
            (self.packet, dict(operation='SUPERSEDE')), (self.action, dict(decision='enrich')),
            (self.edit['value'], dict(role='MARKED')), (self.packet, dict(edits=[self.edit]*2)),
            (self.edit, dict(field='placeAccess')), (self.packet['plan'], dict(subject='placeAccess')),
            (self.edit['value'], dict(subjectId=self.rid)), (self.action, dict(revision=11)),
            (self.record, dict(obsolete=True)), (self.record, dict(stage='ARCHIVED')),
            (self.record, dict(visibility='PRIVATE')), (self.record, dict(climb=None)),
        ):
            with self.subTest(change=change), patch.dict(target, change):
                self.assertRaises(ValueError, self.resolve)

    def test_formation_still_requires_its_own_authority(self):
        self.packet['plan']['subject'] = 'physicalParent'
        self.state['corrections'] = {}
        self.edit['value'] = dict(members=[dict(id=self.rid, revision=12)])
        self.assertRaisesRegex(ValueError, 'unique authorized file', self.resolve)
        self.assertRaisesRegex(ValueError, 'Unapproved formation file', self.resolve,
                               docs=[self.doc, self.sibling])

    def test_holds_pending_edits_and_confirmations(self):
        for key in ('reviewHold', 'pendingCorrections', 'pendingCompletion', 'pendingUpdate'):
            with patch.dict(self.state, {key: {}}):
                self.assertRaisesRegex(ValueError, 'unheld public climb', self.resolve)
        with patch.dict(self.record, review='PENDING'):
            self.assertRaisesRegex(ValueError, 'unheld public climb', self.resolve)
        with patch.dict(self.state, confirmations=[dict(field='media')]):
            self.assertRaisesRegex(ValueError, 'Protected media', self.resolve)
        with patch.dict(self.state, confirmations=[dict(field='description')]):
            self.resolve().assert_called_once()

    def test_new_photo_still_requires_its_own_branch_proof(self):
        self.action['decision'] = 'enrich'
        self.edit['field'] = 'sourcePhoto'
        self.edit['value']['subjectId'] = self.rid
        self.record['kind'] = 'CLIFF'
        del self.record['climb']
        self.assertRaisesRegex(ValueError, 'original branch contribution', self.resolve)
        self.claim.update(key='guide_index:'+self.rid, revision=1)
        self.claim['fields']['sources'][0]['subjectId'] = self.rid
        self.record['sources'][0]['subjectId'] = self.rid
        self.assertRaisesRegex(ValueError, 'signed branch file', self.resolve)
        branch = dict(original=self.pdf, claims=[self.claim])
        self.resolve(rows=[branch]).assert_called_once()
        self.assertRaises(ValueError, self.resolve, docs=[self.sibling, self.doc], rows=[branch])

    def test_delivery_claim_and_resolved_subject(self):
        self.assertRaises(ValueError, self.resolve, rows=[self.row]*2)
        for change in (dict(head=11), dict(id=self.subject), dict(source=str(uuid4()))):
            self.assertRaises(ValueError, self.resolve, rows=[dict(self.row, **change)])
        for change in (dict(revision=1), dict(withdrawn=True), dict(unverified=True), dict(markedReview=True),
                       dict(key='other'), dict(claimIds=[]), dict(fields={})):
            with patch.dict(self.claim, change):
                self.assertRaises(ValueError, self.resolve)
        with patch.dict(self.state, contributions=[self.claim]*2):
            self.assertRaises(ValueError, self.resolve)
        citation, = self.record['sources']
        for sources in ([], [citation]*2, [dict(citation, subjectId=self.rid)], [dict(citation, kind='web')]):
            with patch.dict(self.record, sources=sources):
                self.assertRaises(ValueError, self.resolve)


if __name__ == '__main__':
    main()
