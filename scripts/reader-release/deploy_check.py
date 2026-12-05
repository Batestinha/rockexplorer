"""Small offline checks for the reader deployment operator."""
from argparse import Namespace
import copy
import hashlib
import io
from pathlib import Path
import tempfile
import tarfile
import unittest
from unittest.mock import patch

import deploy


class DeploymentChecks(unittest.TestCase):
    def test_artifact_extraction_is_hash_bound_and_limited_to_regular_role_paths(self):
        for name, kind in (('dist/index.html', tarfile.REGTYPE), ('dist/../secret', tarfile.REGTYPE),
                           ('/dist/index.html', tarfile.REGTYPE), ('dist/shortcut', tarfile.SYMTYPE)):
            with self.subTest(name=name), tempfile.TemporaryDirectory() as temporary:
                folder = Path(temporary)
                source = folder / 'role.tar'
                with tarfile.open(source, 'w') as archive:
                    entry = tarfile.TarInfo(name)
                    entry.type = kind
                    if entry.isfile():
                        entry.size = 4
                        archive.addfile(entry, io.BytesIO(b'body'))
                    else:
                        entry.linkname = 'index.html'
                        archive.addfile(entry)
                identity = {'bytes': source.stat().st_size, 'sha256': hashlib.sha256(source.read_bytes()).hexdigest()}
                if name == 'dist/index.html':
                    deploy.unpack(source, folder / 'good', identity, {'dist'})
                    file = folder / 'good/dist/index.html'
                    self.assertEqual(file.read_bytes(), b'body')
                    self.assertEqual(file.stat().st_mode & 0o777, 0o644)
                    with self.assertRaisesRegex(ValueError, 'digest differs'):
                        deploy.unpack(source, folder / 'bad', {**identity, 'sha256': 'a' * 64}, {'dist'})
                else:
                    with self.assertRaisesRegex(ValueError, 'unsupported'):
                        deploy.unpack(source, folder / 'blocked', identity, {'dist'})

    def test_only_exact_environment_fields_can_change(self):
        previous = b'# retained\nPRESERVE=hidden\nIMAGE=old\r\n'
        self.assertEqual(deploy.replace_env(previous, {'IMAGE': 'new'}), b'# retained\nPRESERVE=hidden\nIMAGE=new\r\n')
        with self.assertRaisesRegex(ValueError, 'absent'):
            deploy.replace_env(previous, {'UNKNOWN': 'new'})
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            deploy.replace_env(previous + b'IMAGE=old\n', {'IMAGE': 'new'})

    def test_full_rendered_model_includes_dormant_drawpile_and_detects_outbox_drift(self):
        def model(digest):
            images = {role: digest for role in deploy.ROLES if role.startswith('rockdev-')}
            services = {'api': {'image': digest}, 'web': {'image': digest}, 'drawpile-outbox-worker': {'image': 'retained'}}
            for name, index in (('drawpile-export-worker', 0), ('drawing-revision-producer', 1)):
                services[name] = {'image': digest, 'environment': {fields[index]: digest for fields in deploy.NATIVE_ENV.values()}}
            services['drawpile-export-worker']['profiles'] = ['heavy']
            return {'services': services}, images

        before, old = model('a' * 64)
        after, new = model('b' * 64)
        expected = deploy.normalize(copy.deepcopy(before), 'rockdev', old)
        self.assertEqual(deploy.normalize(copy.deepcopy(after), 'rockdev', new), expected)
        after['services']['drawpile-outbox-worker']['image'] = 'changed'
        self.assertNotEqual(deploy.normalize(copy.deepcopy(after), 'rockdev', new), expected)
        after['services']['drawpile-export-worker']['profiles'] = []
        with self.assertRaisesRegex(ValueError, 'dormant'):
            deploy.normalize(after, 'rockdev', new)

    def test_invalid_activation_plan_never_calls_runtime(self):
        with tempfile.TemporaryDirectory() as temporary, patch.object(deploy, 'call') as command:
            folder = Path(temporary)
            (folder / 'activation').mkdir()
            (folder / 'activation/plan.json').write_text('{}')
            with self.assertRaisesRegex(ValueError, 'SHA-256 mismatch'):
                deploy.apply(Namespace(plan=temporary, approve='0' * 64, operation='activate'))
            command.assert_not_called()


if __name__ == '__main__':
    unittest.main()
