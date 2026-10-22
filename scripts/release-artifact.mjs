import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const [packed]=JSON.parse(await readFile('packed.json','utf8'));
if(!packed||packed.name!=='@batestinha/rockexplorer'||!/^batestinha-rockexplorer-[0-9]+\.[0-9]+\.[0-9]+\.tgz$/.test(packed.filename))throw Error('Unexpected package artifact');
const bytes=await readFile(packed.filename),sha256=createHash('sha256').update(bytes).digest('hex');
await writeFile('SHA256SUMS',`${sha256}  ${packed.filename}\n`);
execFileSync('npm',['publish',packed.filename,'--registry=https://npm.pkg.github.com'],{stdio:'inherit'});
execFileSync('gh',['release','create',process.env.GITHUB_REF_NAME,packed.filename,'SHA256SUMS','--verify-tag','--title',`Rockexplorer ${packed.version}`,
  '--notes','Shared map, list and topo presentation. Both applications must pin the same artifact and integrity.'],{stdio:'inherit'});
