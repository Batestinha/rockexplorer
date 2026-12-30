"""Run inside isolated QA against the pinned authority and a synthetic archive."""
import ast
import json
import sys
import tempfile
from pathlib import Path
from unittest import TestCase

sys.path.insert(0, str(Path.cwd()))
from ops.web_gallery import check, digest, resolve

def read(path):
    return json.loads(path.read_bytes())

# Exercise the exact production branches without importing the site runner
# or starting a service. No signer, network or owner connection is mounted.
tree = ast.parse(Path('authorize.py').read_text())
defs = [n for n in tree.body if isinstance(n, ast.FunctionDef)
        and n.name in ('additions', 'preflight', 'renew')]
assert len(defs) == 3
exec(compile(ast.Module(body=defs, type_ignores=[]), 'authorize.py', 'exec'))

def run():
    test = TestCase()
    url = 'https://guide.example/entry'
    source = {'slug':'original.jpg'}
    page = root/'page-1.json'
    page.write_text(json.dumps(dict(galleries=[[source]],url=url)))
    document = digest(page.read_bytes())
    policy = dict(web={document:dict(file=page.name,url=url)},held=[])
    (root/'authorized').write_text(document)
    (root/'library.json').write_text(json.dumps(policy))
    (root/'source-paths.json').write_text(json.dumps({document:str(page)}))
    raw, indexed = b'\xff\xd8\xffarchive', b'\xff\xd8\xffrendition'
    for name in ('media','images'):
        (root/name).mkdir()
    source.update(original=digest(raw),image=digest(indexed))
    (root/'media'/source['slug']).write_bytes(raw)
    (root/'images'/(digest(raw)+'.jpg')).write_bytes(indexed)
    index = root/'asset-index.json'
    index.write_text(json.dumps([dict(document=document,url=url,index=1,photos=[source])]))
    (root/'gallery-index.sha256').write_text(digest(index.read_bytes()))
    chart = {'owner':{'state':{'record':{'revision':4,'media':[]}}}}
    for variant, expected in [('original',raw),('image',indexed)]:
        data, web = resolve(page,root,document,dict(gallery=1,entry=1,variant=variant))
        test.assertEqual(data, expected)
        asset = dict(sha256=digest(data),byteSize=len(data),mimeType='image/jpeg',web=web)
        plan = dict(subject='sourceMapSpread',sectorId='sector',actions=[dict(recordId='owner',revision=4)])
        value = dict(webMap=dict(asset=asset),mapId='map')
        packet = dict(plan=plan,original=document,operation='AMEND',edits=[dict(field=plan['subject'],value=value)])
        Path('plans.json').write_text(json.dumps(dict(packets=[packet])))
        Path('assets.json').write_text(json.dumps({digest(data):asset}))
        preflight(packet,chart)
        with test.assertRaises(ValueError):
            renew(packet,1)
        for key in ('entry','gallery','index','variant','source','image','original','url'):
            saved = web[key]
            web[key] = 2 if isinstance(saved,int) else 'changed'
            with test.assertRaises(ValueError):
                preflight(packet,chart)
            web[key] = saved
        Path('assets.json').write_text('{}')
        with test.assertRaises(ValueError):
            preflight(packet,chart)
    print('PASS indexed web map preflight and no automatic renewal')

if __name__ == '__main__':
    import os
    with tempfile.TemporaryDirectory() as temp:
        os.chdir(temp)
        root = Path(temp)
        run()
