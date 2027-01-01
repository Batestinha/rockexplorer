"""Run in credential-free QA from the staged signer root. No transport or grants."""
from contextlib import chdir
from hashlib import sha256
from pathlib import Path
import sys
import tempfile
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4


def verify(signer):
    test = TestCase()
    digest = signer.digest
    def save(name, value):
        Path(name).write_bytes(signer.encode(value))

    with tempfile.TemporaryDirectory() as tmp, chdir(tmp):
        proof = Path('proof')
        proof.mkdir()
        Path('ops').mkdir()
        Path('ops/guide-revision.mjs').write_bytes(b'fixture')
        save('assets.json', {})
        original, other = (digest(s) for s in ['guide', 'other'])
        source, rid, subject = (str(uuid4()) for _ in range(3))
        policy = dict(held=[],web={},documents=[
            dict(id=original,authorized=True,edition=dict(title='Fixture')),
            dict(id=other,authorized=True,edition=dict(title='Unrelated'))])
        save(proof/'library.json', policy)
        ref = dict(kind='file',guide='Fixture',sourceId=source,subjectId=subject,url=None)
        rec = dict(id=rid,kind='SECTOR',revision=4,sources=[ref],name='Fixture',media=[])
        claim = dict(key='guide_index:'+rid,withdrawn=False,claimIds=[digest('assessment')],
                     fields=dict(sources=[ref.copy()]))
        chart = {rid:dict(state=dict(record=rec,contributions=[claim]))}
        def prepare(document, guide='Fixture', attach=False, delivered=False, omit=False, edition=None):
            # Seal all request-controlled hashes and the mock projected rule
            # around the selected file. Self-consistency alone cannot pass.
            (proof/'authorized').write_text(document+'\n')
            assessment = digest('admission')
            rule = dict(id='restriction',kind='PERMISSION',text='Fixture',sourceId=source,
                        evidenceIds=[assessment,document])
            public = dict(recordId=rid,ruleId=rule['id'],ruleSha256=digest(rule),
                          authority='Fixture office',reference='Notice 4',observed='2024-01-01',
                          url='https://public.example/doc?id=2')
            if delivered:
                public['supporting'] = [dict(authority='Other office',reference='Arrival',
                    observed='2024-01-02',url='https://public.example/arrival')]
            evidence = dict(public,contract='rockingest.notice-citation.v1',use='public-facts-only',
                            original=document,sourceId=source)
            key = digest(evidence)
            save(proof/('notice-'+key+'.json'),evidence)
            if omit:
                del public['supporting']
            citation = dict(public,evidenceSha256=key)
            value = dict(sectorRevision=4,noticeCitation=citation)
            if delivered:
                value['noticeBasis'] = 'delivery'
            if edition is not None:
                value['noticeEdition'] = edition
            if not attach:
                value['accessRules'] = [rule]
            finding = digest([assessment,value])
            action = dict(recordId=rid,revision=4,finding=finding,decision='correct')
            edit = dict(field='placeAccess',value=value,assessment=assessment,finding=finding)
            plan = dict(subject='placeAccess',sectorId=rid,actions=[action])
            packet = dict(original=document,sourceId=source,guide=guide,operation='AMEND',edits=[edit],request=str(uuid4()),
                          plan=plan,review=digest(plan),importer=sha256(b'fixture').hexdigest())
            save('plans.json',dict(packets=[packet]))
            after = dict(chart[rid]['state'],record=dict(rec,revision=5,information=dict(accessRules=[rule])),
                         noticeCitations=[citation])
            save('projection.json',dict(rows=[dict(id=rid,revision=5,manifest=digest(packet),valid=True,
                after=digest(after),afterRecord=digest(after['record']),
                access=dict(accessRules=[rule],noticeCitations=[citation]))]))
            return packet,rule,after

        for mode in ('new','amended','attachment'):
            packet,rule,after = prepare(original,attach=mode=='attachment')
            rec['information'] = dict(accessRules=[] if mode=='new' else
                                     [dict(rule,text='Previous')] if mode=='amended' else [rule])
            signer.preflight(packet,chart)
            test.assertEqual(signer.validate(),[packet])
            folder = Path('items')/digest(packet)
            (folder/'review').mkdir(parents=True)
            save(folder/'review/revision.json',packet)
            save(folder/'before.json',[chart[rid]])
            receipt = dict(actions=packet['plan']['actions'],id=packet['request'],review=packet['review'],
                           payloadSha256=folder.name,complete=True)
            save(folder/'lookup.json',receipt)
            with patch.object(signer,'committed',return_value=dict(hash=folder.name,receipt=receipt)):
                save(folder/'after.json',[dict(state=dict(after,noticeCitations=[]))])
                test.assertRaisesRegex(ValueError,'citation readback drift',signer.verify,folder)
                test.assertFalse((folder/'verified.json').exists())
                save(folder/'after.json',[dict(state=after)])
                signer.verify(folder)
                row, = signer.read(folder/'verified.json')['records']
                test.assertEqual(row['noticeCitation'],after['noticeCitations'][0])
            bad,_,_ = prepare(other,attach=mode=='attachment')
            test.assertRaisesRegex(ValueError,'registered guide edition',signer.preflight,bad,chart)
            test.assertRaisesRegex(ValueError,'registered guide edition',signer.validate)
            switched,_,_ = prepare(other,'Unrelated')
            test.assertRaisesRegex(ValueError,'guide or subject',signer.preflight,switched,chart)
        packet,_,_ = prepare(original)
        claim['withdrawn'] = True
        test.assertRaisesRegex(ValueError,'active source',signer.preflight,packet,chart)
        claim['withdrawn'] = False
        for change in [dict(held=[original]),dict(documents=policy['documents']*2)]:
            save(proof/'library.json',dict(policy,**change))
            test.assertRaises(ValueError,signer.preflight,packet,chart)
            test.assertRaises(ValueError,signer.validate)
        policy['documents'][1]['edition']['title'] = 'Fixture'
        save(proof/'library.json',policy)
        rec['sources'].append(dict(ref,subjectId=str(uuid4())))
        claim.update(key='rocksuite:'+source+':'+rid,fields=dict(sources=rec['sources']))
        packet,rule,_ = prepare(original,attach=True,delivered=True)
        rec['information'] = dict(accessRules=[rule])
        signer.preflight(packet,chart)
        test.assertEqual(signer.validate(),[packet])
        prepare(original,attach=True,delivered=True,omit=True)
        test.assertRaisesRegex(ValueError,'Notice evidence',signer.validate)
        bad,_,_ = prepare(original,delivered=True)
        test.assertRaisesRegex(ValueError,'citation only',signer.preflight,bad,chart)
        save(proof/'library.json',dict(policy,held=[original]))
        test.assertRaises(ValueError,signer.preflight,packet,chart)
        name = 'Original.pdf'
        for ref in rec['sources']:
            ref.update(guide=None, title=name)
        packet,rule,_ = prepare(original,name,attach=True,delivered=True,edition='Fixture')
        rec['information'] = dict(accessRules=[rule])
        save(proof/'library.json',policy)
        test.assertRaisesRegex(ValueError,'unique noticeEdition',signer.preflight,packet,chart)
        test.assertRaisesRegex(ValueError,'unique noticeEdition',signer.validate)
        policy['documents'][1]['edition']['title'] = 'Unrelated'
        save(proof/'library.json',policy)
        signer.preflight(packet,chart)
        test.assertEqual(signer.validate(),[packet])
        rec['sources'][1]['title'] = 'original.pdf'
        test.assertRaisesRegex(ValueError,'exact legacy filename',signer.preflight,packet,chart)
    print('PASS notice preflight, projection, receipt readback, registered files, owner match, duplicates and holds')


if __name__ == '__main__':
    sys.path.insert(0,str(Path.cwd()))
    import authorize
    verify(authorize)
