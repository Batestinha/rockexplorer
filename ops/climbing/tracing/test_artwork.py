import base64
import unittest
import cv2 as cv
import numpy as np
from artwork import prepare, preview


def decoded(encoded):
    return cv.imdecode(np.frombuffer(base64.b64decode(encoded),np.uint8),cv.IMREAD_COLOR)


class Artwork(unittest.TestCase):
    def test_mask_and_source_local_clone(self):
        image=np.zeros((100,100,3),np.uint8)
        image[:,50:]=255
        mask=dict(points=[[15,30],[35,30],[35,60],[15,60]],width=0,copyFrom=[50,0])
        clean,_=prepare(image,dict(erase=[mask]))
        pixels=decoded(clean)
        self.assertGreater(pixels[45,25,0],245)
        self.assertLess(pixels[45,10,0],10)
        mask['copyFrom']=[90,0]
        with self.assertRaises(ValueError):
            prepare(image,dict(erase=[mask]))

    def test_texture_keeps_local_shading_and_transfers_only_donor_detail(self):
        image=np.full((100,100,3),70,np.uint8)
        image[:,50:]=190
        image[:,51::2]=240
        image[35:55,15:35]=255
        mask=dict(points=[[14,34],[35,34],[35,55],[14,55]],width=0,textureFrom=[50,0])
        clean,_=prepare(image,dict(erase=[mask]))
        result=decoded(clean)
        sample=result[38:52,18:32,0]
        self.assertAlmostEqual(float(sample.mean()),70,delta=8)
        self.assertGreater(float(sample.std()),15)
        self.assertLess(float(result[10:20,10:20].std()),3)
        for override in [dict(copyFrom=[50,0]),dict(textureFrom=[100,0])]:
            with self.assertRaises(ValueError):
                prepare(image,dict(erase=[dict(mask,**override)]))

    def test_badge_and_stroke_leave_grade_gap(self):
        line=dict(label='B',points=[[50,90],[50,70],[50,30],[50,10]],anchor=0,badge=[65,90],gaps=[1])
        out=decoded(preview(np.zeros((100,100,3),np.uint8),[line]))
        self.assertGreater(out[220:270,150,2].max(),140)
        self.assertLess(out[140:160,150,2].max(),10)

    def test_solid_review_shows_continuous_path_and_respects_label_gap(self):
        line=dict(label='2',points=[[50,90],[50.35,65],[50,35],[50,10]],anchor=0,badge=[65,90],gaps=[1])
        out=decoded(preview(np.zeros((100,100,3),np.uint8),[line],solid=True))
        self.assertGreater(out[206:265,150,2].min(),140)
        self.assertLess(out[128:172,150,2].max(),10)

    def test_subdivision_does_not_create_seams_inside_a_stroke(self):
        points=[[200,y] for y in range(50,350,4)]
        line=dict(label='4',points=points,anchor=0,badge=[140,50])
        base=np.zeros((400,400,3),np.uint8)
        solid=decoded(preview(base,[line],solid=True))
        self.assertGreater(solid[140:640,400,2].min(),205)
        dashed=decoded(preview(base,[line]))
        self.assertLess(dashed[140:158,400,1].max(),90)
