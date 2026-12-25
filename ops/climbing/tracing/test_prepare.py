from pathlib import Path
import tempfile,unittest,hashlib
import cv2 as cv
import numpy as np
from detect import detect
from prepare import prepare,digest


class PrepareTest(unittest.TestCase):
    def test_exact_review_binding(self):
        im=np.zeros((460,550,3),np.uint8)
        for y in range(60,400,38):
            cv.line(im,(100,y),(100,y+23),(15,155,205),5)
        cv.putText(im,'4',(115,387),cv.FONT_HERSHEY_SIMPLEX,.8,(15,155,205),2)
        raw=cv.imencode('.png',im)[1].tobytes()
        src=dict(photo=hashlib.sha256(raw).hexdigest(),climbs=[dict(id='first',label='4',kind='PROBLEM')])
        d=dict(source=src,revision=digest(src),candidates=detect(im))
        line=dict(id='first',printed='4',path=0,labelBox=[112,361,140,395],start=[100,390],finish=[100,58])
        i=dict(key=digest(src),draft=digest(d),lines=[line])
        with tempfile.TemporaryDirectory() as working:
            out=Path(working)/'revision'
            for change in (dict(printed='1'),dict(id='other'),dict(start=[100,280]),dict(labelBox=[125,310,149,338])):
                with self.assertRaises(ValueError):
                    prepare(raw,d,dict(i,lines=[dict(line,**change)]),out)
            with self.assertRaises(ValueError):prepare(raw,d,dict(i,key='old'),out)
            with self.assertRaises(ValueError):prepare(raw+b'x',d,i,out)
            prepare(raw,d,i,out)
            self.assertTrue((out/'revision.json').exists())
            self.assertEqual(len((out/'0.mask').read_bytes()),460*550)
            mask=np.fromfile(out/'0.mask',np.uint8).reshape(460,550)
            for y in range(60,400,38):
                self.assertEqual(mask[y+10,100],255)
                self.assertEqual(mask[y+30,100],0)
            with self.assertRaises(FileExistsError):prepare(raw,d,i,out)
