"""Content-authenticated tar-stdin context and immutable legacy repair controls."""
from hashlib import sha256
import io,json,os
from pathlib import Path
import tarfile
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile

import deploy
import rebase_readers as rebase

def h(raw):return sha256(raw).hexdigest()

class ScratchTransport(unittest.TestCase):
    def setUp(self):
        self.root=Path(self.enterContext(TemporaryDirectory(prefix="reader-content-tar-")))
        self.linked=self.root/'linked';self.linked.mkdir();self.context=self.linked/'context';self.context.mkdir()
        self.rebase=self.root/'rebase';self.rebase.mkdir()
        self.role='rockdb-web'
        self.path='usr/share/nginx/qualified-reader/.vite/manifest.json'
        self.source='rockdb-web/dist/.vite/manifest.json'

    def put(self,raw):
        p=self.context/self.source;p.parent.mkdir(parents=True,exist_ok=True)
        p.write_bytes(raw);p.chmod(0o644);os.utime(p,(0,0))
        return {self.path:{'source':self.source,'bytes':len(raw),'mode':0o644,'sha256':h(raw)}}

    def tar(self,paths,name):
        p=self.root/name
        rebase.scratch_context(self.linked,p,self.role,paths)
        return p

    def test_same_size_mtime_mode_changes_stream_bytes_and_rejects_old_content(self):
        old=b'{"same":"old"}';new=b'{"same":"new"}'
        a=self.put(old);first=self.tar(a,'a.tar')
        metadata=(self.context/self.source).stat()
        b=self.put(new);now=(self.context/self.source).stat()
        self.assertEqual((metadata.st_size,metadata.st_mtime_ns,metadata.st_mode),(now.st_size,now.st_mtime_ns,now.st_mode))
        second=self.tar(b,'b.tar')
        self.assertNotEqual(h(first.read_bytes()),h(second.read_bytes()))
        for path,expected in [(first,old),(second,new)]:
            with tarfile.open(path) as t:
                member=t.getmember('layer/'+self.path)
                self.assertEqual((member.mode,member.uid,member.gid,member.mtime),(0o644,0,0,0))
                self.assertEqual(t.extractfile(member).read(),expected)
                self.assertEqual(t.extractfile('Dockerfile').read(),rebase.scratch_dockerfile(self.role))
                self.assertTrue(all(x.isdir() or x.isfile() for x in t))
        with self.assertRaisesRegex(ValueError,'linked runtime bytes changed'):self.tar(a,'wrong.tar')

    def test_all_four_role_transport_flags_and_modes(self):
        # Each role's actual command uses the content tar, not a local path.
        for role in deploy.LINKED_ROLES:
            with self.subTest(role=role):
                p=self.context/'input';p.write_bytes(b'exact')
                paths={'test/f':{'source':'input','bytes':5,'mode':0o555 if role.endswith('revision') else 0o444,'sha256':h(b'exact')}}
                spec={'scratchTag':'valid-tag-'+role,'scratchLabels':{'recipe':rebase.CONTEXT_RECIPE},'paths':paths}
                def run(cmd,stdin,check):
                    self.assertEqual(cmd[-1],'-');self.assertIn('--no-cache',cmd)
                    self.assertEqual(cmd[cmd.index('--builder')+1],'topomare-guarded')
                    with tarfile.open(fileobj=stdin) as t:
                        f=t.getmember('layer/test/f');self.assertEqual(f.mode,paths['test/f']['mode']);self.assertEqual(t.extractfile(f).read(),b'exact')
                    deploy.write_json(Path(cmd[cmd.index('--metadata-file')+1]),{'containerimage.digest':'sha256:'+'a'*64})
                    return SimpleNamespace(returncode=0)
                with patch.object(rebase,'packaging_pressure'),patch.object(rebase.subprocess,'run',side_effect=run):
                    self.assertEqual(rebase.scratch_build(self.rebase,role,self.linked,spec),'sha256:'+'a'*64)
                self.assertTrue((self.rebase/(role+'.scratch-v2-buildkit.json')).is_file())
                self.assertFalse((self.rebase/(role+'-scratch-v2')).exists())

    def test_legacy_plan_immutable_amendment_and_old_tag_recheck(self):
        src=self.context/'input';src.write_bytes(b'canonical')
        paths={'app/input':{'source':'input','bytes':9,'mode':0o644,'sha256':h(b'canonical')}}
        linked={'browserQualification':{'packageVersion':'2.15.1'},'contextFiles':{},'tags':{self.role:'169.254.74.1:5055/topomare/fixture:target'}}
        plan={'format':'rocksuite.registry-rebased-readers.v1','tags':linked['tags']}
        with patch.object(rebase,'source_paths',return_value=paths),patch.object(rebase,'labels_for',return_value={'label':'same'}):
            legacy=rebase.role_spec(self.role,self.linked,linked,legacy=True)
            expected=rebase.role_spec(self.role,self.linked,linked)
        self.assertNotEqual(legacy['scratchTag'],expected['scratchTag'])
        old=self.rebase/(self.role+'.scratch-plan.json');deploy.write_json(old,legacy)
        oldbytes=old.read_bytes();prev=h(oldbytes)
        deploy.write_json(self.rebase/'build-plan.json',plan);planpin=h((self.rebase/'build-plan.json').read_bytes())
        args=SimpleNamespace(plan=str(self.rebase),approve=planpin,approve_scratch=prev,role=self.role,failed_scratch='sha256:'+'a'*64)
        proof=self.rebase/(self.role+'.scratch-failure-proof.json')
        deploy.write_json(proof,{'member':'app/input','scratch':args.failed_scratch,'tag':legacy['scratchTag'],
          'finalTagDigest':None,'expectedSha256':paths['app/input']['sha256'],'bytes':9,'mode':0o644,'actualSha256':'b'*64})
        args.failed_proof=str(proof);args.failed_proof_sha256=h(proof.read_bytes())
        old_tag=legacy['scratchTag'].rsplit(':',1)[1]
        class Registry:
            def head_manifest(inner,repo,tag):return args.failed_scratch if tag==old_tag else None
            def close(inner):pass
        with patch.object(rebase,'retained',return_value=(self.linked,linked)),patch.object(rebase,'Registry',Registry),patch.object(deploy,'guard'),patch.object(rebase,'source_paths',return_value=paths),patch.object(rebase,'labels_for',return_value={'label':'same'}):
            rebase.amend_scratch(args)
            path=self.rebase/(self.role+'.scratch-v2-plan.json')
            value=json.loads(path.read_bytes())
            self.assertEqual(value['previousPlanSha256'],prev);self.assertEqual(value['observedScratchManifest'],args.failed_scratch)
            args.approve_scratch=h(path.read_bytes());args.amended_scratch=True
            spec,old_identity=rebase.selected_spec(self.rebase,plan,self.linked,linked,args)
            self.assertEqual((spec,old_identity),(expected,(legacy['scratchTag'],args.failed_scratch)))
            self.assertEqual(old.read_bytes(),oldbytes)
            # The old spec may never be edited to substitute another file.
            old.write_bytes(oldbytes+b' ')
            with self.assertRaises(ValueError):rebase.selected_spec(self.rebase,plan,self.linked,linked,args)

    @unittest.skipUnless(os.environ.get('ROCKSUITE_SCRATCH_ARCHIVE_NEW') and os.environ.get('ROCKSUITE_SCRATCH_ARCHIVE_OLD'),'actual retained archive control optional')
    def test_actual_hosted_same_size_manifest_bytes(self):
        def member(path):
            with zipfile.ZipFile(path) as z,z.open('rockdb-web.tar') as raw,tarfile.open(fileobj=raw,mode='r|') as t:
                for m in t:
                    if m.name=='dist/.vite/manifest.json':
                        return t.extractfile(m).read(),m.size,m.mtime
            raise AssertionError('archive member missing')
        old,osize,omtime=member(os.environ['ROCKSUITE_SCRATCH_ARCHIVE_OLD'])
        new,nsize,nmtime=member(os.environ['ROCKSUITE_SCRATCH_ARCHIVE_NEW'])
        self.assertEqual((osize,omtime),(nsize,nmtime));self.assertNotEqual(h(old),h(new))
        self.assertEqual(h(self.tar(self.put(new),'actual-new.tar').read_bytes()),h(self.tar(self.put(new),'actual-new-replay.tar').read_bytes()))
        with tarfile.open(self.root/'actual-new.tar') as t:self.assertEqual(t.extractfile('layer/'+self.path).read(),new)

if __name__=='__main__':unittest.main()
