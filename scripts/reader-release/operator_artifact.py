"""Seal the migration role's exact source dependency closure, not an operator image."""
from pathlib import Path
import hashlib
import json
import os
import subprocess
import sys
import tarfile

root, out = (Path(v).resolve() for v in sys.argv[1:3])
def git(*args):
    return subprocess.check_output(['git','-C',str(root),*args],text=True).strip()
def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
source=git('rev-parse','HEAD')
base=os.environ['BASE_OPERATOR_SOURCE']
assert source==os.environ['ROCKDEV_COMMIT']
assert git('rev-parse',base+'^{tree}')=='f2f0cfb008731e0d886d30c5be91dacaed268e91'
lock_path=root/'package-lock.json'
current=json.loads(lock_path.read_text())['packages']
old=json.loads(git('show',base+':package-lock.json'))['packages']
# All ordinary external package installs from the base are the same apart from the
# separately SHA-pinned SDK. Workspace package descriptors are source artifacts.
prefix='node_modules/'
changed={k for k in old.keys()|current.keys() if k.startswith(prefix) and old.get(k)!=current.get(k)}
assert changed=={'node_modules/@topomare/rockexplorer'},changed
mig='db/migrations'
old_migrations=git('ls-tree','-r','--name-only',base,'--',mig).splitlines()
new_migrations=git('ls-tree','-r','--name-only',source,'--',mig).splitlines()
assert len(old_migrations)==420 and len(new_migrations)==421
assert new_migrations[:-1]==old_migrations and new_migrations[-1]==mig+'/421_source_topo_import_photo_index.sql'
for name in old_migrations:
    assert git('rev-parse',base+':'+name)==git('rev-parse',source+':'+name)
# Entire exact dependency directories rather than a file-by-file edit list; all
# unchanged external package locks remain independently checkable before use.
tracked=git('ls-tree','-r','--name-only',source,'--',
 'db/migrations','scripts','services/api/src/rockdev',
 'packages/contracts','package.json','package-lock.json',
 'services/api/package.json','vendor/rockexplorer/release.json').splitlines()
generated=[str(x.relative_to(root)) for d in ('packages/contracts/dist','node_modules/@topomare/rockexplorer') for x in (root/d).rglob('*') if x.is_file()]
bundled=next((root/'vendor/rockexplorer').glob('rockexplorer-2.15.3-*.tgz'))
assert digest(bundled)==os.environ['PACKAGE_SHA256']
paths=sorted(set(tracked+generated+[str(bundled.relative_to(root))]))
items=[]
archive=out/'migration-operator-supplement.tar'
with tarfile.open(archive,'w') as tar:
    for relative in paths:
        f=root/relative
        assert f.is_file() and not f.is_symlink() and f.resolve().is_relative_to(root),relative
        items.append({'path':relative,'bytes':f.stat().st_size,'sha256':digest(f)})
        info=tar.gettarinfo(str(f),relative)
        info.uid=info.gid=0
        info.uname=info.gname='root'
        info.mtime=0
        with f.open('rb') as stream:tar.addfile(info,stream)
receipt={'format':'rocksuite.reader-migration-operator-supplement.v1',
 'scope':'migration/prebuild/readiness source dependencies, not a complete operator image',
 'runId':os.environ['GITHUB_RUN_ID'],'attempt':os.environ['GITHUB_RUN_ATTEMPT'],
 'workflowCommit':os.environ['GITHUB_SHA'],'source':source,'tree':git('rev-parse','HEAD^{tree}'),
 'baseSource':base,'baseTree':git('rev-parse',base+'^{tree}'),
 'baseOperatorManifest':'sha256:01e10b32f2f54cdceaf4a604426737411ab056cc08da9eb2451aca182bb48097',
 'packageSha256':digest(bundled),'lockSha256':digest(lock_path),'changedExternalPackages':sorted(changed),
 'regressionSha256':digest(out/'regression.txt'),'databaseVersion':(out/'database-version.txt').read_text().strip(),
 'tar':{'bytes':archive.stat().st_size,'sha256':digest(archive)},'files':items}
(out/'receipt.json').write_text(json.dumps(receipt,sort_keys=True,indent=2)+'\n')
