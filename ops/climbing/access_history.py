"""Private, read-only projector for two independent access fields.

Never send an audit row, receipt payload, state, principal or prose to the reader.
The guard column is taken from the installed importer, not a second write policy.
"""
import hashlib
import json
import re

FIELDS = ('description', 'information')
SQL = """
WITH target AS (
 SELECT id,revision,state FROM climbing.records WHERE id=__ID__
 AND state#>>'{record,visibility}'='PUBLIC' AND state#>>'{record,stage}'<>'ARCHIVED'
 AND state#>>'{record,kind}' IN ('REGION','AREA','SECTOR','CLIFF','BOULDER','PARKING','APPROACH')
), history AS MATERIALIZED (
 SELECT c.revision,c.state,c.operation,c.actor,c.decision_id,c.mutation_id,
        lag(c.state) OVER w prior,lag(c.revision) OVER w previous
 FROM target t JOIN climbing.changes c ON c.record_id=t.id
 WHERE c.revision BETWEEN t.revision-511 AND t.revision
 WINDOW w AS (ORDER BY c.revision)
), events AS (
 SELECT h.*,k.field,
   h.state->'record'->k.field IS DISTINCT FROM prior->'record'->k.field published,
   h.state->'corrections'->k.field IS DISTINCT FROM prior->'corrections'->k.field corrected
 FROM history h CROSS JOIN (VALUES ('description'),('information')) k(field)
), guard AS (__GUARD__), changes AS (
 SELECT * FROM events WHERE corrected OR published ORDER BY revision DESC,field LIMIT 33
)
SELECT json_build_object(
 'head',t.revision,'first',(SELECT min(revision) FROM history),
 'count',(SELECT count(*) FROM history),
 'anchored',EXISTS(SELECT FROM history h WHERE previous IS NULL AND operation='CREATE' AND
  ((revision=1 AND actor<>'migration:climbing-core') OR (actor='migration:climbing-core' AND EXISTS(SELECT FROM climbing.backfills b
   WHERE b.snapshot_id=h.mutation_id AND b.snapshot_sha256=h.decision_id)))),
 'headMatches',EXISTS(SELECT FROM history h WHERE h.revision=t.revision AND h.state=t.state),
 'restrictions',ARRAY(SELECT key FROM jsonb_object_keys(t.state) key
   WHERE key IN ('reviewHold','pendingUpdate','pendingCompletion','pendingCorrections')),
 'humanCreated',t.state->'createdByHuman'='true',
 'reviewPending',coalesce(t.state#>>'{record,review}','ACCEPTED')<>'ACCEPTED',
 'fields',(SELECT json_object_agg(field,json_build_object(
    'confirmed',EXISTS(SELECT FROM jsonb_array_elements(t.state->'confirmations') c
                      WHERE c->>'field'=field),
    'present',t.state->'record' ? field,'corrected',t.state->'corrections' ? field,
    'matchesCorrection',t.state->'record'->field=t.state->'corrections'->field,
    'guardMachineHistory', (SELECT bool_and(machine) FROM guard g WHERE g.field=k.field AND g.head=t.revision)))
   FROM (VALUES ('description'),('information')) k(field)),
 'events',coalesce((SELECT json_agg(json_build_object(
    'revision',e.revision,'field',e.field,'published',published,'corrected',corrected,
    'removed',corrected AND NOT (e.state->'corrections' ? e.field),
    'matchesCurrent',e.state->'record'->e.field IS NOT DISTINCT FROM t.state->'record'->e.field,
    'matchesCurrentCorrection',e.state->'corrections'->e.field=t.state->'corrections'->e.field,
    'adjacent',previous=e.revision-1,
    'operation',CASE WHEN e.operation IN ('CREATE','EDIT','MEDIA','SOURCE_WITHDRAWAL','CLIMB_DELIVERY')
                         THEN e.operation::text ELSE 'OTHER' END,
    'actorClass',CASE WHEN e.actor='service:rockingest' THEN 'RESIDENT'
      WHEN e.actor='service:rockexplorer:guide-access-note' THEN 'GUIDE_ACCESS_NOTE'
      WHEN e.actor LIKE 'service:%' THEN 'OTHER_SERVICE'
      WHEN e.actor='migration:climbing-core' THEN 'MIGRATION'
      WHEN e.actor ~ '^(user:)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN 'HUMAN'
      ELSE 'UNKNOWN' END,
    'mutationPresent',m.mutation_id IS NOT NULL,
    'grantPresent',coalesce(m.request ? 'grant',false),
    'legacy',CASE WHEN e.actor='service:rockexplorer:guide-access-note'
      AND e.operation='EDIT' AND e.field='description' AND previous=e.revision-1
      AND octet_length(m.request::text)+octet_length(m.response::text)
          +octet_length(e.state::text)+octet_length(e.prior::text)<=524288
      THEN json_build_array(m.request,m.request_sha256,m.response,e.decision_id,e.mutation_id,e.state,e.prior) END,
    'proof',CASE WHEN e.actor='service:rockingest' AND e.operation='EDIT'
      AND m.request#>>'{p,plan,subject}'='placeAccess'
      AND octet_length(m.request::text)+octet_length(m.response::text)+octet_length(e.state::text)
          +octet_length(e.prior::text)<=524288
      THEN json_build_array(m.request,m.request_sha256,m.response,e.decision_id,e.mutation_id,e.state,e.prior) END
 ) ORDER BY e.revision,e.field) FROM changes e LEFT JOIN climbing.mutations m
 ON m.actor=e.actor AND m.mutation_id=e.mutation_id),'[]'))
FROM target t
"""


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False,
                                     separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def canonical(value):
    return isinstance(value, str) and re.fullmatch('[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', value) is not None


def legacy_note(proof, target, revision):
    # This operator committed canonical snapshots, not a signed service grant.
    if not proof:
        return False
    try:
        request, manifest, response, decision, mutation, state, prior = proof
        source, = [s for s in request['sources'] if s['id'] == target]
        text = source['description']
        expected = dict(prior, record=dict(prior['record'], revision=revision, description=text),
                        corrections=dict(prior['corrections'], description=text))
        return bool(request['operation'] == 'GUIDE_ACCESS_NOTE' and digest(request) == manifest
                    and response['mutationId'] == mutation and response['hash'] == manifest
                    and target in response['records'] and canonical(mutation)
                    and all(re.fullmatch('[a-f0-9]{64}', v) for v in
                            (request['planDigest'], source['packet'], source['source']))
                    and decision == 'guide-access-note:' + request['planDigest']
                    and prior['record']['id'] == target and prior['record']['description'] == ''
                    and prior['record']['revision'] == source['revision'] == revision - 1
                    and 'description' not in prior['corrections'] and state == expected
                    and request['before'][target] == digest(prior) and request['after'][target] == digest(state))
    except (AttributeError, KeyError, TypeError, ValueError):
        return False


def matches_field(state, prior, field, packet, edit):
    stored = state['record'][field]
    if stored != state['corrections'][field] or stored == prior['record'].get(field):
        return False
    value = edit['value']
    if field == 'description':
        return isinstance(stored, str) and stored == value['description']
    if not {'accessRules', 'navigation', 'environment'} & value.keys():
        return False
    # Compare the complete information postimage. A matching navigation tag
    # alone cannot attest an unrelated rule or a change to another key.
    before = prior['record'].get('information') or {}
    rules = before.get('accessRules', [])
    nav_ids = ('rockingest:directions', 'rockingest:withheld')
    prefix = 'rockingest:environment:'
    nav = [r for r in rules if r['id'] in nav_ids]
    conditions = [r for r in rules if r['id'].startswith(prefix)]
    ordinary = value.get('accessRules', [r for r in rules if r not in nav and r not in conditions])
    if any(r['id'] in nav_ids or r['id'].startswith(prefix) for r in ordinary):
        return False
    basis = dict(kind='SITE_PRACTICE', sourceId=packet['sourceId'],
                 evidenceIds=[edit['assessment'], packet['original']])
    if 'environment' in value:
        env = value['environment']
        identity = prefix + packet['sourceId'] + ':' + env['condition']
        index = next((i for i, r in enumerate(conditions) if r['id'] == identity), len(conditions))
        if env.get('remove') is True:
            if index == len(conditions):
                return False
            conditions.pop(index)
        else:
            rule = dict(basis, id=identity, text=env['text'])
            if 'sourceDate' in env:
                rule['sourceDate'] = env['sourceDate']
            conditions[index:index+1] = [rule]
    if 'navigation' in value:
        navigation = value['navigation']
        status = navigation['status']
        if status not in ('clear', 'directions', 'withheld'):
            return False
        nav = [] if status == 'clear' else [dict(basis, id='rockingest:'+status, text=navigation['text'])]
    return stored == {'schemaVersion': 1, **before, 'accessRules': ordinary + conditions + nav}


def signed(proof, target, revision, field):
    """Check the authenticated owner receipt, including its single-target postimage.

    Do not infer proof for omitted siblings, another edit in the same record,
    noncanonical encodings or a matching actor without an authenticated grant.
    """
    if not proof:
        return False
    try:
        request, manifest, response, decision, mutation, state, prior = proof
        packet, grant = request['p'], request['grant']
        plan = packet['plan']
        action, = plan['actions']
        edit, = packet['edits']
        value = edit['value']
        return bool(all(canonical(v) for v in (decision, mutation, grant['actor'], packet['scope'], plan['sectorId']))
                    and packet['contract'] == 'rockingest.guide-revision.v1'
                    and packet['operation'] == 'AMEND' and packet['request'] == mutation
                    and plan['subject'] == 'placeAccess' and digest(plan) == packet['review']
                    and action == dict(recordId=target, revision=revision-1, decision='correct', finding=edit['finding'])
                    and edit['field'] == 'placeAccess' and digest([edit['assessment'], value]) == edit['finding']
                    and digest(packet) == manifest
                    and all(re.fullmatch('[a-f0-9]{64}', v) for v in (packet['original'], packet['importer'], edit['assessment']))
                    and type(grant['expires']) is int and grant['expires'] > 0
                    and grant == dict(contract='platform.guide-revision.v1', destination='rockdb',
                                      kind='SERVICE', actor=grant['actor'], expires=grant['expires'],
                                      id=decision, operation='AMEND', request=mutation, sector=plan['sectorId'],
                                      original=packet['original'], scope=packet['scope'], manifest=manifest,
                                      importer=packet['importer'], actions=1)
                    and response == dict(id=mutation, idempotencyKey=mutation, complete=True, payloadSha256=manifest,
                                         actions=[action], review=packet['review'], sectorId=plan['sectorId'])
                    and digest([state]) == request['after'] and state['record']['id'] == target
                    and state['record']['revision'] == revision
                    and prior['record']['id'] == target and prior['record']['revision'] == revision - 1
                    and matches_field(state, prior, field, packet, edit))
    except (AttributeError, KeyError, TypeError, ValueError):
        return False


def inspect(ref, query, guard):
    if (not isinstance(ref, dict) or set(ref) != {'id', 'revision', 'accessHistory', 'inspectionId'} or ref['accessHistory'] is not True
            or type(ref['revision']) is not int or ref['revision'] < 1
            or not all(canonical(ref[k]) for k in ('id', 'inspectionId'))):
        raise ValueError('Use one public access history target, current revision and fresh inspection UUID')
    target = ref['id']
    sql = SQL.replace('__GUARD__', guard.replace('$1', 'ARRAY[__ID__]')).replace('__ID__', "'"+target+"'")
    result = query("SELECT coalesce(json_agg(q.result),'[]') FROM ("+sql+") q(result)")
    if len(result) != 1 or result[0]['head'] != ref['revision']:
        raise ValueError('Missing, inactive or stale public access target. Refresh revision and inspectionId.')
    audit, = result
    if not audit['count']:
        chain = 'MISSING'
    elif not audit['headMatches']:
        chain = 'HEAD_MISMATCH'
    elif audit['count'] != audit['head'] - audit['first'] + 1:
        chain = 'DISCONTINUOUS'
    elif not audit['anchored']:
        chain = 'WINDOW_LIMIT' if audit['count'] == 512 else 'MISSING_ORIGIN'
    else:
        chain = 'CONTIGUOUS'
    audit['chain'] = chain
    events = audit.pop('events')
    audit['truncated'] = len(events) > 32
    for field in FIELDS:
        audit['fields'][field]['events'] = []
    for event in events[-32:]:
        field = event['field']
        proof = event.pop('proof')
        legacy = event.pop('legacy')
        actor = event['actorClass']
        if actor == 'GUIDE_ACCESS_NOTE':
            event['legacyReceipt'] = legacy_note(legacy, target, event['revision'])
        if not event['adjacent'] and not (audit['anchored'] and event['revision'] == audit['first']):
            origin = 'UNPROVEN'
        elif actor == 'RESIDENT' and event['adjacent'] and event['corrected'] and signed(
                proof, target, event['revision'], field):
            origin = 'SIGNED_PLACE_ACCESS'
            if field == 'information':
                navigation = proof[0]['p']['edits'][0]['value'].get('navigation')
                if navigation:
                    event['navigation'] = navigation['status'].upper()
        elif actor == 'HUMAN':
            origin = 'HUMAN'
        elif actor in ('GUIDE_ACCESS_NOTE', 'OTHER_SERVICE'):
            origin = 'OTHER_SERVICE'
        elif actor == 'MIGRATION' and audit['anchored'] and event['revision'] == audit['first']:
            origin = 'BACKFILL'
        else:
            origin = 'UNPROVEN'
        event['origin'] = origin
        audit['fields'][field]['events'].append(event)
    return audit
