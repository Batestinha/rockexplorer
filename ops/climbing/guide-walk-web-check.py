"""Networkless site QA beside the staged authorize.py. Synthetic data only."""
import os
import sys
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from uuid import uuid4


def verify(auth):
    test = TestCase()
    source, subject, sector, area, line = (str(uuid4()) for _ in range(5))
    page = dict(url='https://www.example.org/page', prose=['Évidence'])
    original = auth.digest(page)
    path = Path.cwd()/'page-7.json'
    path.write_bytes(auth.encode(page))
    index = [dict(index=7, document=original, url=page['url'])]
    (path.parent/'asset-index.json').write_bytes(auth.encode(index))
    root = Path('proof')
    root.mkdir()
    (root/'authorized').write_text(original+'\n')
    (root/'source-paths.json').write_bytes(auth.encode({original: str(path)}))
    (root/'gallery-index.sha256').write_text(auth.digest(index))
    entry = dict(file=path.name, url=page['url'])
    policy = dict(web={original:entry}, held=[], documents=[])
    ref = dict(sourceId=source, subjectId=subject, url='https://example.org/', kind='web', guide=None, title='Fixture')
    refs = [dict(ref, subjectId=str(uuid4())), ref]
    claim = dict(withdrawn=False, fields=dict(sources=deepcopy(refs)), claimIds=[str(uuid4())])
    state = dict(record=dict(id=sector, revision=3, sources=refs), contributions=[claim])
    excerpt = dict(path=['prose', 0], sha256=sha256(page['prose'][0].encode()).hexdigest())
    capture = dict(document=original, url=page['url'], subjectId=subject, citationUrl=ref['url'],
                   binding='REVIEWED_ROOT', excerpts=[excerpt])
    witness = dict(id=sector, revision=3, webCapture=capture)
    value = dict(witness=witness, kind='PATH_SEGMENT', anchor='AREA', association='UNLINKED')
    action = dict(recordId=line, revision=0, decision='enrich')
    plan = dict(subject='walkingNetwork', actions=[action], sectorId=area)
    packet = dict(original=original, guide='Fixture', sourceId=source, plan=plan, operation='AMEND',
                  edits=[dict(field='walkingNetwork', value=value)])

    def run(p=packet, owner=state, library=policy, assets=None):
        (root/'library.json').write_bytes(auth.encode(library))
        Path('assets.json').write_bytes(auth.encode(assets or {}))
        Path('plans.json').write_bytes(auth.encode(dict(packets=[p])))
        auth.preflight(p, {sector:dict(state=owner)})

    def rejected(**kw):
        test.assertRaises(ValueError, run, **kw)

    run()
    rejected(assets={'unrelated': True})
    rejected(library=dict(policy, held=[original]))
    rejected(library=dict(policy, web={}))
    rejected(library=dict(policy, web={original:entry, '1'*64:entry}))
    rejected(library=dict(policy, web={original:dict(entry, file='page-8.json')}))
    rejected(p=dict(packet, sourceId=str(uuid4())))
    rejected(p=dict(packet, guide='Another title'))
    rejected(p=dict(packet, edits=[dict(field='walkingNetwork', value=dict(value,witness=dict(witness,chapter={})))]))
    rejected(p=dict(packet, edits=[dict(field='walkingNetwork', value=dict(value,witness=dict(webCapture=capture)))]))
    rejected(owner=dict(state, record=dict(state['record'], revision=4)))
    rejected(owner=dict(state, contributions=[claim, claim]))
    for flag in ('withdrawn', 'markedReview', 'unverified'):
        rejected(owner=dict(state, contributions=[dict(claim, **{flag:True})]))
    rejected(owner=dict(state, contributions=[dict(claim, fields=dict(sources=[dict(ref, url=page['url'])]))]))
    for patch in [dict(kind='PARKING'),dict(witness=dict(id=sector,revision=3)),dict(association='LINK')]:
        rejected(p=dict(packet, edits=[dict(field='walkingNetwork', value=dict(value, **patch))]))
    for patch in [dict(document='0'*64),dict(url=page['url']+'-sibling'),dict(subjectId=str(uuid4())),
                  dict(excerpts=[]),dict(excerpts=[dict(excerpt, path=['prose',1])]),
                  dict(excerpts=[dict(excerpt, sha256='0'*64)])]:
        changed = dict(value,witness=dict(witness,webCapture=dict(capture,**patch)))
        rejected(p=dict(packet, edits=[dict(field='walkingNetwork', value=changed)]))
    path.write_bytes(auth.encode(dict(page, prose=['Changed'])))
    rejected()
    path.write_bytes(auth.encode(page))
    (path.parent/'asset-index.json').write_bytes(auth.encode(index*2))
    rejected()
    (root/'gallery-index.sha256').write_text(auth.digest(index*2))
    rejected()
    pdf = '2'*64
    (root/'authorized').write_text(pdf+'\n')
    book = dict(policy, documents=[dict(id=pdf, edition=dict(title='Fixture'))])
    run(p=dict(packet,original=pdf,edits=[dict(field='walkingNetwork',
        value=dict(value,witness=dict(id=sector,revision=3)))]),library=book)
    rejected(p=dict(packet,original=pdf),library=book)
    print('PASS web walking preflight, archive drift, ambiguous and missing claims, independent PDF guard')


if __name__ == '__main__':
    sys.path.insert(0, str(Path.cwd()))
    import authorize
    with TemporaryDirectory() as work:
        previous = Path.cwd()
        try:
            os.chdir(work)
            verify(authorize)
        finally:
            os.chdir(previous)
