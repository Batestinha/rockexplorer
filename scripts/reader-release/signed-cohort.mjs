#!/usr/bin/env node
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstat, readFile, realpath, writeFile} from 'node:fs/promises';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const Services = ['rockdb', 'rockdev'];
const Roles = {
  rockdb: {'rockdb-api': 'ROCKDB_API_IMAGE', 'rockdb-web': 'ROCKDB_WEB_IMAGE', 'rockdb-operator': 'ROCKDB_OPERATOR_IMAGE'},
  rockdev: {'rockdev-api': 'ROCKDEV_API_IMAGE', 'rockdev-web': 'ROCKDEV_WEB_IMAGE', 'rockdev-drawpile-revision': 'ROCKDEV_DRAWPILE_EXPORT_WORKER_IMAGE'},
};
const Config = '/etc/topomare';
const Profile = join(Config, 'host-profile.json');
const Enabled = join(Config, 'enabled-release-set.json');
const Tools = '/usr/local/libexec/topomare-host-portability';
const Scope = Services.join(',');
const ToolFiles = ['cli.mjs', 'release-manager.mjs', 'build-release-set.mjs', 'lib/contract.mjs'];
const Sha = /^[a-f0-9]{64}$/u;
const Commit = /^[a-f0-9]{40}$/u;
const LocalImage = /^169\.254\.74\.1:5055\/topomare\/[a-z0-9][a-z0-9._/-]*@sha256:[a-f0-9]{64}$/u;
const hash = data => createHash('sha256').update(data).digest('hex');
const shape = (object, keys) => assert.deepEqual(Object.keys(object).sort(), [...keys].sort(), 'Unexpected object fields');

async function exactBytes(filename, sha, limit = 1024 * 1024) {
  const stat = await lstat(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= limit, 'Expected one bounded direct file');
  const bytes = await readFile(filename);
  assert.equal(bytes.length, stat.size, 'File length changed');
  if (sha !== undefined) {
    assert.match(sha, Sha);
    assert.equal(hash(bytes), sha, 'File SHA-256 differs');
  }
  return bytes;
}

async function exactJson(filename, sha) { return JSON.parse(await exactBytes(filename, sha)); }

async function directPath(filename, kind) {
  assert.ok(isAbsolute(filename) && resolve(filename) === filename, 'Use an absolute normalized path');
  assert.equal(await realpath(kind === 'new' ? dirname(filename) : filename), kind === 'new' ? dirname(filename) : filename,
    'Use a direct path');
  return filename;
}

const MARKED_BROWSER='browser/report.json';
const PENDING_BROWSER='pending-source-browser/report.json';
const GRADE_BROWSER='marked-grade-browser/report.json';
const DOCUMENTARY_BROWSER='documentary-photo-browser/report.json';
const requiresGrades=version=>{
  const [,major,minor,patch]=version.match(/^(\d+)\.(\d+)\.(\d+)/u).map(Number);
  return major>2||(major===2&&(minor>15||(minor===15&&patch>=2)));
};
const requiresDocumentary=version=>{
  const [,major,minor,patch]=version.match(/^(\d+)\.(\d+)\.(\d+)/u).map(Number);
  return major>2||(major===2&&(minor>15||(minor===15&&patch>=3)));
};
const browserNames=Services.flatMap(app=>['desktop','mobile'].map(view=>`chromium-${app}-${view}`)).sort();

function browserReport(report, name, version) {
  assert.deepEqual(report.fixtureErrors,[]);
  assert.deepEqual(report.cases.map(c=>c.name).sort(),browserNames);
  for(const entry of report.cases){
    assert.equal(entry.passed,true);
    const [key,yes,no]=name===MARKED_BROWSER?
      ['markedRecord',['cliffPin','markedPlacement','hiddenLegacy','verifiedPhoto'],['routePin']]:
      name===PENDING_BROWSER?['pendingAssessments',['verifiedPhoto','guideMapsPending','independentGuideMaps','parking'],
       ['cliffPin','routePin','adjacentLocationPending']]:
      name===GRADE_BROWSER?['markedGrades',['gradeRead','gradeReason','sourceConversion','markedPitch','verifiedSibling','independentCommunity','markedSourceBaseline','cliffPin'],['routePin']]:
      ['documentary',['documentaryLabel','credit','accessible','noTopoLegend','noTopoAction','noDocumentaryPending','climbLinePending','verifiedOtherView','withholdsStale','noCliffInheritance','legacyWithoutFlag','legacyPendingUnchanged'],[]];
    assert.ok(entry[key],'Browser report case has wrong or missing independent controls');
    for(const value of yes)assert.equal(entry[key][value],true,'Missing successful browser control');
    for(const value of no)assert.equal(entry[key][value],false,'Failed negative browser control');
    if(name===DOCUMENTARY_BROWSER){assert.match(entry[key].documentarySha256,/^[a-f0-9]{64}$/u);assert.match(entry[key].documentaryPhoto,/^[a-f0-9-]{36}$/u);}
    if(name===GRADE_BROWSER)assert.equal(entry[key].editor,entry.name.startsWith('chromium-rockdev-')?true:'not_applicable','Missing marked grade editor control');
    if(name===PENDING_BROWSER&&requiresGrades(version)){
      const m=entry[key].mapControl;
      assert.ok(m,'Missing independently positioned map control');
      assert.equal(m.finalPointInViewport,true);assert.equal(m.exactKnownPoint,true);
      assert.equal(typeof m.initialPointInViewport,'boolean');assert.equal(m.centeredToIndependentPoint,!m.initialPointInViewport);
      assert.ok(Number.isSafeInteger(m.observations)&&m.observations>=1&&m.observations<=24);
      for(const k of ['width','height'])assert.ok(Number.isSafeInteger(m.viewport?.[k])&&m.viewport[k]>0);
    }
  }
}

/** Reopen the exact host-staged Actions receipt and each independent report.
 * This is called before signing and again before stage/activation. A rollback
 * must not require the proposed candidate's report to still be present. */
export async function verifyBrowserQualification(proof, {sources,packageSha256}) {
  assert.ok(proof,'Missing browser qualification on approved handoff');
  shape(proof,['receipt','receiptSha256','packageVersion','packageSha256','reports']);
  const path=await directPath(proof.receipt);
  const receipt=await exactJson(path,proof.receiptSha256);
  assert.equal(receipt.format,'rocksuite.reader-release.v1');
  assert.deepEqual(receipt.sources,sources,'Hosted source identity differs');
  const version=receipt.pins.rockdev.version;
  assert.match(version,/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u);
  assert.equal(version,receipt.pins.rockdb.version);
  assert.equal(version,proof.packageVersion);
  assert.match(packageSha256,Sha);
  assert.equal(packageSha256,receipt.pins.rockdb.sha256);
  assert.equal(packageSha256,receipt.pins.rockdev.sha256);
  assert.equal(packageSha256,proof.packageSha256);
  const [major,minor]=version.split('.').map(Number),requiresPending=major>2||(major===2&&minor>=15);
  const expected={[MARKED_BROWSER]:receipt.browser};
  if(requiresPending){
    assert.ok(receipt.pendingSourceAssessmentBrowser,'Missing independent pending-source browser receipt');
    expected[PENDING_BROWSER]=receipt.pendingSourceAssessmentBrowser;
  }else assert.ok(!Object.hasOwn(receipt,'pendingSourceAssessmentBrowser'),'Unexpected pending-source browser receipt');
  if(requiresGrades(version)){
    assert.ok(receipt.markedGradeBrowser,'Missing independent marked-grade browser receipt');
    expected[GRADE_BROWSER]=receipt.markedGradeBrowser;
  }else assert.ok(!Object.hasOwn(receipt,'markedGradeBrowser'),'Unexpected marked-grade browser receipt');
  if(requiresDocumentary(version)){
    assert.ok(receipt.documentaryPhotoBrowser,'Missing independent documentary-photo browser receipt');
    expected[DOCUMENTARY_BROWSER]=receipt.documentaryPhotoBrowser;
  }else assert.ok(!Object.hasOwn(receipt,'documentaryPhotoBrowser'),'Unexpected documentary-photo browser receipt');
  assert.deepEqual(proof.reports,expected);
  assert.equal(new Set(Object.values(expected).map(s=>s.sha256)).size,Object.keys(expected).length,'Browser reports must be independent');
  for(const [name,spec] of Object.entries(expected)){
    shape(spec,['sha256','bytes']);
    assert.ok(Number.isSafeInteger(spec.bytes)&&spec.bytes>0&&spec.bytes<=2*1024*1024);
    const bytes=await exactBytes(await directPath(join(dirname(path),name)),spec.sha256,2*1024*1024);
    assert.equal(bytes.length,spec.bytes,'Browser report length differs');
    browserReport(JSON.parse(bytes),name,version);
  }
  return proof;
}

async function privateDirectory(directory) {
  await directPath(directory);
  const stat = await lstat(directory);
  assert.ok(stat.isDirectory() && stat.uid === 0 && stat.gid === 0 && !(stat.mode & 0o077), 'Release staging directory must be root-owned and private');
}

async function toolchain(evidence) {
  shape(evidence, ToolFiles);
  for (const file of ToolFiles) await exactBytes(join(Tools, file), evidence[file]);
  return {
    ...await import(pathToFileURL(join(Tools, 'lib/contract.mjs'))),
    ...await import(pathToFileURL(join(Tools, 'build-release-set.mjs'))),
    ...await import(pathToFileURL(join(Tools, 'release-manager.mjs'))),
  };
}

function checkRelease(candidate, prior, canonicalJson) {
  const previous = new Map(prior.services.map(entry => [entry.name, entry]));
  assert.deepEqual(candidate.services.map(entry => entry.name), prior.services.map(entry => entry.name), 'Application roster differs');
  for (const entry of candidate.services) {
    const old = previous.get(entry.name);
    if (!Services.includes(entry.name)) assert.equal(canonicalJson(entry), canonicalJson(old), 'Unrelated service changed');
    else for (const key of ['enabled', 'compose', 'securityOverlay', 'configurationSchemaSha256']) {
      assert.equal(canonicalJson(entry[key]), canonicalJson(old[key]), 'Application host layout changed: ' + entry.name);
    }
  }
}

export async function planReaderRelease({prior, profile, handoff, id, createdAt, sourcesRoot, stock}) {
  assert.equal(handoff.format, 'rocksuite.signed-reader-candidate.v1');
  const expectedRoles = Services.flatMap(app => Object.keys(Roles[app]));
  shape(handoff.before, expectedRoles);
  shape(handoff.after, expectedRoles);
  assert.equal(new Set(Object.values(handoff.after)).size, expectedRoles.length, 'Cohort image references must be distinct');
  for (const value of [...Object.values(handoff.before), ...Object.values(handoff.after)]) assert.match(value, LocalImage);
  const changes = new Map();
  for (const app of Services) {
    const old = prior.services.find(entry => entry.name === app);
    assert.ok(old?.enabled, 'Expected the active application in the signed release');
    const oldImages = new Map(old.images.map(({name, reference}) => [name, reference]));
    const source = handoff.sources[app];
    assert.match(source.commit, Commit);
    assert.match(source.tree, Commit);
    const images = Object.entries(Roles[app]).map(([role, name]) => {
      assert.equal(oldImages.get(name), handoff.before[role], 'Active image differs from the accepted base: ' + role);
      const reference = handoff.after[role];
      assert.notEqual(reference, handoff.before[role], 'Replacement image must differ: ' + role);
      return {name, reference, digest: reference.slice(reference.lastIndexOf('@') + 1)};
    });
    const input = {schemaVersion:'topomare.service-release-input.v1',releaseSetId:id,createdAt,service:app,source,images};
    const one = await stock.buildServiceReleaseSet({profile, previous:prior, input, sourcesRoot});
    const change = one.services.find(entry => entry.name === app);
    const stagedImages = new Map(change.images.map(({name,reference}) => [name,reference]));
    for (const [name, previousImage] of oldImages) {
      assert.equal(stagedImages.get(name), images.find(item => item.name === name)?.reference ?? previousImage,
        'An unselected role image changed: ' + name);
    }
    assert.equal(stagedImages.size, oldImages.size, 'Signed role roster changed');
    changes.set(app, change);
  }
  const candidate = {...prior, releaseSetId:id, createdAt, services:prior.services.map(entry => changes.get(entry.name) ?? entry)};
  stock.validateReleaseSet(candidate, profile);
  stock.assertActivationScope(prior, candidate, Services);
  checkRelease(candidate, prior, stock.canonicalJson);
  return candidate;
}

async function runtimeChecks({projects, nativeIntegrity, priorSha}) {
  for (const app of Services) {
    const project = projects[app];
    const activeReleaseEnv = join(Config, 'release-sets', priorSha, 'environments', app + '.env');
    await exactBytes(activeReleaseEnv, project.releaseEnvironmentSha256);
    const runtime = await exactBytes(join(Config, app, 'runtime.env'), project.runtimeSha256);
    if (app === 'rockdev') for (const [key, expected] of [['NATIVE',nativeIntegrity.manifest],['PROTOCOL',nativeIntegrity.protocol]]) {
      assert.match(expected, Sha);
      const lines = runtime.toString('utf8').split(/\r?\n/u).filter(line => line.startsWith('ROCKDEV_DRAWPILE_EXPORT_' + key + '_SHA256='));
      assert.deepEqual(lines, ['ROCKDEV_DRAWPILE_EXPORT_' + key + '_SHA256=' + expected], 'Native Drawpile runtime is incompatible');
    }
    for (const [path, sha] of Object.entries(project.composeSha256)) await exactBytes(path, sha);
  }
}

async function pressure() {
  const statuses = ['/run/topomare/pressure-state.json', '/run/topomare/workload-summary/background-throttle.json'];
  const values = [];
  for (const filename of statuses) {
    const age = Date.now() - (await lstat(filename)).mtimeMs;
    assert.ok(age >= 0 && age < 90_000, 'Host pressure evidence is stale');
    values.push(await exactJson(filename));
  }
  const [io, priorities] = values;
  assert.ok(io.ioFullAvg10 >= 0 && io.ioFullAvg10 < 5 && io.consecutiveIoSamples === 0 && io.emergencyMode === false &&
    priorities.starving === false && priorities.throttled === false, 'Host pressure guard is closed');
}

function argumentsFor(argv, keys) {
  assert.equal(argv.length, 2 * keys.length, 'Supply exact named arguments');
  const options = Object.fromEntries(Array.from({length:keys.length}, (_, index) => argv.slice(2*index, 2*index+2)));
  shape(options, keys);
  return options;
}

async function plan(argv) {
  const options = argumentsFor(argv, ['--handoff','--approve','--tool-receipt','--approve-tools','--sources-root','--directory','--id']);
  const root = options['--directory'];
  await privateDirectory(root);
  const evidence = await exactJson(await directPath(options['--tool-receipt']), options['--approve-tools']);
  const stock = await toolchain(evidence.toolSha256);
  const handoff = await exactJson(await directPath(options['--handoff']), options['--approve']);
  const browserQualification=await verifyBrowserQualification(handoff.browserQualification,handoff);
  const profile = stock.validateHostProfile(await exactJson(Profile));
  const sourcesRoot = await directPath(options['--sources-root']);
  const priorSha = handoff.activeReleaseSha256;
  assert.match(priorSha, Sha);
  const previousRelease = join(Config,'release-sets',priorSha,'release.json');
  assert.equal(await realpath(Enabled), previousRelease, 'Enabled signed release moved');
  const prior = await stock.verifySignedRelease(previousRelease, profile);
  assert.equal(prior.releaseSha256, priorSha, 'Enabled signed release bytes differ');
  await runtimeChecks({projects:handoff.projects, nativeIntegrity:handoff.nativeIntegrity, priorSha});
  const candidate = await planReaderRelease({prior:prior.release, profile, handoff, id:options['--id'],
    createdAt:new Date().toISOString(), sourcesRoot, stock});
  assert.equal(await realpath(Enabled), previousRelease, 'Enabled signed release moved while planning');
  const release = join(root,'release.json');
  await stock.writeReleaseSet(release, candidate, 0o600);
  const witness = {format:'rocksuite.signed-reader-plan.v1', priorSha, previousRelease,
    candidateSha:hash(await exactBytes(release)), release, sourcesRoot,
    hostProfileSha256:stock.jsonSha256(profile), toolSha256:evidence.toolSha256,
    projects:handoff.projects, nativeIntegrity:handoff.nativeIntegrity, handoffSha256:options['--approve'],
    browserQualification, sources:handoff.sources, packageSha256:handoff.packageSha256};
  const receipt = join(root,'reader-cutover.json');
  await writeFile(receipt, stock.canonicalJson(witness)+'\n', {mode:0o600, flag:'wx'});
  console.log(JSON.stringify({receipt, sha256:hash(await exactBytes(receipt)), candidateSha:witness.candidateSha, priorSha}));
}

async function run(operation, argv) {
  const options = argumentsFor(argv, ['--plan','--approve']);
  const filename = await directPath(options['--plan']);
  const receipt = await exactJson(filename, options['--approve']);
  assert.equal(receipt.format, 'rocksuite.signed-reader-plan.v1');
  if(operation!=='rollback')await verifyBrowserQualification(receipt.browserQualification,receipt);
  await privateDirectory(dirname(filename));
  const stock = await toolchain(receipt.toolSha256);
  const profile = stock.validateHostProfile(await exactJson(Profile));
  assert.equal(stock.jsonSha256(profile), receipt.hostProfileSha256, 'Host profile changed');
  const previous = join(Config,'release-sets',receipt.priorSha,'release.json');
  const current = join(Config,'release-sets',receipt.candidateSha,'release.json');
  assert.equal(receipt.previousRelease, previous);
  assert.equal(receipt.release, join(dirname(filename),'release.json'));
  assert.equal(await realpath(Enabled), operation === 'rollback' ? current : previous, 'Enabled signed release moved');
  const candidate = await exactJson(receipt.release, receipt.candidateSha);
  const prior = await stock.verifySignedRelease(previous, profile);
  assert.equal(prior.releaseSha256, receipt.priorSha);
  stock.assertActivationScope(prior.release, candidate, Services);
  checkRelease(candidate, prior.release, stock.canonicalJson);
  await runtimeChecks(receipt);
  await pressure();
  const command = operation === 'stage' ? 'stage-release' : 'activate-release';
  const release = operation === 'rollback' ? previous : receipt.release;
  const args = [join(Tools,'cli.mjs'),command,'--profile',Profile,'--release',release,'--services',Scope];
  if (operation === 'stage') args.push('--sources-root',await directPath(receipt.sourcesRoot));
  const result = spawnSync(process.execPath,args,{stdio:'inherit'});
  assert.equal(result.status, 0, 'Stock signed release command did not complete successfully');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    assert.equal(process.platform, 'linux');
    assert.equal(process.getuid(), 0, 'Root is required for the installed signed release authority');
    const [operation, ...args] = process.argv.slice(2);
    assert.ok(['plan','stage','activate','rollback'].includes(operation), 'Use plan, stage, activate or rollback');
    if (operation === 'plan') await plan(args);
    else await run(operation,args);
  } catch (error) {
    console.error('Signed reader release blocked. ' + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  }
}
