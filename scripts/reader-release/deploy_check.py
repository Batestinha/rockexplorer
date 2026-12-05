"""Small offline checks for the reader deployment operator."""
import copy
import hashlib
import io
import sys
import subprocess
from pathlib import Path
import tempfile
import tarfile
import unittest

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

    def test_prepare_reads_the_accepted_archive_bytes_through_cli(self):
        def new_source(folder, files):
            folder.mkdir()
            for name in files:
                dest = folder / 'ops/images' / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(name)
            subprocess.run(['git', 'init', '-q', str(folder)], check=True)
            deploy.git(folder, 'add', '.')
            deploy.git(folder, '-c', 'user.name=Reader Fixture', '-c', 'user.email=fixture@example.org',
                       'commit', '-qm', 'Fixture source')
            return {key: deploy.git(folder, 'rev-parse', target).decode().strip()
                    for key, target in (('commit', 'HEAD'), ('tree', 'HEAD^{tree}'))}

        with tempfile.TemporaryDirectory() as temporary:
            work = Path(temporary).resolve()
            source = {
                'rockdb': new_source(work / 'rockdb', ['nginx.conf']),
                'rockdev': new_source(work / 'rockdev', ['nginx.conf', 'nginx-isolation-headers.inc', 'explorer-provider.nginx.conf']),
                'rockexplorer': {'commit': 'f' * 40, 'tree': 'e' * 40},
            }
            artifacts = work / 'artifacts'
            artifacts.mkdir()
            (artifacts / 'browser').mkdir()
            report = artifacts / 'browser/report.json'
            deploy.write_json(report, {'fixtureErrors': [], 'cases': [
                {'name': f'chromium-{app}-{view}', 'passed': True}
                for app in ('rockdb', 'rockdev') for view in ('desktop', 'mobile')
            ]})
            overlays = []
            for name, (app, _, _, roots) in deploy.ROLES.items():
                path = artifacts / (name + '.tar')
                with tarfile.open(path, 'w') as archive:
                    members = [part + '/entry' for part in sorted(roots)]
                    if name == 'rockdb-api':
                        members += ['services/api/guidebook-map/guidebook-map.html','services/api/dist/main.js']
                    for part in members:
                        member = tarfile.TarInfo(part)
                        member.size = 4
                        archive.addfile(member, io.BytesIO(b'body'))
                overlays.append({'app': app, 'role': name.removeprefix(app + '-'), 'filename': path.name,
                                 'bytes': path.stat().st_size, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()})
            run = {'id': '123', 'attempt': '1', 'workflowCommit': '0' * 40}
            package_sha = '1' * 64
            receipt = artifacts / 'receipt.json'
            deploy.write_json(receipt, {'format': 'rocksuite.reader-release.v1', 'sources': source, 'run': run,
                'browser': {'sha256': hashlib.sha256(report.read_bytes()).hexdigest()},
                'pins': {app: {'sha256': package_sha} for app in ('rockdb', 'rockdev')},
                'publicBuildInputs': {'VITE_ROCKDEV_MERGIN_URL': 'https://rockdevmap.topomare.de/projects/topomare/rockdev'},
                'overlays': overlays})
            output_repos = {name: '169.254.74.1:5055/topomare/reader-fixture-' + name for name in deploy.ROLES}
            inventory = work / 'api-inventory.json'
            deploy.write_json(inventory, {path: [['services/api/dist/main.js','file']] if path == 'services/api/dist' else []
                for path in ('packages/contracts','services/api/dist','services/api/assets','services/api/guidebook-map',
                    'node_modules/@topomare/rockexplorer','node_modules/@topomare/geography-client','node_modules/pmtiles','node_modules/fflate')})
            inputs = work / 'inputs.json'
            deploy.write_json(inputs, {'artifacts': str(artifacts), 'runId': run['id'], 'attempt': run['attempt'],
                'workflowCommit': run['workflowCommit'], 'packageSha256': package_sha,
                'commits': {name: value['commit'] for name, value in source.items()},
                'repos': {name: str(work / name) for name in ('rockdb', 'rockdev')},
                'receiptSha256': hashlib.sha256(receipt.read_bytes()).hexdigest(), 'outputRepositories': output_repos,
                'rockdbApiInventory': {'baseImage':output_repos['rockdb-api']+'@sha256:'+'b'*64,'path':str(inventory),
                                      'sha256':hashlib.sha256(inventory.read_bytes()).hexdigest()},
                'bases': {name: repo + '@sha256:' + 'b' * 64 for name, repo in output_repos.items()}})
            stage = work / 'stage'
            subprocess.run([sys.executable, str(deploy.HERE / 'deploy.py'), 'prepare', '--offline',
                            '--inputs', str(inputs), '--output', str(stage)], check=True)
            result = deploy.json_file(stage / 'build-plan.json')
            self.assertEqual(set(result['commands']), set(deploy.ROLES))
            self.assertEqual(result['commands']['rockdb-api'][:2], [deploy.GUARD, 'run'])
            self.assertIn('topomare-guarded', result['commands']['rockdb-api'])
            self.assertEqual(len(result['overlays']), 6)
            context = stage / 'context'
            self.assertTrue((context / 'rockdb-api/services/api/qualified-guidebook-map/guidebook-map.html').is_file())
            self.assertFalse((context / 'rockdb-api/services/api/guidebook-map').exists())
            inventory_observation = deploy.json_file(inventory)
            inventory_observation['services/api/dist'].append(['services/api/dist/stale.js','file'])
            with self.assertRaisesRegex(ValueError, 'unexpected retained runtime file'):
                deploy.check_catalog_api_inventory(context / 'rockdb-api', inventory_observation)
            deploy.verify_context(context, result['contextFiles'])
            (context / 'rockdb-api/services/entry').write_text('drift')
            with self.assertRaisesRegex(ValueError, 'context changed'):
                deploy.verify_context(context, result['contextFiles'])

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
            for name in ('drawpile-export-worker', 'drawing-revision-producer'):
                services[name] = {'image': digest, 'environment': {'DRAWPILE_NATIVE': 'retained', 'DRAWPILE_PROTOCOL': 'retained'}}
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

    def test_live_drawpile_hashes_must_match_without_rewriting_runtime_environment(self):
        manifest, protocol = 'a' * 64, 'b' * 64
        raw = (f"ROCKDEV_DRAWPILE_EXPORT_NATIVE_SHA256={manifest}\n"
               f"ROCKDEV_DRAWPILE_EXPORT_PROTOCOL_SHA256={protocol}\n").encode()
        deploy.require_native_runtime(raw, {'manifest': manifest, 'protocol': protocol})
        with self.assertRaisesRegex(ValueError, 'signed runtime override is required'):
            deploy.require_native_runtime(raw, {'manifest': 'c' * 64, 'protocol': protocol})
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            deploy.require_native_runtime(raw * 2, {'manifest': manifest, 'protocol': protocol})
        project = {'name': 'rockdev', 'directory': '/opt/rockdev', 'files': ['/opt/rockdev/compose.yaml']}
        command = deploy.compose(project, '/etc/rockdev/runtime.env', '/etc/rockdev/release.env')
        self.assertEqual(command[6:10], ['--env-file','/etc/rockdev/runtime.env','--env-file','/etc/rockdev/release.env'])


if __name__ == '__main__':
    unittest.main()
