"""Fresh registry first-use admission plus inherited browser/role proofs."""
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import json,os,unittest
from unittest.mock import patch
import deploy
import rebase_readers as rebase


def sha(path):return sha256(path.read_bytes()).hexdigest()

def each_report(marked):
    key='markedRecord' if marked else 'pendingAssessments'
    yes=('cliffPin','markedPlacement','hiddenLegacy','verifiedPhoto') if marked else ('verifiedPhoto','guideMapsPending','independentGuideMaps','parking')
    no=('routePin',) if marked else ('cliffPin','routePin','adjacentLocationPending')
    controls={**{k:True for k in yes},**{k:False for k in no}}
    return {'fixtureErrors':[],'cases':[{'name':f'chromium-{app}-{view}','passed':True,key:controls}
        for app in ('rockdb','rockdev') for view in ('desktop','mobile')]}


class FreshAdmission(unittest.TestCase):
    def setUp(self):
        self.root=Path(self.enterContext(TemporaryDirectory(prefix='fresh-reader-registry-')))
        self.original=self.root/'original';self.original.mkdir()
        self.linked=self.root/'linked';self.linked.mkdir()
        bases={role:f'169.254.74.1:5055/topomare/{role}@sha256:'+('a'*64) for role in deploy.ROLES}
        tags={role:f'169.254.74.1:5055/topomare/{role}:'+('b'*40)+'-123-1' for role in deploy.ROLES}
        overlays={role:{'sha256':'c'*64} for role in deploy.ROLES}
        artifacts=self.root/'artifacts';artifacts.mkdir()
        pins={}
        for name,marked in ((deploy.BROWSER_MARKED,True),(deploy.BROWSER_PENDING,False)):
            path=artifacts/name;path.parent.mkdir()
            deploy.write_json(path,each_report(marked))
            pins[name]={'sha256':sha(path),'bytes':path.stat().st_size}
        self.pending=artifacts/deploy.BROWSER_PENDING
        self.marked=artifacts/deploy.BROWSER_MARKED
        receipt=artifacts/'receipt.json'
        source={app:{'commit':chr(100+i)*40,'tree':chr(101+i)*40} for i,app in enumerate(('rockexplorer','rockdb','rockdev'))}
        deploy.write_json(receipt,{'format':'rocksuite.reader-release.v1','sources':source,
            'pins':{app:{'version':'2.15.1','sha256':'f'*64} for app in ('rockdb','rockdev')},
            'browser':pins[deploy.BROWSER_MARKED],'pendingSourceAssessmentBrowser':pins[deploy.BROWSER_PENDING]})
        proof=deploy.browser_qualification(receipt,sha(receipt))
        self.old={'bases':bases,'tags':tags,'overlays':overlays,'sources':source,'packageSha256':'f'*64,
                  'receiptSha256':sha(receipt),'browserQualification':proof}
        deploy.write_json(self.original/'build-plan.json',self.old)
        completed={}
        for role in deploy.COMPLETED_ROLES:
            metadata=self.original/(role+'.metadata.json')
            deploy.write_json(metadata,{'containerimage.digest':'sha256:'+'e'*64})
            completed[role]={'metadataSha256':sha(metadata),'digest':'sha256:'+'e'*64}
        self.config=self.root/'config';self.config.mkdir()
        temporary=self.config/'parent.json'
        release={'services':[{'name':app,'images':[{'name':key,'reference':bases[role]} for role,(owner,_,key,_) in deploy.ROLES.items() if owner==app]} for app in ('rockdb','rockdev')]}
        deploy.write_json(temporary,release)
        release_pin=sha(temporary);dest=self.config/'release-sets'/release_pin;dest.mkdir(parents=True)
        temporary.rename(dest/'release.json');(self.config/'enabled-release-set.json').symlink_to(dest/'release.json')
        self.enterContext(patch.object(deploy,'CONFIG',self.config))
        self.new={**{key:{role:self.old[key][role] for role in deploy.LINKED_ROLES} for key in ('bases','tags','overlays')},
              **{key:self.old[key] for key in ('sources','packageSha256','receiptSha256','browserQualification')},
              'priorAttempts':{},'completedReceipt':completed,'completedImages':deploy.verify_completed(self.original,self.old,completed),
              'parentPlanRoot':str(self.original),'parentPlanSha256':sha(self.original/'build-plan.json'),
              'configs':{},'contextFiles':{},'nativeIntegrity':{},'nestedMapPbf':{},
              'activeReleaseSha256':release_pin,'layoutSha256':'d'*64,'repos':{}}
        deploy.write_json(self.linked/'build-plan.json',self.new)
    @staticmethod
    def registry(reference):
        return (200,reference.rsplit('@',1)[1]) if '@' in reference else (404,None)
    def proof(self):
        with patch.object(deploy,'registry_head',side_effect=self.registry) as lookup:
            proof=rebase.fresh_first_use(self.original,self.linked,self.old,self.new,offline=False)
        self.assertEqual(lookup.call_count,2*len(deploy.LINKED_ROLES))
        return proof
    def test_fresh_exact_registry_roles_and_retained_browser(self):
        proof=self.proof()
        self.assertEqual(set(proof['roles']),set(deploy.LINKED_ROLES))
        plan={**self.new,'linkedPlanRoot':str(self.linked),'linkedPlanSha256':sha(self.linked/'build-plan.json'),'priorFailedLaunches':[],
              'freshFirstUse':proof}
        self.assertEqual(rebase.retained(plan),(self.linked,self.new))
        # A fresh plan cannot keep accepting the original browser seal after
        # the independent pending evidence is missing or replaced.
        raw=self.pending.read_bytes()
        self.pending.unlink()
        with self.assertRaises((ValueError,OSError)):
            rebase.retained(plan)
        self.pending.write_bytes(self.marked.read_bytes())
        with self.assertRaises(ValueError):
            rebase.retained(plan)
        self.pending.write_bytes(raw)
        self.assertEqual(rebase.retained(plan),(self.linked,self.new))
        (self.config/'enabled-release-set.json').unlink()
        with self.assertRaises((ValueError,OSError)):
            rebase.retained(plan)
    def test_registry_first_use_rejects_goal_already_present_and_inaccessible_parent(self):
        role='rockdev-api';target=self.new['tags'][role];base=self.new['bases'][role]
        for changed,answer in ((target,(200,'sha256:'+'d'*64)),(target,(403,None)),(base,(404,None)),(base,(200,'sha256:'+'d'*64))):
            with self.subTest(changed=changed,answer=answer), patch.object(deploy,'registry_head',side_effect=lambda ref:answer if ref==changed else self.registry(ref)):
                with self.assertRaises(ValueError):
                    rebase.fresh_first_use(self.original,self.linked,self.old,self.new,offline=False)
        with self.assertRaisesRegex(ValueError,'live authenticated'):
            rebase.fresh_first_use(self.original,self.linked,self.old,self.new,offline=True)
    def test_no_simulated_launch_and_crossed_parent_or_receipt(self):
        proof=self.proof();role='rockdev-web'
        for directory in (self.original,self.linked):
            for suffix in ('.build-intent.json','.build-launch.json','.metadata.json'):
                path=directory/(role+suffix);path.write_text('{}')
                with self.assertRaisesRegex(ValueError,'prior original or linked launch'):
                    rebase.verify_fresh_first_use(self.original,self.linked,self.old,self.new,proof)
                path.unlink()
        crossed=deepcopy(self.new);crossed['bases'][role]=self.new['bases']['rockdb-web']
        with patch.object(deploy,'registry_head') as lookup, self.assertRaisesRegex(ValueError,'differs from original'):
            rebase.fresh_first_use(self.original,self.linked,self.old,crossed,offline=False)
        lookup.assert_not_called()
        broken=deepcopy(proof);broken['roles'][role]['target']=proof['roles']['rockdb-web']['target']
        with self.assertRaisesRegex(ValueError,'first-use receipt differs'):
            rebase.verify_fresh_first_use(self.original,self.linked,self.old,self.new,broken)
        interrupted={**self.new,'priorAttempts':{'rockdev-drawpile-revision':{'launchSha256':'a'*64}}}
        with self.assertRaisesRegex(ValueError,'cannot reuse prior interruptions'):
            rebase.fresh_first_use(self.original,self.linked,self.old,interrupted,offline=False)
    @unittest.skipUnless(os.environ.get('ROCKSUITE_PREVIOUS_LINKED_PLAN'),'retained previous real plan optional')
    def test_real_previous_interrupted_plan_is_not_a_fresh_input(self):
        path=Path(os.environ['ROCKSUITE_PREVIOUS_LINKED_PLAN'])
        prior=json.loads(path.read_bytes())
        self.assertEqual(sha(path),'d356eac2b51565007d42abc3e68d9bde1cdbdb63fe5a29b3f9a5afa3dad44e39')
        self.assertTrue(prior['priorAttempts']['rockdev-drawpile-revision']['launchSha256'])
        with patch.object(deploy,'registry_head') as lookup,self.assertRaisesRegex(ValueError,'cannot reuse prior interruptions'):
            rebase.fresh_unlaunched(self.original,self.linked,self.old,prior)
        lookup.assert_not_called()

if __name__=='__main__':unittest.main()
