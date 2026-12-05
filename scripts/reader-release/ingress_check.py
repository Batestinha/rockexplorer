"""Offline negative checks for artifact intake."""
from argparse import Namespace
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import ingress
import deploy


def report(kind):
    controls = {'markedRecord':{'cliffPin':True,'markedPlacement':True,'hiddenLegacy':True,'verifiedPhoto':True,'routePin':False}} if kind=='marked' else {
        'pendingAssessments':{'verifiedPhoto':True,'guideMapsPending':True,'independentGuideMaps':True,'parking':True,
                              'cliffPin':False,'routePin':False,'adjacentLocationPending':False}}
    return json.dumps({'fixtureErrors':[],'cases':[{'name':f'chromium-{app}-{view}','passed':True,**controls}
        for app in ('rockdb','rockdev') for view in ('desktop','mobile')]}).encode()

def artifact(raw):
    return {'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()}


class IngressChecks(unittest.TestCase):
    def test_receipt_identity_and_wall_size(self):
        manifest = b'{"format":"rocksuite.reader-release.v1","run":{"id":"123","attempt":"1"}}'
        digest = hashlib.sha256(manifest).hexdigest()
        self.assertEqual(ingress.accepted_receipt(manifest, digest, '123', '1')['run']['id'], '123')
        with self.assertRaisesRegex(ValueError, 'attempt differs'):
            ingress.accepted_receipt(manifest, digest, '123', '2')

    def test_stream_refuses_excess_truncated_and_different_bytes(self):
        with tempfile.TemporaryFile() as output:
            good = hashlib.sha256(b'bytes').hexdigest()
            self.assertEqual(ingress.stream(io.BytesIO(b'bytes'), output, 5, good, check_guard=False), good)
            for raw, size, error in ((b'bytesmore', 5, 'exceeds'), (b'b', 5, 'before'), (b'Bytes', 5, 'SHA-256')):
                with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, error):
                    ingress.stream(io.BytesIO(raw), output, size, good, check_guard=False)

    def test_extra_archive_paths_and_member_drift_refuse_before_publish(self):
        with tempfile.TemporaryDirectory() as temporary, patch.object(ingress, 'guard'):
            folder = Path(temporary).resolve()
            self.assertEqual(folder.stat().st_mode & 0o777, 0o700)
            digest = lambda raw: hashlib.sha256(raw).hexdigest()
            roles = {role + '.tar': role.encode() for role in ingress.ROLES}
            browser = report('marked')
            raw = json.dumps({'format':'rocksuite.reader-release.v1','run':{'id':'123','attempt':'1'},
                'pins':{app:{'version':'2.14.0','sha256':'a'*64} for app in ('rockdb','rockdev')},
                'browser':artifact(browser),
                'overlays':[{'filename':name,'sha256':digest(data),'bytes':len(data)} for name,data in roles.items()]}).encode()
            for extra, modified in ((None,None), ('../unsafe',None), (None,'rockdb-api.tar')):
                archive = folder / 'artifact.zip'
                output = folder / 'unpacked'
                with zipfile.ZipFile(archive,'w') as bundle:
                    bundle.writestr('receipt.json',raw)
                    bundle.writestr('browser/report.json',browser)
                    for name,data in roles.items():
                        bundle.writestr(name,data.upper() if name == modified else data)
                    if extra:
                        bundle.writestr(extra,b'untrusted')
                options = Namespace(archive=str(archive),output=str(output),receipt_sha256=digest(raw),run='123',attempt='1')
                if extra or modified:
                    with self.assertRaises(ValueError):
                        ingress.unpack(options)
                    self.assertFalse(output.exists())
                    self.assertFalse((folder/'unpacked.incoming').exists())
                else:
                    ingress.unpack(options)
                    self.assertEqual((output/'rockdb-api.tar').read_bytes(), roles['rockdb-api.tar'])
                    for path in (output/'browser/report.json', *(output/name for name in roles), output/'receipt.json'):
                        path.unlink()
                    (output/'browser').rmdir()
                    output.rmdir()

    def test_two_report_ingress_and_plan_require_distinct_verified_cases(self):
        with tempfile.TemporaryDirectory() as temporary, patch.object(ingress,'guard'):
            folder=Path(temporary).resolve()
            marked,pending=report('marked'),report('pending')
            roles={role+'.tar':role.encode() for role in ingress.ROLES}
            for i,mode in enumerate(('correct','omitted','swapped','crossed','identical','wrong-length','version-drift','missing-seal')):
                with self.subTest(mode=mode):
                    receipt={'format':'rocksuite.reader-release.v1','run':{'id':'456','attempt':'1'},
                        'pins':{app:{'version':'2.15.1','sha256':'a'*64} for app in ('rockdb','rockdev')},
                        'sources':{'rockdb':{'commit':'b'*40}},
                        'browser':artifact(marked),'pendingSourceAssessmentBrowser':artifact(pending),
                        'overlays':[{'filename':name,**artifact(raw)} for name,raw in roles.items()]}
                    names={'browser/report.json':marked,'pending-source-browser/report.json':pending}
                    if mode=='omitted': del names['pending-source-browser/report.json']
                    if mode=='swapped': names={'browser/report.json':pending,'pending-source-browser/report.json':marked}
                    if mode=='crossed':
                        receipt['browser'],receipt['pendingSourceAssessmentBrowser']=artifact(pending),artifact(marked)
                        names={'browser/report.json':pending,'pending-source-browser/report.json':marked}
                    if mode=='identical':
                        names['pending-source-browser/report.json']=marked
                        receipt['pendingSourceAssessmentBrowser']=artifact(marked)
                    if mode=='wrong-length': receipt['pendingSourceAssessmentBrowser']['bytes']+=1
                    if mode=='version-drift':receipt['pins']['rockdb']['version']='2.14.0'
                    if mode=='missing-seal':del receipt['pendingSourceAssessmentBrowser']
                    raw=json.dumps(receipt).encode(); archive=folder/f'artifact-{i}.zip'; output=folder/f'unpacked-{i}'
                    with zipfile.ZipFile(archive,'w') as bundle:
                        for name,value in {'receipt.json':raw,**roles,**names}.items():bundle.writestr(name,value)
                    args=Namespace(archive=str(archive),output=str(output),receipt_sha256=artifact(raw)['sha256'],run='456',attempt='1')
                    if mode!='correct':
                        with self.assertRaises(ValueError): ingress.unpack(args)
                        self.assertFalse(output.exists())
                    else:
                        ingress.unpack(args)
                        proof=deploy.browser_qualification(output/'receipt.json',args.receipt_sha256)
                        self.assertEqual(set(proof['reports']),set(names))
                        plan={'browserQualification':proof,'receiptSha256':args.receipt_sha256,
                              'packageSha256':'a'*64,'sources':receipt['sources']}
                        self.assertEqual(deploy.verify_plan_browser(plan),proof)
                        with self.assertRaises(ValueError):deploy.verify_plan_browser({**plan,'sources':{}})
                        with self.assertRaises(ValueError):deploy.verify_plan_browser({k:v for k,v in plan.items() if k!='browserQualification'})
                        (output/'pending-source-browser/report.json').write_bytes(marked)
                        with self.assertRaises(ValueError):deploy.verify_plan_browser(plan)

    def test_new_package_requires_third_report_and_independent_map(self):
        with tempfile.TemporaryDirectory() as td, patch.object(ingress, 'guard'):
            root=Path(td); marked=report('marked'); map_report=json.loads(report('pending'))
            for c in map_report['cases']:
                c['pendingAssessments']['mapControl']={'initialPointInViewport':False,
                    'centeredToIndependentPoint':True,'finalPointInViewport':True,'exactKnownPoint':True,
                    'observations':3,'viewport':{'width':320,'height':200}}
            pending=json.dumps(map_report).encode()
            roles={role+'.tar':role.encode() for role in ingress.ROLES}
            grade={'fixtureErrors':[],'cases':[
                {'name':f'chromium-{app}-{view}','passed':True,'markedGrades':{
                    **dict.fromkeys(('gradeRead','gradeReason','sourceConversion','markedPitch','verifiedSibling','independentCommunity','markedSourceBaseline','cliffPin'),True),
                    'routePin':False,'editor':True if app=='rockdev' else 'not_applicable'}}
                for app in ('rockdb','rockdev') for view in ('desktop','mobile')]}
            for mode in ('correct','omitted','missing-seal','crossed','duplicate','bad-grade','bad-editor','missing-map','bad-map','old-extra'):
                g=json.loads(json.dumps(grade)); m=json.loads(pending)
                if mode=='bad-grade':g['cases'][0]['markedGrades']['verifiedSibling']=False
                if mode=='bad-editor':g['cases'][0]['markedGrades']['editor']=True
                if mode=='missing-map':del m['cases'][0]['pendingAssessments']['mapControl']
                if mode=='bad-map':m['cases'][0]['pendingAssessments']['mapControl']['exactKnownPoint']=False
                p=json.dumps(m).encode(); b=json.dumps(g).encode()
                names={deploy.BROWSER_MARKED:marked,deploy.BROWSER_PENDING:p,deploy.BROWSER_GRADE:b}
                if mode=='crossed':names[deploy.BROWSER_GRADE],names[deploy.BROWSER_PENDING]=p,b
                if mode=='duplicate':names[deploy.BROWSER_GRADE]=p
                receipt={'format':'rocksuite.reader-release.v1','run':{'id':'123','attempt':'1'},
                    'pins':{app:{'version':'2.15.1' if mode=='old-extra' else '2.15.2','sha256':'a'*64} for app in ('rockdb','rockdev')},
                    'sources':{'rockdb':{'commit':'b'*40}},'browser':artifact(names[deploy.BROWSER_MARKED]),
                    'pendingSourceAssessmentBrowser':artifact(names[deploy.BROWSER_PENDING]),
                    'markedGradeBrowser':artifact(names[deploy.BROWSER_GRADE]),
                    'overlays':[{'filename':n,**artifact(r)} for n,r in roles.items()]}
                if mode=='missing-seal':del receipt['markedGradeBrowser']
                if mode=='omitted':del names[deploy.BROWSER_GRADE]
                raw=json.dumps(receipt).encode(); archive=root/(mode+'.zip'); out=root/mode
                with zipfile.ZipFile(archive,'w') as z:
                    for n,r in {'receipt.json':raw,**roles,**names}.items():z.writestr(n,r)
                args=Namespace(archive=str(archive),output=str(out),receipt_sha256=artifact(raw)['sha256'],run='123',attempt='1')
                with self.subTest(mode=mode):
                    if mode!='correct':
                        with self.assertRaises((ValueError,KeyError)):ingress.unpack(args)
                        self.assertFalse(out.exists())
                    else:
                        ingress.unpack(args)
                        proof=deploy.browser_qualification(out/'receipt.json',args.receipt_sha256)
                        self.assertEqual(set(proof['reports']),set(names))
                        plan={'browserQualification':proof,'receiptSha256':args.receipt_sha256,'packageSha256':'a'*64,'sources':receipt['sources']}
                        self.assertEqual(deploy.verify_plan_browser(plan),proof)
                        (out/deploy.BROWSER_GRADE).write_bytes(marked)
                        with self.assertRaises(ValueError):deploy.verify_plan_browser(plan)


if __name__ == '__main__':
    unittest.main()
