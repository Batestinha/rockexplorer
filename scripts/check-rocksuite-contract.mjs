import {readFile,stat} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const [owner,rd,db,ri]=process.argv.slice(2).map(path=>resolve(path));
assert(owner&&rd&&db&&ri,'Usage: check-rocksuite-contract.mjs ROCKEXPLORER ROCKDEV ROCKDB ROCKINGEST');
const json=async path=>JSON.parse(await readFile(path,'utf8'));
const version=(await json(join(owner,'package.json'))).version;
assert.match(version,/^\d+\.\d+\.\d+$/u);
const artifactName=new RegExp('^rockexplorer-'+version.replaceAll('.','\\.')+'-[a-f0-9]{16}\\.tgz$','u');
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:owner,encoding:'utf8'}).trim();
const tree=execFileSync('git',['rev-parse','HEAD^{tree}'],{cwd:owner,encoding:'utf8'}).trim();
execFileSync('git',['diff','--quiet','HEAD'],{cwd:owner});
let integrity;
const consumers=[
  {root:rd,name:'rockdev',alias:'@topomare/rockexplorer',lock:'package-lock.json',packages:[
    'packages/contracts/package.json','services/api/package.json','services/drawpile-export-worker/package.json','apps/rockdev-web/package.json']},
  {root:db,name:'rockdb',alias:'@topomare/rockexplorer',lock:'package-lock.json',packages:[
    'packages/contracts/package.json','services/api/package.json','apps/catalog-web/package.json']},
  {root:ri,name:'rockingest',alias:'@batestinha/rockexplorer',lock:'packages/climb-assembly/package-lock.json',packages:[
    'packages/climb-assembly/package.json']},
];
for(const consumer of consumers){
  const release=await json(join(consumer.root,'vendor/rockexplorer/release.json'));
  assert.equal(release.version,version);assert.equal(release.commit,commit);assert.equal(release.tree,tree);
  assert.match(release.artifact,artifactName);
  const artifact=join(consumer.root,'vendor/rockexplorer',release.artifact);
  assert((await stat(artifact)).size<=16*1024*1024,'Contract artifact exceeds its bound');
  const bytes=await readFile(artifact);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),release.sha256);
  const actual='sha512-'+createHash('sha512').update(bytes).digest('base64');
  assert.equal(release.integrity,actual);integrity??=actual;assert.equal(actual,integrity,'Consumers have different contract bytes');
  for(const relative of consumer.packages){
    const file=join(consumer.root,relative),manifest=await json(file),pin=manifest.dependencies?.[consumer.alias];
    assert(pin?.startsWith('file:'),`${consumer.name}/${relative} needs an immutable contract pin`);
    assert.equal(resolve(dirname(file),pin.slice(5)),artifact);
  }
  const lock=await json(join(consumer.root,consumer.lock)),pins=Object.entries(lock.packages).filter(([key])=>key.endsWith('/'+consumer.alias));
  assert(pins.length>0,'Missing locked contract');
  for(const [,pin] of pins){assert.equal(pin.version,version);assert.equal(pin.integrity,integrity);}
}
console.log(JSON.stringify({contract:'rocksuite.artifact-parity.v2',version,commit,tree,integrity,consumers:consumers.map(c=>c.name),passed:true}));
