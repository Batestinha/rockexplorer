"""Run beside the staged authority with synthetic archive files only."""
from contextlib import chdir
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import sys
import tempfile
from unittest import TestCase

sys.path.insert(0, str(Path.cwd()))
from authorize import digest, grade_capture, preflight
from ops.area_passage import verify, witness


def check(root):
    test = TestCase()
    page = dict(url='https://www.example.org/page', prose=['Other', 'Earlier  words  here.'])
    file = root/'page-2.json'
    file.write_text(json.dumps(page))
    document = sha256(file.read_bytes()).hexdigest()
    index = root/'asset-index.json'
    index.write_text(json.dumps([dict(document=document, url=page['url'], index=2)]))
    (root/'gallery-index.sha256').write_text(sha256(index.read_bytes()).hexdigest())
    (root/'authorized').write_text(document+'\n')
    (root/'source-paths.json').write_text(json.dumps({document: str(file)}))
    policy = dict(held=[], documents=[], web={document: dict(url=page['url'], file=file.name)})
    (root/'library.json').write_text(json.dumps(policy))
    test.assertEqual(grade_capture(root, document), page['url'])
    test.assertEqual(grade_capture(root, document, passage=True), page)

    text = 'Separate\r\n\r\nAccess: Earlier words here.\n\nOther'
    sources = [dict(kind='web', url='https://example.org/', sourceId='s', subjectId=k) for k in ('a', 'b')]
    delivery = dict(source='s', revision=3, descriptionSha256=sha256(text.encode()).hexdigest(), subjects=sources)
    proof = dict(origin=delivery, prose=text)
    selection = dict(paragraph=1, prose=1)
    binding = witness(document, page, proof, selection)
    test.assertEqual(binding['archiveSha256'], sha256(page['prose'][1].encode()).hexdigest())
    test.assertEqual(binding['paragraphSha256'], sha256(b'Access: Earlier words here.').hexdigest())
    record = dict(kind='AREA', visibility='PUBLIC', id='target', revision=3, description=text, sources=sources)
    selector = dict(areaId='target', revision=3, descriptionSha256=delivery['descriptionSha256'], paragraphs=[1])
    value = dict(webPassage=binding, withholdPassages=selector, seal='x', sectorRevision=1)
    packet = dict(original=document, sourceId='s', guide=page['url'], operation='AMEND',
                  plan=dict(subject='placeAccess', sectorId='child', actions=[dict(recordId='target', revision=3, decision='correct')]),
                  edits=[dict(field='independentAccess', value=value)])
    verify(packet, page, dict(record=record))
    with chdir(root.parent):
        Path('assets.json').write_text('{}')
        Path('plans.json').write_text(json.dumps(dict(packets=[packet])))
        pin = root/'passage-source.json'
        pin.write_text(json.dumps(dict(decision=digest(packet))))
        chart = dict(target=dict(state=dict(record=record)))
        preflight(packet, chart)
        pin.write_text(json.dumps(dict(decision='0'*64)))
        test.assertRaises(ValueError, preflight, packet, chart)
    for changes in (dict(prose=0), dict(paragraph=0), dict(prose=-1), dict(paragraph=True), dict(prose=2)):
        test.assertRaises(ValueError, witness, document, page, proof, dict(selection, **changes))
    for changes in (dict(url='https://elsewhere.example/page'), dict(prose=['', 'Earlier words here']),
                    dict(prose=['', 'Earlier words\there.']), dict(prose=['', 'Earlier words here. Extra'])):
        test.assertRaises(ValueError, witness, document, dict(page, **changes), proof, selection)
    for field in ('paragraphSha256', 'archiveSha256', 'document', 'url'):
        altered = deepcopy(packet)
        altered['edits'][0]['value']['webPassage'][field] = 'x'
        test.assertRaises(ValueError, verify, altered, page, dict(record=record))
    for changes in (dict(revision=4), dict(description=text+'!'), dict(sources=sources[:1])):
        test.assertRaises(ValueError, verify, packet, page, dict(record=dict(record, **changes)))
    selector['paragraphs'] = [0, 1]
    test.assertRaises(ValueError, verify, packet, page, dict(record=record))
    denied = dict(policy, web={document: dict(policy['web'][document], authorized=False)})
    for changed in (dict(policy, held=[document]), dict(policy, web={}), denied):
        (root/'library.json').write_text(json.dumps(changed))
        test.assertRaises(ValueError, grade_capture, root, document, passage=True)
    (root/'library.json').write_text(json.dumps(policy))
    for path in (file, index):
        old = path.read_bytes()
        path.write_bytes(old+b' ')
        test.assertRaises(ValueError, grade_capture, root, document, passage=True)
        path.write_bytes(old)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as folder:
        proof = Path(folder).resolve()/'proof'
        proof.mkdir()
        check(proof)
    print('PASS indexed web passage, exact hashes, source, selector, holds and drift')
