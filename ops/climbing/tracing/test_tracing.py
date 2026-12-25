import hashlib,json,tempfile,unittest,sqlite3
from pathlib import Path
import cv2 as cv
import numpy as np
from detect import detect
from check import review
from enroll import group
from queue_worker import run


class TraceTest(unittest.TestCase):
    def setUp(self):
        im=self.im=np.zeros((460,550,3),np.uint8)
        for x in (100,310):
            for y in range(60,400,38):
                cv.line(im,(x,y),(x,y+23),(15,155,205),5)
        self.claims=[dict(label='4'),dict(label='8')]

    def test_detect_and_support_do_not_certify_an_identity(self):
        a=detect(self.im)
        self.assertEqual(len(a['paths']),2)
        self.assertEqual(review(self.im,a,self.claims)['status'],'check-labels-and-endpoints')
        self.assertNotIn('climb',a['paths'][0])
        self.assertTrue(review(self.im,a,self.claims[:1])['findings'])
        self.assertTrue(review(self.im*0,a,self.claims)['findings'])
        a['paths'][0]=a['paths'][1]
        self.assertIn('crossing or shared path',review(self.im,a,self.claims)['findings'])

    def test_replay_changed_bytes_and_stale_sources(self):
        raw=cv.imencode('.jpg',self.im)[1].tobytes()
        sha=hashlib.sha256(raw).hexdigest()
        ids=['first','second']
        rows=[dict(sha=sha,asset='209d4b8b-209a-44c3-819c-8459fd925fa4',provider='CATALOG',members=ids,
                   published=False,holder=i,parent='rock',kind='PROBLEM',name=i,label=str(n),revision=1)
              for n,i in enumerate(ids,1)]
        self.assertEqual(list(group(rows[:1]))[0]['state'],'check associations')
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/'originals').mkdir()
            (root/'input.json').write_text(json.dumps(dict(items=list(group(rows)),through=2)))
            img=root/'originals'/(sha+'.jpg')
            run(root,lambda:True)
            self.assertEqual(json.loads((root/'status.json').read_text())['counts'],{'missing':1})
            img.write_bytes(raw)
            run(root,lambda:True)
            run(root,lambda:True)
            self.assertEqual(len(list((root/'drafts').glob('*.json'))),1)
            rows[0]['revision']=2
            (root/'input.json').write_text(json.dumps(dict(items=list(group(rows)),through=3)))
            img.write_bytes(b'changed')
            run(root,lambda:True)
            counts=json.loads((root/'status.json').read_text())['counts']
            self.assertEqual(counts['held'],1)
            self.assertEqual(sum(counts.values()),2)


if __name__=='__main__':unittest.main()
