"""Private operator fixture, with a temporary receipt archive and no service key."""
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest
from uuid import uuid4

import map_chapter as chapter


class ChapterTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        self.root = Path(tmp.name)
        os.chdir(self.root)
        Path('operation').write_text('preview')
        self.original = 'b' * 64
        self.source, self.target = str(uuid4()), str(uuid4())
        self.guide = 'Synthetic Édition'
        self.selection = dict(file='Part 4', witnessId=str(uuid4()))
        edition = dict(title=self.guide, total=6, number=4, file='Part 4', id='c' * 64)
        self.policy = dict(web={}, held=[], documents=[
            dict(id=self.original, authorized=True, edition=edition),
            dict(id='d' * 64, authorized=True, edition=dict(edition, number=5, file='Part 5'))])

    def registration(self):
        return chapter.registration(self.policy, [self.original], self.original, self.guide, self.selection)

    def issue(self):
        registration = self.registration()
        ref = dict(id=self.target, revision=2, guide=self.guide, mapSourceId=self.source,
                   inspectionId=str(uuid4()), chapter=self.selection)
        binding = dict(registration, id=self.target, revision=2, guide=self.guide, sourceId=self.source,
                       original=self.original, sourceDocumentId=str(uuid4()), pages=[], addCitation=True)
        result = dict(readOnly=True, targets=[dict(binding=binding)])
        packet = dict(original=self.original, inspect=[ref])
        raw = json.dumps(dict(packets=[packet]), sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()
        self.delivery = hashlib.sha256(b'preview' + raw).hexdigest()
        folder = self.root / self.delivery
        folder.mkdir()
        (folder / 'operation').write_bytes((self.root / 'operation').read_bytes())
        (folder / 'input.json').write_bytes(raw)
        os.chdir(folder)
        chapter.attest(result, packet, registration)
        return result

    def test_registration(self):
        self.assertEqual(self.registration()['number'], 4)
        self.selection['file'] = 'Part 5'
        with self.assertRaisesRegex(ValueError, 'exact chapter'):
            self.registration()
        self.selection['file'] = 'Part 4'
        self.policy['held'].append(self.original)
        with self.assertRaisesRegex(ValueError, 'unheld'):
            self.registration()
        self.policy['held'].clear()
        self.policy['documents'].append(self.policy['documents'][0])
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            self.registration()

    def test_receipt(self):
        def verify(receipt, revision=2):
            chapter.verify(receipt, self.policy, [self.original], self.original, self.guide,
                           self.source, self.target, revision)
        result = self.issue()
        proof = result['targets'][0]['chapter']
        with self.assertRaisesRegex(ValueError, 'Missing private'):
            verify(proof)
        archive = Path.cwd()
        (archive / 'preview.json').write_text(json.dumps(dict(delivery=self.delivery, projection=result)))
        publish = self.root / ('c' * 64)
        publish.mkdir()
        os.chdir(publish)
        verify(proof)
        (archive / 'hold').touch()
        with self.assertRaisesRegex(ValueError, 'is held'):
            verify(proof)
        (archive / 'hold').unlink()
        raw = (archive / 'input.json').read_bytes()
        (archive / 'input.json').write_bytes(raw + b' ')
        with self.assertRaisesRegex(ValueError, 'request changed'):
            verify(proof)
        (archive / 'input.json').write_bytes(raw)
        with self.assertRaisesRegex(ValueError, 'Changed target'):
            verify(proof, 3)
        # Another perfectly valid single-use signature cannot replace the pinned key.
        os.chdir(archive)
        other = dict(readOnly=True, targets=[dict(binding=proof['binding'])])
        chapter.attest(other, json.loads(raw)['packets'][0], self.registration())
        os.chdir(publish)
        with self.assertRaisesRegex(ValueError, 'private inspection'):
            verify(other['targets'][0]['chapter'])
        with self.assertRaisesRegex(ValueError, 'private inspection'):
            verify(dict(proof, binding=dict(proof['binding'], sourceDocumentId=str(uuid4()))))
        self.policy['documents'][0]['edition']['id'] = 'a' * 64
        with self.assertRaisesRegex(ValueError, 'registration'):
            verify(proof)

    def test_no_write_or_general_signature(self):
        Path('operation').write_text('publish')
        with self.assertRaisesRegex(ValueError, 'inspection only'):
            self.issue()


if __name__ == '__main__':
    unittest.main()
