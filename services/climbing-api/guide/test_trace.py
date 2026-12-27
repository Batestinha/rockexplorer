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

    def test_detect_single_chain(self):
        for style in ('dashed','solid'):
            img=np.full((420,320,3),45,dtype=np.uint8)
            if style=='dashed':
                for y in range(50,350,28):
                    cv.line(img,(100,y),(100,y+15),(0,230,230),4)
            else:
                cv.line(img,(100,350),(100,50),(0,230,230),4)
            cv.putText(img,'1',(120,380),cv.FONT_HERSHEY_SIMPLEX,.6,(0,230,230),2)
            def original():
                raw=cv.imencode('.png',img)[1].tobytes()
                return raw,dict(photo=hashlib.sha256(raw).hexdigest(),climbIds=['x'])
            raw,task=original()
            result=draft(task,raw)
            line=result['paths']['x']
            self.assertEqual(line['style'],style)
            self.assertEqual(len(line['parts']),11 if style=='dashed' else 1)
            self.assertEqual(result['display'],'original')
            self.assertTrue(result['reviewRequired'])
            self.assertRaises(ValueError,draft,dict(task,climbIds=['x','y']),raw)
            cv.line(img,(220,350),(220,50),(0,230,230),4)
            raw,task=original()
            self.assertRaises(ValueError,draft,task,raw)

    def test_round(self):
        from trace import advance
        from pathlib import Path
        import tempfile
        img=np.zeros((420,320,3),dtype=np.uint8)
        cv.line(img,(100,350),(100,50),(0,230,230),4)
        raw=cv.imencode('.png',img)[1].tobytes()
        sha=hashlib.sha256(raw).hexdigest()
        db=sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.execute('create table trace(id text,state text,request text,photo text,result text)')
        for k,h in [('missing','0'*64),('ready',sha)]:
            db.execute("insert into trace values(?,'pending',?,?,NULL)",(k,json.dumps(dict(photo=h,climbIds=['x'])),h))
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            (root/sha).write_bytes(raw)
            self.assertEqual(advance(db,root,1),dict(review=0,held=1))
            self.assertEqual(advance(db,root,1),dict(review=1,held=0))
            self.assertEqual(advance(db,root,2),dict(review=0,held=1))
