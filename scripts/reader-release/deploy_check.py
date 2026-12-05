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
                {'name': f'chromium-{app}-{view}', 'passed': True,'markedRecord':{
                    'cliffPin':True,'routePin':False,'markedPlacement':True,'hiddenLegacy':True,'verifiedPhoto':True}}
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
                'browser': {'sha256': hashlib.sha256(report.read_bytes()).hexdigest(),'bytes':report.stat().st_size},
                'pins': {app: {'sha256': package_sha,'version':'2.14.0'} for app in ('rockdb', 'rockdev')},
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

    def test_linked_web_isolates_the_application_and_preserves_known_map_routes(self):
        old = b"  root /usr/share/nginx/html;\n"
        catalog = deploy.linked_nginx("rockdb", b"server {\n" + old + b"  location = /health/live {}\n}\n")
        self.assertIn(b"root /usr/share/nginx/qualified-reader;", catalog)
        self.assertIn(b"location = /health/live {}", catalog)
        self.assertNotIn(old, catalog)
        maps = b"".join(
            b"  location ~ ^/maps/" + suffix + b" {\n    try_files $uri =404;\n  }\n"
            for suffix in (b"example.pmtiles", b"example.zip", b"example.pbf", b"example.nav", b"catalog.json")
        )
        spa = b"  location / {\n    try_files $uri $uri/ /index.html;\n  }\n"
        rockdev = deploy.linked_nginx("rockdev", old + maps + spa)
        self.assertEqual(rockdev.count(b"root /usr/share/nginx/html;"), 7)
        self.assertEqual(rockdev.count(b"root /usr/share/nginx/qualified-reader;"), 1)
        self.assertIn(b"location ^~ /assets/ {\n    try_files $uri =404;", rockdev)
        with self.assertRaisesRegex(ValueError, "map routes differ"):
            deploy.linked_nginx("rockdev", old + spa)

    def test_repeated_web_overlay_isolates_old_assets(self):
        import rebase_readers as rebase
        root="/usr/share/nginx/qualified-reader-"
        prior={"browserQualification":{"packageVersion":"2.15.2"},"overlays":{"rockdb-web":{"sha256":"a"*64}}}
        new={"browserQualification":{"packageVersion":"2.15.2"},"overlays":{"rockdb-web":{"sha256":"b"*64}}}
        self.assertEqual(deploy.isolated_web_root(prior,"rockdb-web"),root+"a"*64)
        wanted=deploy.isolated_web_root(new,"rockdb-web")
        self.assertEqual(wanted,root+"b"*64)
        body=deploy.linked_nginx("rockdb",b"  root /usr/share/nginx/html;\n",wanted)
        self.assertEqual(body,b"  root "+wanted.encode()+b";\n")
        with tempfile.TemporaryDirectory() as temporary:
            p=Path(temporary)
            paths={"rockdb-web/dist/index.html":"1"*64,"rockdb-web-config/nginx.conf":"2"*64}
            for name in paths:
                q=p/name;q.parent.mkdir(parents=True,exist_ok=True);q.write_bytes(b"data")
            roster=rebase.source_paths("rockdb-web",p,paths,wanted)
            self.assertEqual(set(roster),{wanted.lstrip("/")+"/index.html","etc/nginx/conf.d/default.conf"})
            self.assertNotIn(root.lstrip("/")+"a"*64+"/index.html",roster)

    def test_linked_runtime_accepts_only_reviewed_inert_and_covered_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary)
            (source / "services/api/dist").mkdir(parents=True)
            (source / "services/api/dist/current.js").touch()
            roots = {"packages/contracts", "services/api/dist", "packages/map-delivery"}
            inventory = {
                "packages/contracts": [["packages/contracts/dist/read.d.ts", "file"]],
                "services/api/dist": [["services/api/dist/current.js", "file"]],
                "packages/map-delivery": [["packages/map-delivery/node_modules/.bin/pbf", "symlink"],
                                          ["packages/map-delivery/node_modules/pbf/index.js", "file"]],
            }
            deploy.check_rockdev_runtime_inventory(source, roots, inventory)
            inventory["services/api/dist"].append(["services/api/dist/obsolete.js", "file"])
            with self.assertRaisesRegex(ValueError, "would retain an old runtime file"):
                deploy.check_rockdev_runtime_inventory(source, roots, inventory)

    def test_interrupted_role_retains_launch_but_completed_role_refuses_amendment(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            role, tag = "rockdev-drawpile-revision", "test-candidate"
            old = {"tags": {role: tag}}
            launch = root / (role + ".build-launch.json")
            deploy.write_json(launch, {"role": role, "tag": tag, "processId": 2**31 - 1})
            pin = hashlib.sha256(launch.read_bytes()).hexdigest()
            with self.assertRaisesRegex(ValueError, "unreviewed build attempt"):
                deploy.prior_build_attempt(root, old, role, None)
            self.assertEqual(deploy.prior_build_attempt(root, old, role, pin)["launchSha256"], pin)
            (root / (role + ".metadata.json")).touch()
            with self.assertRaisesRegex(ValueError, "already completed"):
                deploy.prior_build_attempt(root, old, role, pin)

class DocumentaryBrowserChecks(unittest.TestCase):
    def test_documentary_fourth_report_is_required_only_on_new_releases(self):
        spec={'sha256':'a'*64,'bytes':123}
        seed={'pins':{app:{'version':'2.15.3','sha256':'a'*64} for app in ('rockdb','rockdev')},
              'browser':spec,'pendingSourceAssessmentBrowser':{**spec,'sha256':'b'*64},'markedGradeBrowser':{**spec,'sha256':'c'*64}}
        with self.assertRaisesRegex(ValueError,'missing independent documentary'):
            deploy.browser_specs(seed)
        seed['documentaryPhotoBrowser']={**spec,'sha256':'d'*64}
        self.assertEqual(len(deploy.browser_specs(seed)[2]),4)
        for app in seed['pins']:seed['pins'][app]['version']='2.15.2'
        with self.assertRaisesRegex(ValueError,'unexpected documentary'):
            deploy.browser_specs(seed)


if __name__ == '__main__':
    unittest.main()
