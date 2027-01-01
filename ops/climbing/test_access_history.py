"""Set ACCESS_HISTORY_SOCKET to a disposable local PostgreSQL socket directory."""
import copy
import json
import os
from pathlib import Path
import subprocess
import unittest
from uuid import uuid4

import access_history as history


def uid():
    return str(uuid4())


def fixture():
    target, mutation, decision = uid(), uid(), uid()
    data = dict(description='private fixture')
    assessment = history.digest('assessment')
    edit = dict(assessment=assessment, field='placeAccess', value=data,
                finding=history.digest([assessment, data]))
    action = dict(recordId=target, revision=1, finding=edit['finding'], decision='correct')
    plan = dict(subject='placeAccess', actions=[action], sectorId=target,
                job=history.digest('job'), comparison=history.digest('comparison'))
    packet = dict(contract='rockingest.guide-revision.v1', request=mutation, operation='AMEND',
                  original=history.digest('original'), sourceId=uid(), importer=history.digest('file'),
                  guide='private guide', plan=plan, scope=uid(), edits=[edit], review=history.digest(plan))
    manifest = history.digest(packet)
    grant = dict(contract='platform.guide-revision.v1', destination='rockdb', kind='SERVICE',
                 actor=uid(), expires=1234567890, id=decision, operation='AMEND', request=mutation,
                 sector=target, original=packet['original'], scope=packet['scope'], manifest=manifest,
                 importer=packet['importer'], actions=1)
    response = dict(id=mutation, idempotencyKey=mutation, complete=True, payloadSha256=manifest,
                    actions=[action], review=packet['review'], sectorId=target)
    state = dict(record=dict(id=target, revision=2, visibility='PUBLIC', kind='SECTOR',
                             stage='DEVELOPMENT_ADVANCED', **data), corrections=data, createdByHuman=False)
    request = dict(p=packet, grant=grant, after=history.digest([state]))
    prior = dict(state, record=dict(state['record'], revision=1, description=''), corrections={})
    return target, [request, manifest, response, decision, mutation, state, prior]


class ProofTest(unittest.TestCase):
    def test_exact_target_field_and_receipt(self):
        target, proof = fixture()
        self.assertTrue(history.signed(proof, target, 2, 'description'))
        for args in [(uid(), 2, 'description'), (target, 3, 'description'), (target, 2, 'information')]:
            self.assertFalse(history.signed(proof, *args))
        for index, key in [(0, 'grant'), (0, 'after'), (2, 'complete'), (5, 'corrections'), (6, 'record')]:
            altered = copy.deepcopy(proof)
            del altered[index][key]
            self.assertFalse(history.signed(altered, target, 2, 'description'))
        for key in ('actor', 'sector', 'kind', 'id', 'manifest', 'importer', 'request', 'original'):
            altered = copy.deepcopy(proof)
            altered[0]['grant'][key] = 'wrong'
            self.assertFalse(history.signed(altered, target, 2, 'description'))
        proof[0]['p']['guide'] = 'substitute'
        self.assertFalse(history.signed(proof, target, 2, 'description'))

    def test_withheld_requires_exact_typed_decision(self):
        target, (request, _, _, _, _, _, prior) = fixture()
        packet = request['p']
        edit, = packet['edits']
        edit['value'] = dict(navigation=dict(status='withheld', text='private reason'))
        rule = dict(id='rockingest:withheld', kind='SITE_PRACTICE', text='private reason',
                    sourceId=packet['sourceId'], evidenceIds=[edit['assessment'], packet['original']])
        fields = dict(information=dict(schemaVersion=1, accessRules=[rule]))
        state = dict(record=fields, corrections=fields)
        self.assertTrue(history.matches_field(state, prior, 'information', packet, edit))
        for key in ('id', 'text', 'sourceId', 'evidenceIds', 'kind'):
            altered = copy.deepcopy(state)
            altered['record']['information']['accessRules'][0][key] = 'different'
            self.assertFalse(history.matches_field(altered, prior, 'information', packet, edit))
        other = dict(id='ordinary', kind='CLOSURE')
        fields['information']['accessRules'].insert(0, other)
        self.assertFalse(history.matches_field(state, prior, 'information', packet, edit))
        edit['value']['accessRules'] = [other]
        self.assertTrue(history.matches_field(state, prior, 'information', packet, edit))
        prior['record']['information'] = copy.deepcopy(fields['information'])
        edit['value'] = dict(navigation=dict(status='clear'))
        fields['information']['accessRules'].pop()
        self.assertTrue(history.matches_field(state, prior, 'information', packet, edit))
        fields['information']['accessRules'].clear()
        self.assertFalse(history.matches_field(state, prior, 'information', packet, edit))

    def test_environment_inherits_only_exact_prior_rules(self):
        _, (request, _, _, _, _, _, prior) = fixture()
        packet = request['p']
        edit, = packet['edits']
        edit['value'] = dict(environment=dict(condition='OTHER', text='fixture'))
        rule = dict(id='rockingest:environment:'+packet['sourceId']+':OTHER',
                    kind='SITE_PRACTICE', text='fixture', sourceId=packet['sourceId'],
                    evidenceIds=[edit['assessment'], packet['original']])
        info = dict(schemaVersion=1, accessRules=[rule])
        fields = dict(information=info)
        state = dict(record=fields, corrections=fields)
        self.assertTrue(history.matches_field(state, prior, 'information', packet, edit))
        prior['record']['information'] = copy.deepcopy(info)
        edit['value'] = dict(environment=dict(condition='OTHER', remove=True))
        info['accessRules'] = []
        self.assertTrue(history.matches_field(state, prior, 'information', packet, edit))
        info['extra'] = 'unrelated'
        self.assertFalse(history.matches_field(state, prior, 'information', packet, edit))

    def test_legacy_is_a_distinct_unsigned_proof(self):
        target, (_, _, _, _, mutation, state, prior) = fixture()
        source = dict(id=target, revision=1, description='private fixture',
                      source=history.digest('source'), packet=history.digest('packet'))
        plan = history.digest('plan')
        request = dict(operation='GUIDE_ACCESS_NOTE', sources=[source], planDigest=plan,
                       before={target: history.digest(prior)}, after={target: history.digest(state)})
        manifest = history.digest(request)
        proof = [request, manifest, dict(hash=manifest, records=[target], mutationId=mutation),
                 'guide-access-note:'+plan, mutation, state, prior]
        self.assertTrue(history.legacy_note(proof, target, 2))
        self.assertFalse(history.signed(proof, target, 2, 'description'))
        prior['corrections']['description'] = 'human text'
        self.assertFalse(history.legacy_note(proof, target, 2))

    def test_invalid_inputs_never_query(self):
        ref = dict(id=uid(), revision=2, inspectionId=uid(), accessHistory=True)
        for override in [dict(revision=True), dict(revision=0), dict(accessHistory=1),
                         dict(inspectionId='bad'), dict(id="'"), dict(sql='arbitrary')]:
            with self.assertRaises(ValueError):
                history.inspect({**ref, **override}, self.fail, '')


def js(obj):
    return "'" + json.dumps(obj).replace("'", "''") + "'::jsonb"


@unittest.skipUnless(os.getenv('ACCESS_HISTORY_SOCKET'), 'use a disposable local PostgreSQL socket')
class HistoryTest(unittest.TestCase):
    def setUp(self):
        self.target, self.proof = fixture()
        self.ref = dict(id=self.target, revision=2, inspectionId=uid(), accessHistory=True)
        self.guard = Path(__file__).with_name('guide-revision.mjs').read_text().split(
            'export const accessSQL=`', 1)[1].split('`', 1)[0]

    def project(self, actor='service:rockingest', extra=''):
        request, manifest, response, decision, mutation, state, prior = self.proof
        setup = f"""
BEGIN;
CREATE TEMP TABLE records(id text, revision integer, state jsonb);
CREATE TEMP TABLE changes(record_id text, revision integer, state jsonb, actor text, operation text,
                          mutation_id uuid, decision_id text);
CREATE TEMP TABLE mutations(actor text, mutation_id uuid, request jsonb, request_sha256 text, response jsonb);
CREATE TEMP TABLE backfills(snapshot_id uuid, snapshot_sha256 text);
INSERT INTO records VALUES ('{self.target}',2,{js(state)});
INSERT INTO changes VALUES ('{self.target}',1,{js(prior)},'service:other','CREATE',NULL,NULL),
 ('{self.target}',2,{js(state)},'{actor}','EDIT','{mutation}','{decision}');
INSERT INTO mutations VALUES ('{actor}','{mutation}',{js(request)},'{manifest}',{js(response)});
{extra}
"""
        def query(sql):
            return json.loads(subprocess.check_output(
                ['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', os.environ['ACCESS_HISTORY_SOCKET'], '-d', 'postgres'],
                input=setup + sql.replace('climbing.', 'pg_temp.') + '; ROLLBACK;', text=True, timeout=8))
        result = history.inspect(self.ref, query, self.guard)
        for private in [actor, decision, mutation, manifest, request['grant']['actor'], 'private fixture', 'private guide']:
            self.assertNotIn(private, json.dumps(result))
        return result

    def test_signed_and_unsigned_actors(self):
        for actor, origin in [('service:rockingest', 'SIGNED_PLACE_ACCESS'), ('service:other', 'OTHER_SERVICE'),
                              ('service:rockexplorer:guide-access-note', 'OTHER_SERVICE'),
                              ('user:'+uid(), 'HUMAN'), ('unknown', 'UNPROVEN')]:
            result = self.project(actor)
            self.assertEqual(result['chain'], 'CONTIGUOUS')
            field = result['fields']['description']
            self.assertEqual(field['events'][-1]['origin'], origin)
            self.assertEqual(field['guardMachineHistory'], actor == 'service:rockingest')
            self.assertFalse(result['fields']['information']['present'])
        result = self.project(extra='DELETE FROM mutations;')
        self.assertEqual(result['fields']['description']['events'][-1]['origin'], 'UNPROVEN')
        self.assertFalse(result['fields']['description']['guardMachineHistory'])

    def test_guard_does_not_substitute_for_receipt_proof(self):
        for extra in [
            "UPDATE mutations SET request=request-'after';",
            "UPDATE mutations SET response=response-'complete';",
            "UPDATE mutations SET request=request||jsonb_build_object('padding',repeat('x',524289));",
        ]:
            field = self.project(extra=extra)['fields']['description']
            self.assertTrue(field['guardMachineHistory'])
            self.assertEqual(field['events'][-1]['origin'], 'UNPROVEN')

    def test_stale_hidden_missing_and_discontinuous(self):
        for statement in ["UPDATE records SET revision=3;",
                          """UPDATE records SET state=jsonb_set(state,'{record,visibility}','"PRIVATE"');"""]:
            with self.assertRaisesRegex(ValueError, 'stale'):
                self.project(extra=statement)
        for action, chain in [('DELETE FROM changes;', 'MISSING'),
                              ('DELETE FROM changes WHERE revision=1;', 'MISSING_ORIGIN'),
                              ('DELETE FROM changes WHERE revision=2;', 'HEAD_MISMATCH')]:
            self.assertEqual(self.project(extra=action)['chain'], chain)
        self.ref['revision'] = 3
        gap = self.project(extra='UPDATE records SET revision=3; UPDATE changes SET revision=3 WHERE revision=2;')
        self.assertEqual(gap['chain'], 'DISCONTINUOUS')
        self.assertEqual(gap['fields']['description']['events'][-1]['origin'], 'UNPROVEN')

    def test_history_and_projection_limits(self):
        self.ref['revision'] = 515
        result = self.project(extra="""
INSERT INTO changes SELECT id,n,jsonb_set(jsonb_set(state,'{record,description}',to_jsonb(n::text)),
 '{record,revision}',to_jsonb(n)),'service:other','EDIT',NULL,NULL
 FROM records CROSS JOIN generate_series(3,515) n;
UPDATE records SET revision=515,state=(SELECT state FROM changes WHERE revision=515);
""")
        self.assertEqual(result['chain'], 'WINDOW_LIMIT')
        self.assertEqual(result['count'], 512)
        self.assertTrue(result['truncated'])
        events = result['fields']['description']['events']
        self.assertEqual([e['revision'] for e in events], list(range(484, 516)))

    def test_holds_and_current_values_are_independent(self):
        self.ref['revision'] = 3
        result = self.project(extra="""
UPDATE records SET revision=3,state=jsonb_set(jsonb_set(state,'{record,description}','"later"'),
 '{record,revision}','3') || '{"confirmations":[{"field":"description"}],"reviewHold":{},"pendingCorrections":{}}';
INSERT INTO changes SELECT id,revision,state,'user:00000000-0000-0000-0000-000000000001','EDIT',NULL,NULL FROM records;
""")
        field = result['fields']['description']
        self.assertTrue(field['confirmed'])
        self.assertFalse(field['matchesCorrection'])
        self.assertEqual(set(result['restrictions']), {'reviewHold', 'pendingCorrections'})
        self.assertEqual(field['events'][-1]['origin'], 'HUMAN')
        self.assertFalse(field['events'][-2]['matchesCurrent'])
        self.assertTrue(field['events'][-2]['matchesCurrentCorrection'])
        self.assertEqual(field['events'][-2]['origin'], 'SIGNED_PLACE_ACCESS')


if __name__ == '__main__':
    unittest.main()
