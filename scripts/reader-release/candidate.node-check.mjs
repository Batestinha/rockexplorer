import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {productionInputs, publicInputsFromEnvironment, requiresPendingAssessments, requiresMarkedGrades, requiresDocumentaryPhotos, validateBrowserReport} from './candidate.mjs';

const script = fileURLToPath(new URL('./candidate.mjs', import.meta.url));
const publicInputs = {
  VITE_DRAWPILE_EXTAUTH_GROUP: 'reviewers',
  VITE_ROCKDEV_MERGIN_URL: 'https://mergin.example.org/project',
  VITE_ROCKDEV_DRAWPILE_CLIENT_URL: 'https://drawpile.example.org/',
  VITE_ROCKDEV_CATALOG_REVIEW_URL_TEMPLATE: 'https://catalog.example.org/proposals/{proposalId}',
  VITE_ROCKDEV_MAP_TILE_URL_TEMPLATE: 'https://tiles.example.org/{z}/{x}/{y}',
  VITE_ROCKDEV_MAP_TILE_ATTRIBUTION: "Publisher's \$(false)",
  VITE_ROCKDEV_MAP_PMTILES_URL: 'https://tiles.example.org/map.pmtiles',
  VITE_ROCKDEV_MAP_SOURCE_VERSION: 'fixture-2026',
};
const base = {
  rockdev: ['apps/rockdev-web', 'packages/contracts', 'services/api', 'services/drawpile-export-worker'],
  rockdb: ['apps/catalog-web', 'packages/contracts', 'services/api'],
};
const hex = (bytes, algorithm = 'sha256', encoding = 'hex') => createHash(algorithm).update(bytes).digest(encoding);
const commit = (root, ...args) => {
  const result = spawnSync('git', ['-C', root, ...args], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};
async function put(path, value) {
  await mkdir(dirname(path), {recursive: true});
  await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value));
}
function register(root) {
  commit(root, 'init', '--quiet');
  commit(root, 'add', '.');
  commit(root, '-c', 'user.name=Reader fixture', '-c', 'user.email=fixture@example.org', 'commit', '-qm', 'Fixture source');
  return {commit: commit(root, 'rev-parse', 'HEAD'), tree: commit(root, 'rev-parse', 'HEAD^{tree}')};
}

test('reads only exact reviewed public configuration and preserves production flags', () => {
  assert.equal(productionInputs(JSON.stringify(publicInputs)).VITE_ROCKDEV_OFFLINE_FIELD_ENABLED, 'true');
  const publicEnvironment = Object.entries(publicInputs).map(([key,value])=>key+'='+value).join('\n');
  assert.deepEqual(publicInputsFromEnvironment('PRODUCTION_PASSWORD=do-not-export\n'+publicEnvironment), publicInputs);
  assert.throws(()=>publicInputsFromEnvironment(publicEnvironment+'\nVITE_DRAWPILE_EXTAUTH_GROUP=duplicate'));
  for (const patch of [
    {NODE_OPTIONS: 'unsafe'}, {VITE_DRAWPILE_EXTAUTH_GROUP: 'reviewers\nextra'},
    {VITE_ROCKDEV_MERGIN_URL: 'https://user:password@mergin.example.org/'},
    {VITE_ROCKDEV_MERGIN_URL: 'https://mergin.example.org/?token=private'},
  ]) assert.throws(() => productionInputs(JSON.stringify({...publicInputs, ...patch})));
});

test('qualifies matching package pins, captures tested bytes and detects changes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-workflow-test-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const output = join(root, 'results'), env = {...process.env, ROCKDEV_PUBLIC_BUILD_INPUTS: JSON.stringify(publicInputs)};
  await put(join(root, 'rockexplorer/package.json'), {version: '2.14.0'});
  const owner = register(join(root, 'rockexplorer'));
  env.ROCKEXPLORER_COMMIT = owner.commit;
  const bytes = 'synthetic artifact bytes for the integrity test', version = '2.14.0';
  const name = '@topomare/rockexplorer', artifact = 'rockexplorer-2.14.0-fixture.tgz', vendor = 'vendor/rockexplorer/' + artifact;
  const sha256 = hex(bytes), integrity = 'sha512-' + hex(bytes, 'sha512', 'base64');
  env.ROCKEXPLORER_PACKAGE_SHA256 = sha256;
  for (const [app, workspaces] of Object.entries(base)) {
    const directory = join(root, app);
    await put(join(directory, vendor), bytes);
    await put(join(directory, 'vendor/rockexplorer/release.json'), {...owner, version, artifact, sha256, integrity});
    const packages = {['node_modules/' + name]: {version, resolved: 'file:' + vendor, integrity}};
    for (const workspace of workspaces) {
      const pin = 'file:' + relative(join(directory, workspace), join(directory, vendor));
      packages[workspace] = {dependencies: {[name]: pin}};
      await put(join(directory, workspace, 'package.json'), packages[workspace]);
    }
    await put(join(directory, 'package-lock.json'), {packages});
    env[app.toUpperCase() + '_COMMIT'] = register(directory).commit;
    await put(join(directory, workspaces[0], 'dist/index.html'), app);
    await put(join(directory, workspaces[0], 'dist/empty.txt'), '');
  }
  const run = (operation, customEnv = env) => spawnSync(process.execPath, [script, operation, root, output], {encoding: 'utf8', env: customEnv});
  assert.notEqual(run('prepare', {...env, ROCKEXPLORER_PACKAGE_SHA256: 'a'.repeat(64)}).status, 0);
  assert.equal(run('prepare').status, 0);
  const vars = spawnSync('bash', ['-c', 'source "$1"; printf "%s" "$VITE_ROCKDEV_MAP_TILE_ATTRIBUTION"', 'fixture', join(output, 'rockdev-public.env')], {encoding: 'utf8'});
  assert.equal(vars.status, 0);
  assert.equal(vars.stdout, publicInputs.VITE_ROCKDEV_MAP_TILE_ATTRIBUTION);
  const snapshot = run('snapshotWeb');
  assert.equal(snapshot.status, 0, snapshot.stderr);
  const index = join(root, 'rockdev/apps/rockdev-web/dist/index.html');
  await put(index, 'changed candidate');
  assert.match(run('seal').stderr, /Compiled web files changed/u);
  await put(index, 'rockdev');
  const cases = ['rockdev', 'rockdb'].flatMap(app => ['desktop', 'mobile'].map(view => ({
    name: `chromium-${app}-${view}`, passed: true,
    markedRecord: {cliffPin: true, markedPlacement: true, hiddenLegacy: true, verifiedPhoto: true, routePin: false},
  })));
  await put(join(output, 'browser/report.json'), {fixtureErrors: [], cases: cases.slice(1)});
  assert.notEqual(run('seal').status, 0);
  await put(join(output, 'browser/report.json'), {fixtureErrors: [], cases});
  for (const file of [
    'packages/contracts/dist/index.js', 'node_modules/@topomare/rockexplorer/package.json',
    'node_modules/@topomare/geography-client/package.json', 'node_modules/pmtiles/package.json', 'node_modules/fflate/package.json',
    'services/api/dist/main.js', 'services/api/assets/source.png', 'services/api/guidebook-map/guidebook-map.html',
    'operator-dist/migrate.js', 'db/migrations/001_fixture.sql', 'ops/operator/package.json', 'ops/images/migrate-and-verify.mjs',
  ]) await put(join(root, 'rockdb', file), 'synthetic file');
  for (const file of [
    'packages/contracts/dist/index.js', 'packages/map-delivery/package.json', 'packages/map-delivery/dist/index.js',
    'packages/pixel-decoder/package.json', 'packages/pixel-decoder/dist/index.js', 'services/api/dist/catalog-supervisor.js',
    'ops/production/pending-heavy-work.mjs', 'scripts/verify-api-release.mjs',
    'node_modules/@topomare/rockexplorer/package.json', 'node_modules/@mapbox/fixture/package.json',
    'node_modules/pbf/package.json', 'node_modules/@topomare/geography-contracts/package.json',
    'node_modules/@topomare/geography-client/package.json', 'scripts/create-drawpile-runtime-integrity.mjs',
    'services/drawpile-export-worker/export-protocol-v1.json', 'services/drawpile-export-worker/dist/revision-main.js',
  ]) await put(join(root, 'rockdev', file), 'synthetic file');
  const result = run('seal');
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(await readFile(join(output, 'receipt.json'), 'utf8'));
  assert.equal(receipt.pins.rockdev.sha256, sha256);
  assert.equal(receipt.overlays.length, 6);
  assert.ok(receipt.overlays.some(item => item.filename === 'rockdb-operator.tar'));
  assert.equal(receipt.webTrees.rockdev.files, 2);
  for (const entry of receipt.overlays) assert.equal(hex(await readFile(join(output, entry.filename))), entry.sha256);
});


test('Rules 9 requires separate full desktop/mobile pending-source browser evidence',()=>{
  assert.equal(requiresPendingAssessments('2.14.0'),false);
  assert.equal(requiresPendingAssessments('2.15.0'),true);
  const names=['rockdev','rockdb'].flatMap(app=>['desktop','mobile'].map(view=>`chromium-${app}-${view}`));
  const pendingAssessments={verifiedPhoto:true,guideMapsPending:true,independentGuideMaps:true,parking:true,
    cliffPin:false,routePin:false,adjacentLocationPending:false,
    mapControl:{initialPointInViewport:false,initialProjected:{x:748,y:213},centeredToIndependentPoint:true,
      finalPointInViewport:true,exactKnownPoint:true,viewport:{width:390,height:844},observations:2}};
  const cases=names.map(name=>({name,passed:true,pendingAssessments}));
  const report={fixtureErrors:[],cases};
  assert.doesNotThrow(()=>validateBrowserReport(report,'pending'));
  assert.throws(()=>validateBrowserReport(report,'marked'));
  assert.throws(()=>validateBrowserReport({...report,cases:cases.slice(0,3)},'pending'));
  for(const mapControl of [undefined,{...pendingAssessments.mapControl,exactKnownPoint:false},
                           {...pendingAssessments.mapControl,finalPointInViewport:false},
                           {...pendingAssessments.mapControl,centeredToIndependentPoint:false}]){
    const invalid={...report,cases:cases.map((row,i)=>i?row:{...row,pendingAssessments:{...pendingAssessments,mapControl}})};
    assert.throws(()=>validateBrowserReport(invalid,'pending'));
  }
  assert.throws(()=>validateBrowserReport({...report,cases:cases.map((row,index)=>index?row:{...row,pendingAssessments:{...pendingAssessments,cliffPin:true}})},'pending'));
});

test('2.15.2 requires genuine four modern grade renderer reports with actual RockDev editor coverage',()=>{
  assert.equal(requiresMarkedGrades('2.15.1'),false);
  for(const version of ['2.15.2','2.15.10','2.16.0','3.0.0'])assert.equal(requiresMarkedGrades(version),true);
  const names=['rockdev','rockdb'].flatMap(app=>['desktop','mobile'].map(view=>['chromium',app,view].join('-')));
  const flags={gradeRead:true,gradeReason:true,sourceConversion:true,markedPitch:true,verifiedSibling:true,
    independentCommunity:true,markedSourceBaseline:true,cliffPin:true,routePin:false};
  const cases=names.map(name=>({name,passed:true,markedGrades:{...flags,editor:name.includes('-rockdev-')?true:'not_applicable'}}));
  const report={fixtureErrors:[],cases};
  assert.doesNotThrow(()=>validateBrowserReport(report,'grade'));
  const alter=(key,value,index=0)=>({...report,cases:cases.map((row,n)=>n===index?{...row,markedGrades:{...row.markedGrades,[key]:value}}:row)});
  assert.throws(()=>validateBrowserReport(alter('sourceConversion',false),'grade'));
  assert.throws(()=>validateBrowserReport(alter('markedPitch',false),'grade'));
  assert.throws(()=>validateBrowserReport(alter('editor','not_applicable'),'grade'));
  assert.throws(()=>validateBrowserReport(alter('routePin',true),'grade'));
  assert.throws(()=>validateBrowserReport({...report,cases:cases.slice(1)},'grade'));
  assert.throws(()=>validateBrowserReport(report,'pending'));
});


test('2.15.3 requires four documentary reader witnesses without losing scoped line or legacy control',()=>{
  assert.equal(requiresDocumentaryPhotos('2.15.2'),false);
  for(const version of ['2.15.3','2.15.10','2.16.0','3.0.0'])assert.equal(requiresDocumentaryPhotos(version),true);
  const names=['rockdev','rockdb'].flatMap(app=>['desktop','mobile'].map(view=>['chromium',app,view].join('-')));
  const documentary={documentaryPhoto:'40000000-0000-4000-8000-000000000074',documentarySha256:'a'.repeat(64),
    documentaryLabel:true,credit:true,accessible:true,noTopoLegend:true,noTopoAction:true,noDocumentaryPending:true,
    climbLinePending:true,verifiedOtherView:true,withholdsStale:true,noCliffInheritance:true,legacyWithoutFlag:true,legacyPendingUnchanged:true};
  const cases=names.map(name=>({name,passed:true,documentary:{...documentary}})),report={fixtureErrors:[],cases};
  assert.doesNotThrow(()=>validateBrowserReport(report,'documentary'));
  for(const field of ['credit','accessible','noDocumentaryPending','verifiedOtherView','legacyWithoutFlag','withholdsStale'])
    assert.throws(()=>validateBrowserReport({...report,cases:[{...cases[0],documentary:{...documentary,[field]:false}},...cases.slice(1)]},'documentary'));
  assert.throws(()=>validateBrowserReport({...report,cases:cases.slice(1)},'documentary'));
  assert.throws(()=>validateBrowserReport(report,'grade'));
});
