"""Offline negative checks for artifact intake."""
from argparse import Namespace
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import ingress


class IngressChecks(unittest.TestCase):
    def test_receipt_identity_and_wall_size(self):
        manifest = b'{"format":"rocksuite.reader-release.v1","run":{"id":"123","attempt":"1"}}'
        digest = hashlib.sha256(manifest).hexdigest()
        self.assertEqual(ingress.accepted_receipt(manifest, digest, '123', '1')['run']['id'], '123')
        with self.assertRaisesRegex(ValueError, 'attempt differs'):
            ingress.accepted_receipt(manifest, digest, '123', '2')

    def test_stream_refuses_excess_truncated_and_different_bytes(self):
        with tempfile.TemporaryFile() as output:
            good = hashlib.sha256(b'bytes').hexdigest()
            self.assertEqual(ingress.stream(io.BytesIO(b'bytes'), output, 5, good, check_guard=False), good)
            for raw, size, error in ((b'bytesmore', 5, 'exceeds'), (b'b', 5, 'before'), (b'Bytes', 5, 'SHA-256')):
                with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, error):
                    ingress.stream(io.BytesIO(raw), output, size, good, check_guard=False)

    def test_extra_archive_paths_and_member_drift_refuse_before_publish(self):
        with tempfile.TemporaryDirectory() as temporary, patch.object(ingress, 'guard'):
            folder = Path(temporary).resolve()
            self.assertEqual(folder.stat().st_mode & 0o777, 0o700)
            digest = lambda raw: hashlib.sha256(raw).hexdigest()
            roles = {role + '.tar': role.encode() for role in ingress.ROLES}
            browser = b'{}'
            raw = json.dumps({'format':'rocksuite.reader-release.v1','run':{'id':'123','attempt':'1'},
                'browser':{'sha256':digest(browser)},
                'overlays':[{'filename':name,'sha256':digest(data),'bytes':len(data)} for name,data in roles.items()]}).encode()
            for extra, modified in ((None,None), ('../unsafe',None), (None,'rockdb-api.tar')):
                archive = folder / 'artifact.zip'
                output = folder / 'unpacked'
                with zipfile.ZipFile(archive,'w') as bundle:
                    bundle.writestr('receipt.json',raw)
                    bundle.writestr('browser/report.json',browser)
                    for name,data in roles.items():
                        bundle.writestr(name,data.upper() if name == modified else data)
                    if extra:
                        bundle.writestr(extra,b'untrusted')
                options = Namespace(archive=str(archive),output=str(output),receipt_sha256=digest(raw),run='123',attempt='1')
                if extra or modified:
                    with self.assertRaises(ValueError):
                        ingress.unpack(options)
                    self.assertFalse(output.exists())
                    self.assertFalse((folder/'unpacked.incoming').exists())
                else:
                    ingress.unpack(options)
                    self.assertEqual((output/'rockdb-api.tar').read_bytes(), roles['rockdb-api.tar'])
                    for path in (output/'browser/report.json', *(output/name for name in roles), output/'receipt.json'):
                        path.unlink()
                    (output/'browser').rmdir()
                    output.rmdir()


if __name__ == '__main__':
    unittest.main()
