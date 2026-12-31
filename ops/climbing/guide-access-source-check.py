"""Operator QA for the pinned authority's physical placeAccess preflight.

Run in isolated release QA beside the verified authorize.py and its reader
module. All inputs are synthetic. No signing material or database is needed.
"""
import sys
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
from unittest import TestCase
from uuid import uuid4


def verify(resolve):
    test = TestCase()
    original = sha256(b'volume').hexdigest()
    chapter = sha256(b'chapter').hexdigest()
    guide = 'Fixture'
    source = str(uuid4())
    doc = dict(id=original, edition=dict(title=guide, file='volume.pdf'))
    policy = dict(documents=[doc], web={}, held=[])
    packet = dict(operation='AMEND', original=original, guide=guide, sourceId=source,
                  plan=dict(subject='placeAccess', actions=[]), edits=[])
    chart = {}
    for kind in ('BOULDER', 'CLIFF'):
        rid, subject = str(uuid4()), str(uuid4())
        witness = dict(kind='file', sourceId=source, guide=guide, subjectId=subject)
        claim = dict(withdrawn=False, fields=dict(sources=[witness]))
        record = dict(id=rid, kind=kind, sources=[witness.copy()])
        chart[rid] = dict(state=dict(record=record, contributions=[claim]))
        packet['plan']['actions'].append(dict(recordId=rid))
        packet['edits'].append(dict(field='placeAccess', value=dict(subjectId=subject)))

    def run(request=packet, catalogue=policy, sealed=(original,), graph=chart):
        resolve(request, catalogue, list(sealed), True, graph)

    run()
    run(catalogue=dict(policy, documents=[dict(doc, authorized=True)]))
    for sealed in ([], [chapter], [original, chapter]):
        test.assertRaises(ValueError, run, sealed=sealed)
    test.assertRaises(ValueError, run, catalogue=dict(policy, held=[original]))
    test.assertRaises(ValueError, run, catalogue=dict(policy, web={original: {}}))
    for documents in ([dict(doc, authorized=False)], [doc, doc],
                      [doc, dict(doc, id=chapter)], [dict(doc, id=chapter)]):
        test.assertRaises(ValueError, run, catalogue=dict(policy, documents=documents))
    test.assertRaises(ValueError, run, request=dict(packet, sourceId=str(uuid4())))
    test.assertRaises(ValueError, run, request=dict(packet, edits=packet['edits'][::-1]))
    for flag in ('withdrawn', 'markedReview', 'unverified'):
        graph = deepcopy(chart)
        graph[rid]['state']['contributions'][0][flag] = True
        test.assertRaises(ValueError, run, graph=graph)
    for field in ('sources', 'contributions'):
        graph = deepcopy(chart)
        state = graph[rid]['state']
        entries = (state['record'] if field == 'sources' else state)[field]
        entries.append(deepcopy(entries[0]))
        test.assertRaises(ValueError, run, graph=graph)
    print('PASS exact physical file and independent subjects, denied, ambiguous and withdrawn witnesses')


if __name__ == '__main__':
    sys.path.insert(0, str(Path.cwd()))
    from authorize import exact_access_document
    verify(exact_access_document)
