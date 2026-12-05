import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {cp, lstat, mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const App = {
  rockdb: {web: 'apps/catalog-web', consumers: ['apps/catalog-web', 'packages/contracts', 'services/api']},
  rockdev: {web: 'apps/rockdev-web', consumers: ['apps/rockdev-web', 'packages/contracts', 'services/api', 'services/drawpile-export-worker']},
};
const Package = entry => ['packages/' + entry + '/package.json', 'packages/' + entry + '/dist'];
const Core = 'node_modules/@topomare/rockexplorer';
const RuntimeOverlays = [
  {app: 'rockdb', role: 'rockdb-api', paths: [
    ...Package('contracts'), 'services/api/package.json', 'services/api/dist', 'services/api/guidebook-map', 'services/api/assets',
    Core, 'node_modules/@topomare/geography-client', 'node_modules/pmtiles', 'node_modules/fflate',
  ]},
  {app: 'rockdb', role: 'rockdb-operator', paths: [
    ...Package('contracts'), Core, ['operator-dist', 'operator'],
    ['ops/images/migrate-and-verify.mjs', 'operator/migrate-and-verify.mjs'],
    'db/migrations', 'ops/operator/package.json',
  ]},
  {app: 'rockdev', role: 'rockdev-api', paths: [
    ...Package('contracts'), ...Package('map-delivery'), 'services/api/package.json', 'services/api/dist',
    Core, 'node_modules/@mapbox', 'node_modules/pbf', 'node_modules/@topomare/geography-contracts',
    'node_modules/@topomare/geography-client', 'ops/production/pending-heavy-work.mjs',
    ['scripts/verify-api-release.mjs', 'ops/production/verify-api-release.mjs'],
  ]},
  {app: 'rockdev', role: 'rockdev-drawpile-revision', paths: [
    ...Package('contracts'), ...Package('pixel-decoder'), Core, 'services/drawpile-export-worker/package.json', 'services/drawpile-export-worker/dist',
    'services/drawpile-export-worker/export-protocol-v1.json', 'scripts/create-drawpile-runtime-integrity.mjs',
  ]},
];
const Flags = {
  VITE_ROCKDEV_SHARED_APPROACHES_ENABLED: 'true',
  VITE_ROCKDEV_DRAWPILE_MODAL_ENABLED: 'true',
  VITE_ROCKDEV_OFFLINE_FIELD_ENABLED: 'true',
};
const PublicUrls = [
  'VITE_ROCKDEV_MERGIN_URL', 'VITE_ROCKDEV_DRAWPILE_CLIENT_URL', 'VITE_ROCKDEV_CATALOG_REVIEW_URL_TEMPLATE',
  'VITE_ROCKDEV_MAP_TILE_URL_TEMPLATE', 'VITE_ROCKDEV_MAP_PMTILES_URL',
];
const PublicText = ['VITE_DRAWPILE_EXTAUTH_GROUP', 'VITE_ROCKDEV_MAP_TILE_ATTRIBUTION', 'VITE_ROCKDEV_MAP_SOURCE_VERSION'];
const sha = (value, label, size = 40) => {
  assert.equal(typeof value, 'string', label);
  assert.match(value, new RegExp(`^[a-f0-9]{${size}}$`, 'u'), label);
  return value;
};
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const writeJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n', {flag: 'wx'});

function run(command, args) {
  const result = spawnSync(command, args, {encoding: 'utf8'});
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} ${args[0]}: ${result.stderr}`);
  return result.stdout.trim();
}

function source(directory, commit) {
  const head = run('git', ['-C', directory, 'rev-parse', 'HEAD']);
  assert.equal(head, sha(commit, 'Expected source commit'), 'Checkout differs from requested source');
  assert.equal(run('git', ['-C', directory, 'status', '--porcelain', '--untracked-files=no']), '', 'Tracked source is dirty');
  return {commit: head, tree: sha(run('git', ['-C', directory, 'rev-parse', 'HEAD^{tree}']), 'Source tree')};
}

async function artifact(path, maxBytes, sri = false, allowEmpty = false) {
  const before = await lstat(path, {bigint: true});
  assert.ok(before.isFile() && (allowEmpty || before.size > 0n) && before.size <= BigInt(maxBytes), 'Invalid release artifact: ' + path);
  const digest = createHash('sha256'), integrity = sri ? createHash('sha512') : undefined;
  for await (const chunk of createReadStream(path)) {
    digest.update(chunk);
    integrity?.update(chunk);
  }
  const after = await lstat(path, {bigint: true});
  for (const key of ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs']) assert.equal(before[key], after[key], 'Release artifact changed: ' + path);
  return {bytes: Number(before.size), sha256: digest.digest('hex'), ...(integrity ? {integrity: 'sha512-' + integrity.digest('base64')} : {})};
}

async function packagePin(directory, consumers, publisher, expectedDigest) {
  const release = await json(join(directory, 'vendor/rockexplorer/release.json'));
  assert.equal(release.commit, publisher.commit);
  assert.equal(release.tree, publisher.tree);
  assert.match(release.artifact, /^rockexplorer-[0-9A-Za-z.-]+\.tgz$/u);
  const path = 'vendor/rockexplorer/' + release.artifact;
  const actual = await artifact(join(directory, path), 128 * 1024 * 1024, true);
  assert.equal(actual.sha256, expectedDigest);
  assert.equal(actual.sha256, release.sha256);
  assert.equal(actual.integrity, release.integrity);
  const lock = await json(join(directory, 'package-lock.json'));
  const name = '@topomare/rockexplorer', resolved = lock.packages['node_modules/' + name];
  assert.equal(resolved.resolved, 'file:' + path);
  assert.equal(resolved.version, release.version);
  assert.equal(resolved.integrity, actual.integrity);
  for (const workspace of consumers) {
    const manifest = await json(join(directory, workspace, 'package.json'));
    const pin = manifest.dependencies?.[name];
    assert.match(pin, /^file:/u);
    assert.equal(resolve(directory, workspace, pin.slice(5)), join(directory, path), workspace + ' manifest pin');
    assert.equal(lock.packages[workspace].dependencies[name], pin, workspace + ' lock pin');
  }
  return {...publisher, path, version: release.version, ...actual};
}

export function productionInputs(raw) {
  const input = JSON.parse(raw);
  assert.ok(input && typeof input === 'object' && !Array.isArray(input), 'Expected public build inputs');
  const required = [...PublicUrls, ...PublicText].sort();
  assert.deepEqual(Object.keys(input).sort(), required, 'Supply only the reviewed public build variables');
  for (const key of required) assert.match(input[key], /^[^\u0000-\u001f\u007f]{1,2048}$/u, key);
  for (const key of PublicUrls) {
    const url = new URL(input[key]);
    assert.ok(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash &&
      !['localhost', '127.0.0.1'].includes(url.hostname), 'Expected an uncredentialed public origin or template: ' + key);
  }
  return {...Flags, ...Object.fromEntries(required.map(key => [key, input[key]]))};
}

export function publicInputsFromEnvironment(text) {
  const relevant = new Set([...PublicUrls, ...PublicText]), selected = {};
  for (const line of text.split(/\r?\n/u)) {
    const equals = line.indexOf('=');
    if (equals < 1) continue;
    const key = line.slice(0, equals);
    if (!relevant.has(key)) continue;
    assert.ok(!Object.hasOwn(selected, key), 'Duplicate public release variable: ' + key);
    selected[key] = line.slice(equals + 1);
  }
  productionInputs(JSON.stringify(selected));
  return selected;
}

async function prepare(root, output) {
  const sources = {
    rockexplorer: source(join(root, 'rockexplorer'), process.env.ROCKEXPLORER_COMMIT),
    rockdb: source(join(root, 'rockdb'), process.env.ROCKDB_COMMIT),
    rockdev: source(join(root, 'rockdev'), process.env.ROCKDEV_COMMIT),
  };
  const expected = sha(process.env.ROCKEXPLORER_PACKAGE_SHA256, 'Expected immutable package SHA-256', 64);
  const pins = {};
  for (const [name, app] of Object.entries(App)) {
    pins[name] = await packagePin(join(root, name), app.consumers, sources.rockexplorer, expected);
  }
  assert.equal(pins.rockdb.version, pins.rockdev.version, 'Consumers use different versions');
  const ownerManifest = await json(join(root, 'rockexplorer/package.json'));
  assert.equal(pins.rockdev.version, ownerManifest.version, 'Artifact version does not match the owner source');
  const publicBuildInputs = productionInputs(process.env.ROCKDEV_PUBLIC_BUILD_INPUTS);
  await mkdir(output, {mode: 0o700});
  await writeJson(join(output, 'inputs.json'), {sources, pins, publicBuildInputs});
  const environment = Object.entries(publicBuildInputs).map(([key, value]) => `export ${key}='${value.replaceAll("'", "'\\''")}'`).join('\n');
  await writeFile(join(output, 'rockdev-public.env'), environment + '\n', {flag: 'wx', mode: 0o600});
}

async function installFixtureRuntime(root, output) {
  const inputs = await json(join(output, 'inputs.json'));
  const packagePath = 'node_modules/@topomare/rockexplorer';
  for (const name of Object.keys(App)) {
    const manifest = await json(join(root, name, packagePath, 'package.json'));
    assert.equal(manifest.version, inputs.pins[name].version, 'Installed consumer package differs');
  }
  for (const workspace of ['rockexplorer', 'acceptance']) {
    await cp(join(root, 'rockdev', packagePath, 'dist'), join(root, workspace, 'dist'), {
      recursive: true, force: false, errorOnExist: true,
    });
  }
}

async function checkTree(directory, depth = 0, paths = []) {
  assert.ok(depth <= 12, 'Release tree exceeds expected depth');
  const ordered = (await readdir(directory, {withFileTypes: true})).sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1);
  for (const entry of ordered) {
    const child = join(directory, entry.name);
    if (entry.isDirectory()) await checkTree(child, depth + 1, paths);
    else {
      assert.ok(entry.isFile(), 'Release tree cannot contain special files: ' + child);
      paths.push(child);
      assert.ok(paths.length <= 20_000, 'Release tree exceeds expected file count');
    }
  }
  return paths;
}

async function webTrees(root) {
  const identities = {};
  for (const [app, spec] of Object.entries(App)) {
    const directory = join(root, app, spec.web, 'dist'), paths = await checkTree(directory);
    assert.ok(paths.includes(join(directory, 'index.html')), 'Candidate is missing its compiled index: ' + app);
    const digest = createHash('sha256');
    let bytes = 0;
    for (const path of paths) {
      const file = await artifact(path, 256 * 1024 * 1024, false, true);
      bytes += file.bytes;
      assert.ok(bytes <= 768 * 1024 * 1024, 'Candidate exceeds maximum size: ' + app);
      digest.update(JSON.stringify([relative(directory, path), file.bytes, file.sha256]) + '\n');
    }
    identities[app] = {files: paths.length, bytes, sha256: digest.digest('hex')};
  }
  return identities;
}

async function snapshotWeb(root, output) {
  await writeJson(join(output, 'web-before-browser.json'), await webTrees(root));
}

/** The new release may not seal from the earlier marked-only browser receipt. */
export function requiresPendingAssessments(version){
  assert.match(version,/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u,'Reader package version');
  const [major,minor]=version.split('.').map(Number);
  return major>2||(major===2&&minor>=15);
}
export function requiresMarkedGrades(version){
  assert.match(version,/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u,'Reader package version');
  const [major,minor,patch]=version.split(/[.+-]/u).slice(0,3).map(Number);
  return major>2||(major===2&&(minor>15||minor===15&&patch>=2));
}
export function requiresDocumentaryPhotos(version){
  assert.match(version,/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u,'Reader package version');
  const [major,minor,patch]=version.split(/[.+-]/u).slice(0,3).map(Number);
  return major>2||(major===2&&(minor>15||minor===15&&patch>=3));
}
export function validateBrowserReport(report,kind){
  assert.ok(kind==='marked'||kind==='pending'||kind==='grade'||kind==='documentary');
  const names=['rockdev','rockdb'].flatMap(app=>['desktop','mobile'].map(view=>`chromium-${app}-${view}`)).sort();
  assert.deepEqual(report.fixtureErrors,[]);
  assert.deepEqual(report.cases.map(test=>test.name).sort(),names);
  for(const test of report.cases){
    assert.equal(test.passed,true,test.name);
    if(kind==='marked'){
      for(const key of ['cliffPin','markedPlacement','hiddenLegacy','verifiedPhoto'])assert.equal(test.markedRecord[key],true);
      assert.equal(test.markedRecord.routePin,false);
    }else if(kind==='pending'){
      for(const key of ['verifiedPhoto','guideMapsPending','independentGuideMaps','parking'])assert.equal(test.pendingAssessments[key],true);
      for(const key of ['cliffPin','routePin','adjacentLocationPending'])assert.equal(test.pendingAssessments[key],false);
      const witness=test.pendingAssessments.mapControl;
      assert.ok(witness,test.name+' missing positive map control');
      assert.equal(witness.finalPointInViewport,true,test.name+' known owner point must be in viewport');
      assert.equal(witness.exactKnownPoint,true,test.name+' known owner point must retain exact coordinates');
      assert.equal(typeof witness.initialPointInViewport,'boolean');
      assert.equal(witness.centeredToIndependentPoint,!witness.initialPointInViewport);
      assert.ok(Number.isFinite(witness.initialProjected?.x)&&Number.isFinite(witness.initialProjected?.y));
      assert.ok(Number.isInteger(witness.viewport?.width)&&witness.viewport.width>0&&
                Number.isInteger(witness.viewport?.height)&&witness.viewport.height>0);
      assert.ok(Number.isInteger(witness.observations)&&witness.observations>=1&&witness.observations<=24);
    }else if(kind==='grade') {
      const v=test.markedGrades;
      for(const key of ['gradeRead','gradeReason','sourceConversion','markedPitch','verifiedSibling','independentCommunity','markedSourceBaseline','cliffPin'])
        assert.equal(v[key],true,test.name+' '+key);
      assert.equal(v.routePin,false,test.name+' route position must remain unlocated');
      assert.equal(v.editor,test.name.startsWith('chromium-rockdev-')?true:'not_applicable',test.name+' editor control');
    }else {
      const v=test.documentary;
      for(const key of ['documentaryLabel','credit','accessible','noTopoLegend','noTopoAction','noDocumentaryPending',
        'climbLinePending','verifiedOtherView','withholdsStale','noCliffInheritance','legacyWithoutFlag','legacyPendingUnchanged'])
        assert.equal(v[key],true,test.name+' '+key);
      assert.match(v.documentarySha256,/^[a-f0-9]{64}$/u);
      assert.match(v.documentaryPhoto,/^[a-f0-9-]{36}$/u);
    }
  }
}

async function seal(root, output) {
  const inputs = await json(join(output, 'inputs.json'));
  for (const [name, expected] of Object.entries(inputs.sources)) assert.deepEqual(source(join(root, name), expected.commit), expected);
  const webBefore = await json(join(output, 'web-before-browser.json'));
  assert.deepEqual(await webTrees(root), webBefore, 'Compiled web files changed while the browser exercised them');
  const reportPath = join(output, 'browser/report.json');
  const report = await json(reportPath);
  validateBrowserReport(report,'marked');
  let pendingSourceAssessmentBrowser;
  if(requiresPendingAssessments(inputs.pins.rockdev.version)){
    const pendingPath=join(output,'pending-source-browser/report.json');
    validateBrowserReport(await json(pendingPath),'pending');
    pendingSourceAssessmentBrowser=await artifact(pendingPath,2*1024*1024);
  }
  let markedGradeBrowser;
  if(requiresMarkedGrades(inputs.pins.rockdev.version)){
    const gradePath=join(output,'marked-grade-browser/report.json');
    validateBrowserReport(await json(gradePath),'grade');
    markedGradeBrowser=await artifact(gradePath,2*1024*1024);
  }
  let documentaryPhotoBrowser;
  if(requiresDocumentaryPhotos(inputs.pins.rockdev.version)){
    const documentaryPath=join(output,'documentary-photo-browser/report.json');
    validateBrowserReport(await json(documentaryPath),'documentary');
    documentaryPhotoBrowser=await artifact(documentaryPath,2*1024*1024);
  }
  const overlays = [];
  for (const [app, spec] of Object.entries(App)) {
    const dirname = join(root, app, spec.web);
    const filename = app + '-web.tar';
    run('tar', ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner', '-C', dirname,
      '-cf', join(output, filename), 'dist']);
    overlays.push({app, role: 'web', filename, ...await artifact(join(output, filename), 768 * 1024 * 1024)});
  }
  for (const overlay of RuntimeOverlays) {
    const directory = join(output, overlay.role);
    for (const entry of overlay.paths) {
      const [input, target = input] = typeof entry === 'string' ? [entry] : entry;
      const from = join(root, overlay.app, input), info = await lstat(from);
      if (info.isDirectory()) await checkTree(from);
      else assert.ok(info.isFile(), 'Release input must be a regular file or directory: ' + input);
      await cp(from, join(directory, target), {recursive: true, force: false, errorOnExist: true});
    }
    const filename = overlay.role + '.tar';
    const top = (await readdir(directory)).sort();
    run('tar', ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner', '-C', directory,
      '-cf', join(output, filename), ...top]);
    overlays.push({app: overlay.app, role: overlay.role.slice(overlay.app.length + 1), filename,
      ...await artifact(join(output, filename), 256 * 1024 * 1024)});
  }
  const browser = await artifact(reportPath, 2 * 1024 * 1024);
  await writeJson(join(output, 'receipt.json'), {format: 'rocksuite.reader-release.v1', ...inputs,
    runtime: {node: process.version, platform: process.platform, arch: process.arch},
    run: {id: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, workflowCommit: process.env.GITHUB_WORKFLOW_SHA},
    browser, ...(pendingSourceAssessmentBrowser?{pendingSourceAssessmentBrowser}:{}), ...(markedGradeBrowser?{markedGradeBrowser}:{}), ...(documentaryPhotoBrowser?{documentaryPhotoBrowser}:{}), webTrees: webBefore, overlays});
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [operation, suite, evidence, ...rest] = process.argv.slice(2);
  if (operation === 'public-inputs') {
    assert.ok(suite && evidence && !rest.length, 'Usage: candidate.mjs public-inputs <trusted release-build.env> <expected SHA-256>');
    const file = await artifact(resolve(suite), 1024 * 1024);
    assert.equal(file.sha256, sha(evidence, 'Expected release build environment SHA-256', 64));
    const text = await readFile(resolve(suite), 'utf8');
    assert.equal(createHash('sha256').update(text).digest('hex'), file.sha256, 'Release input changed');
    process.stdout.write(JSON.stringify(publicInputsFromEnvironment(text)) + '\n');
  } else {
  assert.ok(suite && evidence && !rest.length && [prepare, installFixtureRuntime, snapshotWeb, seal].some(fn => fn.name === operation),
    'Usage: candidate.mjs prepare|installFixtureRuntime|snapshotWeb|seal <suite root> <evidence directory>');
  const commands = {prepare, installFixtureRuntime, snapshotWeb, seal};
  await commands[operation](resolve(suite), resolve(evidence));
  }
}
