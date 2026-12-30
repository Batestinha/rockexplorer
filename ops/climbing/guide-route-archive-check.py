import hashlib
import json
import runpy
import tempfile
from pathlib import Path
from unittest import TestCase

verify = runpy.run_path(str(Path(__file__).with_name('guide-route-archive.py')))['grade_capture']
h = lambda b: hashlib.sha256(b).hexdigest()
test = TestCase()
with tempfile.TemporaryDirectory() as name:
    root = Path(name)
    url = 'https://example.test/a'
    page = root/'page-1.json'
    page.write_text(json.dumps(dict(url=url, prose=['α'], tables=[])))
    sha = h(page.read_bytes())
    (root/'source-paths.json').write_text(json.dumps({sha:str(page)}))
    (root/'authorized').write_text(sha)
    policy = dict(web={sha:dict(file=page.name, url=url)}, held=[])
    (root/'library.json').write_text(json.dumps(policy))
    index = root/'asset-index.json'
    index.write_text(json.dumps([dict(document=sha, url=url, index=1)]))
    (root/'gallery-index.sha256').write_text(h(index.read_bytes()))
    def check(path=['prose',0], digest=h('α'.encode()), capture=url):
        return verify(root, sha, [dict(value=dict(legacy=dict(capture=capture),
                          witnesses=[dict(path=path,sha256=digest)]))])
    test.assertEqual(check(),url)
    for path in [['prose',-1],['prose',False],['prose',1],['url'],['tables',0]]:
        test.assertRaises(ValueError,check,path)
    test.assertRaises(ValueError,check,digest=sha)
    test.assertRaises(ValueError,check,capture=url+'x')
    for file in [index,page]:
        before = file.read_bytes()
        file.write_bytes(before+b' ')
        test.assertRaises(ValueError,check)
        file.write_bytes(before)
    policy['held'] = [sha]
    (root/'library.json').write_text(json.dumps(policy))
    test.assertRaises(ValueError,check)
print('PASS indexed archive bytes, exact Unicode evidence, invalid locators, scope and holds')
