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
                          fields=dict(kind='PROBLEM', parentId=self.sector, sources=[self.source_ref],
                                      climb=dict(ownership='SECTOR', sectorId=self.sector, areaId=str(uuid4()),
                                                 regionId=str(uuid4()), rockId=None, routeId=None)))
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

        self.stage_history()

    def verify(self, **args):
        index.verify(dict(self.packet, **args), lambda _: [self.row], self.pins)

    def test_direct_plate(self):
        for step in self.steps:
            r = step['state']['record']
            r.update(sources=[self.source_ref], media=[])
            r['climb'] = dict(r['climb'], drawings=[])
        self.row['ancestry'] = dict(sector=dict(id=self.sector, revision=3),
                                    area=dict(id=r['climb']['areaId'], revision=1),
                                    region=dict(id=r['climb']['regionId'], revision=2))
        policy = dict(documents=[dict(id=self.digest, authorized=True, edition=dict(title='Shared'))], web={})
        args = (lambda _: [copy.deepcopy(self.row)], self.pins, policy, [self.digest])
        proof, audit = index.plate_source(*args, self.digest, self.source, self.child, 2)
        self.assertEqual(proof['context']['revision'], 3)
        self.assertEqual(proof['listing']['page'], self.digest[:16]+'-6')
        self.assertNotIn('changes', str(proof))
        self.assertIn('changes', audit['rows'][0])
        panel = dict(hash='a'*64, crop='b'*64, receipt='c'*64, byteSize=100, assetId=str(uuid4()),
                     page=7, caption='Fixture')
        asset = dict(sha256=panel['hash'], mimeType='image/jpeg',
                     **{k: panel[k] for k in ('assetId', 'byteSize', 'receipt')})
        v = dict(panels=[panel], **{k: proof[k] for k in ('subjectId', 'context', 'listing')})
        packet = dict(self.packet, operation='AMEND', edits=[dict(field='climbPlate', value=v)],
                      plan=dict(subject='climbPlate', sectorId=self.sector,
                                actions=[dict(recordId=self.child, revision=2, decision='enrich')]))
        verify = lambda **delta: index.verify_plate(packet, *args, {panel['crop']: dict(asset, **delta)})
        self.assertEqual(verify(), audit)
        for delta in [dict(receipt='0'*64), dict(assetId=str(uuid4())), dict(web={}), dict(byteSize=1)]:
            with self.assertRaises(ValueError):
                verify(**delta)
        for target, delta in [(policy, dict(held=[self.digest])), (v, dict(subjectId=self.child)),
                              (v['listing'], dict(manifest='d'*64)), (v['context'], dict(revision=4))]:
            with patch.dict(target, delta), self.assertRaises(ValueError):
                verify()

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

    def test_create_diagnostics_identify_only_the_witness(self):
        other = str(uuid4())
        cases = [
            ({}, self.row, 'No signed index registered for CREATE of witness '),
            (self.pins, dict(self.row, decision=other), 'CREATE grant differs from registered signed index for '),
            ({other: self.pin}, dict(self.row, mutation=other), 'Retained index mutation differs from witness CREATE for '),
        ]
        for pins, row, reason in cases:
            with self.subTest(reason=reason):
                with self.assertRaises(ValueError) as inspection:
                    index.resolve([row], pins, self.digest, self.source)
                with self.assertRaises(ValueError) as signing:
                    index.verify(self.packet, lambda _: [row], pins)
                for error in (inspection, signing):
                    self.assertEqual(str(error.exception), reason + self.child)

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
                         "v#>>'{record,visibility}' IS DISTINCT FROM 'PUBLIC'", 'pendingCorrections',
                         'parent.mutation_id=h.mutation_id', 'h.state=r.state'):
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
        for pages in (None, {}, {'0'*64: 32}, {self.evidence: True}, {self.evidence: '32'},
                      {self.evidence: 0}, {self.evidence: 1000000}):
            self.pin['bookPages'] = pages
            with self.assertRaisesRegex(ValueError, 'book inventory page proof for ' + self.child):
                self.verify()
        self.pin['bookPages'] = {self.evidence: 32}
        draft['climbs'].append(dict(draft['climbs'][0], id=str(uuid4()), evidence='0'*64))
        write()
        self.verify()
        draft['climbs'].pop()
        draft['reader'] = 'another'
        write()
        with self.assertRaisesRegex(ValueError, 'Unverified index format'):
            self.verify()
        draft.pop('reader')
        draft['climbs'][0]['page'] = self.digest[:16]+'-32'
        write()
        with self.assertRaisesRegex(ValueError, 'book inventory page proof for ' + self.child):
            self.verify()
        draft['climbs'].clear()
        write()
        with self.assertRaisesRegex(ValueError, 'Missing signed listing or contribution for ' + self.child):
            self.verify()

    def stage_history(self):
        state = dict(record=dict(id=self.child, revision=1, kind='PROBLEM', parentId=self.sector,
                                 visibility='PUBLIC', stage='DEVELOPMENT_STARTED', climb=self.claim['fields']['climb']),
                     corrections={}, createdByHuman=False, contributions=[self.claim])
        self.steps = [dict(revision=1, state=state)]
        self.row['changes'] = self.steps
        self.row['revision'] = self.member['revision'] = 2
        stage = 'DEVELOPMENT_ADVANCED'
        before = dict(state, record=dict(state['record'], stage=stage, revision=2), corrections=dict(stage=stage))
        self.steps.append(dict(revision=2, state=before, actor='service:rockexplorer:guide-stage',
                               operation='EDIT', machineStage=True))
        self.packets = []

    def amendment(self):
        self.stage_history()
        self.add_grade('1')

    def add_grade(self, label):
        prev = self.steps[-1]['state']
        claim = prev['contributions'][0]
        mutation, decision = str(uuid4()), str(uuid4())
        evidence = index.sha(label.encode())
        reading = dict(id=label, sourceId=self.source, evidenceIds=[evidence])
        new = dict(gradeReadings=[reading])
        old = prev['record'].get('information', {}).get('gradeReadings', [])
        updated = dict(schemaVersion=1, gradeReadings=old + [reading])
        rev = len(self.steps) + 1
        revised = dict(claim, fields=dict(claim['fields'], information=updated),
                       claimIds=claim['claimIds'] + [evidence], revision=claim['revision'] + 1)
        after = dict(prev, contributions=[revised], record=dict(prev['record'], revision=rev, information=updated))
        self.steps.append(dict(revision=rev, actor='service:rockingest', operation='EDIT', state=after,
                               mutation=mutation, decision=decision))
        action = dict(recordId=self.child, revision=rev-1, decision='enrich', finding='sample')
        packet = dict(contract='rockingest.guide-revision.v1', operation='AMEND', sourceId=self.source,
                      original=self.digest, guide='Shared', request=mutation, scope='scope', importer='pin',
                      plan=dict(subject='climbing', sectorId=self.sector, actions=[action]),
                      edits=[dict(field='boulderGrades', assessment=evidence, finding='sample', value=new)])
        digest = index.sha(index.canonical(packet))
        grant = dict(id=decision, contract='platform.guide-revision.v1', operation='AMEND', destination='rockdb',
                     manifest=digest, kind='SERVICE', original=self.digest, request=mutation, sector=self.sector,
                     actions=1, scope='scope', importer='pin')
        self.packets.append(dict(id=mutation, packet=packet, grant=grant, digest=digest))
        self.row['revision'] = self.member['revision'] = rev

    def check_amendment(self):
        def query(sql):
            if 'FROM climbing.records' in sql:
                return [self.row]
            self.assertIn("response->'complete'='true'", sql)
            self.assertIn("response->'actions'=request#>'{p,plan,actions}'", sql)
            return self.packets
        return index.verify(self.packet, query, self.pins)

    def test_multiple_additive_observations_keep_original(self):
        self.amendment()
        self.add_grade('2')
        self.check_amendment()
        with patch.dict(self.member, beforeEvidence=self.packets[0]['packet']['edits'][0]['assessment']):
            with self.assertRaises(ValueError):
                self.check_amendment()

    def test_replacement_or_missing_history(self):
        self.amendment()
        self.add_grade('1')
        with self.assertRaises(ValueError):
            self.check_amendment()
        self.amendment()
        self.steps.pop(1)
        with self.assertRaises(ValueError):
            self.check_amendment()
        self.amendment()
        self.packets.clear()
        with self.assertRaises(ValueError):
            self.check_amendment()

    def test_protected_and_reverted_changes(self):
        self.amendment()
        self.add_grade('2')
        step = self.steps[2]
        state = step['state']
        for target, delta in [
            (self.steps[1], dict(machineStage=False)), (step, dict(actor='human')),
            (step, dict(operation='ARCHIVE')), (step, dict(decision='substituted')),
            (state, dict(reviewHold=True)), (state, dict(createdByHuman=True)),
            (state, dict(corrections={'grade': 'protected'})),
            (state, dict(record=dict(state['record'], parentId=str(uuid4())))),
        ]:
            with patch.dict(target, delta), self.assertRaises(ValueError):
                self.check_amendment()
        for delta in [dict(withdrawn=True), dict(unverified=True), dict(markedReview=True),
                      dict(key='replaced'), dict(claimIds=['other']), dict(revision=4),
                      dict(fields=dict(state['contributions'][0]['fields'], sources=[]))]:
            with patch.dict(state, contributions=[dict(state['contributions'][0], **delta)]):
                with self.assertRaises(ValueError):
                    self.check_amendment()

    def test_reject_substituted_amendment(self):
        self.amendment()
        item = self.packets[0]
        for delta in [dict(kind='USER'), dict(manifest='other'), dict(original='other'), dict(scope='other')]:
            with patch.dict(item['grant'], delta), self.assertRaises(ValueError):
                self.check_amendment()
        with patch.dict(item['packet'], guide='different'), self.assertRaises(ValueError):
            self.check_amendment()
        for key, value in [('sourceId', str(uuid4())), ('guide', 'other')]:
            packet = dict(item['packet'], **{key: value})
            digest = index.sha(index.canonical(packet))
            with patch.dict(item, packet=packet, digest=digest, grant=dict(item['grant'], manifest=digest)):
                with self.assertRaises(ValueError):
                    self.check_amendment()

    def test_signed_edit_must_be_only_new_bound_readings(self):
        for change in ('replace', 'other-field', 'evidence', 'action', 'order', 'source'):
            with self.subTest(change=change):
                self.amendment()
                self.add_grade('2')
                item = self.packets[1]
                packet = copy.deepcopy(item['packet'])
                edit = packet['edits'][0]
                reading = edit['value']['gradeReadings'][0]
                if change == 'replace':
                    reading['id'] = '1'
                elif change == 'other-field':
                    edit['value']['grade'] = 'changed'
                elif change == 'evidence':
                    reading['evidenceIds'] = [self.evidence]
                elif change == 'action':
                    packet['plan']['actions'][0]['recordId'] = str(uuid4())
                elif change == 'order':
                    packet['plan']['actions'][0]['revision'] = 1
                else:
                    reading['sourceId'] = str(uuid4())
                digest = index.sha(index.canonical(packet))
                item.update(packet=packet, digest=digest, grant=dict(item['grant'], manifest=digest))
                with self.assertRaises(ValueError):
                    self.check_amendment()

    def test_changed_history_cannot_be_empty_or_out_of_order(self):
        self.amendment()
        for steps in ([], self.steps[::-1], self.steps[:1] + self.steps[2:] * 2):
            with patch.dict(self.row, changes=steps), self.assertRaises(ValueError):
                self.check_amendment()

    def test_retired_position_needs_original_inventory_even_without_page(self):
        holder = str(uuid4())
        child = dict(id=self.child, revision=4, subjectId=self.source_ref['subjectId'], evidence=self.evidence)
        binding = dict(child=child, revision=8, receipt=index.sha(b'retirement'))
        proof = dict(holder=holder, child=self.child, child_head=4, retired=8, receipt=binding['receipt'],
                     continuous=True, child_verified=True, creation=self.row['mutation'],
                     decision=self.row['decision'], claim=self.claim)
        self.pin.update(format='book-inventory-v1', bookPages={})
        self.folder.rename(self.folder.parent/'proof')
        draft_path = self.folder.parent/'proof/draft.json'
        draft = json.loads(draft_path.read_bytes())
        del draft['reader'], draft['climbs'][0]['page']
        draft_path.write_bytes(index.canonical(draft))
        self.pin['manifest'] = index.sha(draft_path.read_bytes())

        def resolve(rows=None, **changes):
            def query(sql):
                self.assertIn("ARRAY['" + holder + "']", sql)
                self.assertIn("ARRAY['" + self.child + "']", sql)
                return [proof] if rows is None else rows
            return index.retired_positions(dict(self.packet, **changes), {holder: binding}, query,
                                           self.pins, 'SELECT $1,$2')

        self.assertEqual(resolve(), [proof])
        with self.assertRaises(ValueError):
            self.verify()  # No page attestation for the independent formation-creation path.
        for change in (dict(original='0'*64), dict(sourceId=str(uuid4())), dict(guide='Different'),
                       dict(plan=dict(sectorId=str(uuid4())))):
            with self.assertRaises(ValueError):
                resolve(**change)
        for changes in (dict(continuous=False), dict(child_verified=False), dict(decision=str(uuid4())),
                        dict(receipt='0'*64), dict(child_head=3), dict(retired=7),
                        dict(creation=str(uuid4())), dict(claim=dict(self.claim, withdrawn=True))):
            with self.assertRaises(ValueError):
                resolve([dict(proof, **changes)])
        for rows in ([], [proof, proof]):
            with self.assertRaises(ValueError):
                resolve(rows)
        for changes in (dict(subjectId=str(uuid4())), dict(evidence='1'*64)):
            with patch.dict(child, changes), self.assertRaises(ValueError):
                resolve()
        draft_path.write_bytes(b'{}')
        with self.assertRaisesRegex(ValueError, 'Changed retained'):
            resolve()

    def tree(self, field='areaId'):
        prior = self.steps[-1]['state']
        revision = len(self.steps) + 1
        climb = dict(prior['record']['climb'], **{field: str(uuid4())})
        state = dict(prior, corrections=dict(prior['corrections'], climb=climb),
                     record=dict(prior['record'], revision=revision, climb=climb))
        mutation, decision = str(uuid4()), str(uuid4())
        self.steps.append(dict(revision=revision, actor='service:rockingest', operation='EDIT',
                               mutation=mutation, decision=decision, reparent=True, state=state))
        action = dict(recordId=self.sector if field == 'areaId' else climb['areaId'], revision=2,
                      decision='correct', finding=index.sha(b'move'))
        plan = dict(subject='placeTree', sectorId=self.sector, actions=[action],
                    context=dict(revision=2, seal=index.sha(b'seal')))
        packet = dict(contract='rockingest.guide-revision.v1', operation='AMEND', sourceId=self.source,
                      original=self.digest, guide='Shared', request=mutation, scope='scope', importer='pin',
                      plan=plan, review=index.sha(index.canonical(plan)),
                      edits=[dict(field='placeTree', finding=action['finding'], value=dict(mode='move'))])
        digest = index.sha(index.canonical(packet))
        grant = dict(id=decision, contract='platform.guide-revision.v1', operation='AMEND', destination='rockdb',
                     manifest=digest, kind='SERVICE', original=self.digest, request=mutation, sector=self.sector,
                     actions=1, scope='scope', importer='pin')
        self.packets.append(dict(id=mutation, packet=packet, grant=grant, digest=digest))
        self.member['revision'] = self.row['revision'] = revision
        self.row['ancestry'] = dict(sector=dict(id=self.sector, revision=3),
                                    area=dict(id=climb['areaId'], revision=2),
                                    region=dict(id=climb['regionId'], revision=4))
        self.packet['plan']['context'] = dict(revision=3, area=self.row['ancestry']['area'],
                                              region=self.row['ancestry']['region'])

    def test_sealed_reparent_and_separate_move(self):
        self.tree()
        audit = self.check_amendment()
        self.assertEqual(len(audit['rows']), 1)
        self.assertEqual(len(audit['packets']), 1)
        self.assertNotIn('packets', audit['rows'][0])
        action = dict(recordId=self.child, revision=3)
        move = dict(self.packet, plan=dict(self.packet['plan'], subject='hierarchy', actions=[action]),
                    edits=[dict(value=dict(mode='move'))])
        chart = {self.child: dict(state=self.steps[-1]['state'])}
        members = index.corrected(move, chart)
        self.assertEqual(members, [dict(id=self.child, revision=3)])
        def query(sql):
            return [self.row] if 'FROM climbing.records' in sql else self.packets
        index.verify(move, query, self.pins, members)
        with patch.dict(move['plan']['context'], revision=2), self.assertRaises(ValueError):
            index.verify(move, query, self.pins, members)

    def test_inherited_inspection_reports_current_heads_and_original_listing(self):
        self.tree()
        def query(sql):
            return [self.row] if 'FROM climbing.records' in sql else self.packets
        rows = index.history(query, {self.child: 3})
        proof = index.resolve(rows, self.pins, self.digest, self.source)[self.child]
        self.assertEqual(proof['ancestry'], dict(self.row['ancestry'], revision=3, treeRevisions=[3]))
        self.assertEqual(proof['beforeEvidence'], self.evidence)
        self.assertEqual(proof['manifest'], self.pin['manifest'])
        self.assertFalse({'changes', 'packets', 'decision', 'claim'} & proof.keys())
        with patch.dict(self.row['ancestry']['sector'], id=str(uuid4())), self.assertRaisesRegex(
                ValueError, 'Stale formation ancestry'):
            self.check_amendment()

    def test_multiple_moves_and_readings(self):
        self.amendment()
        self.tree()
        self.tree('regionId')
        self.add_grade('2')
        self.check_amendment()
        with patch.dict(self.steps[3], reparent=False), self.assertRaises(ValueError):
            self.check_amendment()

    def test_protect_entire_parent_transition(self):
        self.tree()
        step = self.steps[-1]
        state = step['state']
        for target, delta in [
            (step, dict(actor='user')), (step, dict(decision='wrong')), (step, dict(reparent=False)),
            (state, dict(reviewHold={})), (state, dict(pendingCorrections={})), (state, dict(corrections={})),
            (self.steps[1]['state']['record'], dict(name='reverted')),
            (state['record'], dict(name='edited')), (state['record'], dict(media=[{}])),
            (state['record']['climb'], dict(rockId=str(uuid4()))), (state['record']['climb'], dict(ownership='ROCK')),
            (self.packets[0]['grant'], dict(kind='USER')), (self.packets[0]['grant'], dict(manifest='other')),
            (self.packet['plan']['context'], dict(region=dict(id=str(uuid4()), revision=4))),
            (self.member, dict(revision=2)), (self.row, dict(changes=self.steps[1:])),
        ]:
            with self.subTest(delta=delta), patch.dict(target, delta), self.assertRaises(ValueError):
                self.check_amendment()
        self.packets.clear()
        with self.assertRaisesRegex(ValueError, 'Missing completed'):
            self.check_amendment()
