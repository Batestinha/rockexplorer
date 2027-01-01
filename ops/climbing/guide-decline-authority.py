"""Bind a *staged* site copy to the reviewed owner SQL and Platform validator.

Run with the staged directory and the selected Platform scripts/guide-review.mjs.
Refuse drift in the prior review validator. Preserve the fixture grant and
everything outside the dedicated review branch.
"""
import ast
from hashlib import sha256
import json
from pathlib import Path
import sys


def substitute(text, old, new):
    if text.count(old) != 1:
        raise ValueError('Expected one staged authority anchor: ' + old[:60])
    return text.replace(old, new)


def bind(root, platform):
    importer = (root / 'ops/guide-revision.mjs').read_text()
    sql = importer.split('export const reviewSQL=`', 1)[1].split('`', 1)[0]
    scope = importer.split('export const declineScopeSQL=`', 1)[1].split('`', 1)[0]
    if 'separable' not in sql or '${' in sql + scope or 'fingerprints' not in scope:
        raise ValueError('Missing fixed owner queries')
    verifier = root / 'ops/guide-revision-authority.mjs'
    code = verifier.read_text()
    anchor = "  if(plan.subject!=='editorialReview'){"
    old = code.split(anchor)[1].split('\n}', 1)[0]
    if sha256(old.encode()).hexdigest() != 'e2cc6d63b61313002b16cb45b38f20b897cc8f1be051198539a70feb88b3022b':
        raise ValueError('Reconcile active Platform review grants first')
    new = platform.read_text().split(anchor)[1].split('\n}', 1)[0]
    if 'rockingest.delivery-review.decline.v1' not in new:
        raise ValueError('Missing decline permission')
    code = substitute(code, anchor + old, anchor + new)

    py = root / 'project.py'
    source = py.read_text()
    line, = [l for l in source.splitlines() if l.startswith('review_sql=')]
    source = substitute(source, line, 'review_sql=' + json.dumps(sql))
    fetch = """    delivery=query("SELECT coalesce(json_agg(d),'[]') FROM ("+review_sql.replace('$1',arg)+") d")"""
    source = substitute(source, fetch, fetch + """
    if len(refs)==len(delivery)==1 and (inspect or p['plan']['actions'][0]['decision']=='decline'):
        from authorize import decline_scope
        delivery[0]['scope']=decline_scope(refs[0])""")

    projector = root / 'ops/project.mjs'
    js = substitute(projector.read_text(),
        "...(p.plan.subject==='editorialReview'?{acceptedRequest:p.edits[i].value.requestId,ancestry:p.edits[i].value.ancestry}:{}),",
        """...(p.plan.subject==='editorialReview'?(a.decision==='decline'?
        {declined:p.edits[i].value,dependencies:origins.get(a.recordId).scope}:
        {acceptedRequest:p.edits[i].value.requestId,ancestry:p.edits[i].value.ancestry}):{}),""")

    signer = root / 'authorize.py'
    auth = substitute(signer.read_text(), 'def review_graph(ids):',
        'def decline_scope(rid):\n    sql=' + json.dumps(scope) + """
    return query("SELECT coalesce((SELECT scope FROM ("+sql.replace('$1',literal(rid))+") q),'null'::jsonb)")


def review_graph(ids):""")
    auth = substitute(auth, """        check(len(validate())==1 and packet['operation']=='AMEND' and
              all(e['field']=='acceptReview' for e in packet['edits']),'dedicated review required')
        attestation['permission']='rockingest.delivery-review.accept.v1'""",
        """        check(len(validate())==1 and packet['operation']=='AMEND','Dedicated review required')
        if packet['plan']['actions'][0]['decision']=='decline':
            edit,=packet['edits']
            row,=read(Path('projection.json'))['rows']
            check(edit['field']=='declineReview' and not read(Path('assets.json'))
                  and row['declined']==edit['value'] and row['decision']=='decline'
                  and row['dependencies']['seal']==edit['value']['scopeSha256']
                  and decline_scope(row['id'])==row['dependencies'],'Refresh decline evidence')
            attestation['permission']='rockingest.delivery-review.decline.v1'
        else:
            check(all(e['field']=='acceptReview' for e in packet['edits']),'Dedicated acceptance required')
            attestation['permission']='rockingest.delivery-review.accept.v1'""")
    auth = substitute(auth, """            check(row['acceptedRequest']==value['requestId'] and row['ancestry']==value['ancestry']
                and row['after']==value['after'] and row['before']==value['before'],'Review projection drift')
            done[-1].update(acceptedRequest=value['requestId'],before=value['before'],after=value['after'],ancestry=value['ancestry'])""",
        """            check(row['after']==value['after'] and row['before']==value['before'],'Review projection drift')
            if a['decision']=='decline':
                proof=dict(value,assessment=e['assessment'],permission='rockingest.delivery-review.decline.v1')
                prior,final=([x['state'] for x in read(folder/(f+'.json')) if x['state']['record']['id']==rid][0]
                             for f in ('before','after'))
                check(receipt['declined']==proof and row['declined']==value and 'pendingUpdate' in prior
                      and prior['pendingUpdate']['requestId']==value['requestId']
                      and final==dict({k:v for k,v in prior.items() if k!='pendingUpdate'},
                                      record=dict(prior['record'],revision=a['revision']+1))
                      and row['dependencies']['seal']==value['scopeSha256']
                      and decline_scope(rid)==row['dependencies'],'Reconcile disposition and protected dependencies')
                done[-1].update(declined=proof,dependencies=row['dependencies'])
            else:
                check(row['acceptedRequest']==value['requestId'] and row['ancestry']==value['ancestry'],'Acceptance drift')
                done[-1].update(acceptedRequest=value['requestId'],before=value['before'],after=value['after'],ancestry=value['ancestry'])""")
    transport = root / 'ops/transport'
    reason = " reason='Rockingest accept reviewed delivery under exact record and revision scope'"
    shell = substitute(transport.read_text(), reason, reason + """
elif grep -Fq '"permission":"rockingest.delivery-review.decline.v1"' "$d/review/attestation.json";then
 reason='Rockingest decline exact pending delivery and retain published state'""")
    ast.parse(source)
    ast.parse(auth)
    for path, data in [(verifier, code), (py, source), (projector, js), (signer, auth), (transport, shell)]:
        path.write_text(data)


if __name__ == '__main__':
    bind(Path(sys.argv[1]), Path(sys.argv[2]))
