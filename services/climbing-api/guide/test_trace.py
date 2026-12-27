import hashlib
import sqlite3
import unittest
import json
import cv2 as cv
import numpy as np
from trace import process,draft


class Trace(unittest.TestCase):
    def task(self,style):
        raster=np.full((420,320,3),45,dtype=np.uint8)
        cv.line(raster,(64,365),(64,50),(20,30,235),8)
        for y in range(50,350,28):
            cv.line(raster,(240,y),(240,y+15),(20,230,30),7)
        raw=cv.imencode('.jpg',raster,[cv.IMWRITE_JPEG_QUALITY,98])[1].tobytes()
        task=dict(photo=hashlib.sha256(raw).hexdigest(),climbIds=['c1','c2'])
        labels={'c1':dict(rgb=[235,30,20],anchors=[[.20,.85],[.20,.13]],style='solid'),
                'c2':dict(rgb=[30,230,20],anchors=[[.75,.82],[.75,.13]],style=style)}
        return raw,task,labels

    def test_draft_only(self):
        raw,task,labels=self.task('dashed')
        db=sqlite3.connect(':memory:')
        db.execute('create table trace(id text,state text,request text,result text)')
        db.execute("insert into trace values('k','pending',?,NULL)",(json.dumps(task),))
        result=process(db,'k',raw,labels)
        self.assertEqual(len(result['paths']['c1']['parts']),1)
        self.assertGreater(len(result['paths']['c2']['parts']),2)
        self.assertEqual(result['display'],'original')
        self.assertTrue(result['reviewRequired'])
        self.assertRaises(ValueError,process,db,'k',raw,labels)
        db.close()

    def test_refusals(self):
        raw,task,labels=self.task('solid')
        self.assertRaises(ValueError,draft,task,raw,labels)
        self.assertRaises(ValueError,draft,task,raw+b'x',labels)
        self.assertRaises(ValueError,draft,task,raw,{'c1':labels['c1']})
