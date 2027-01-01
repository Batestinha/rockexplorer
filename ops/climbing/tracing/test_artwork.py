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

    def test_feather_blends_only_inside_mask_without_restoring_baked_ink(self):
        image=np.zeros((100,100,3),np.uint8)
        image[:,50:]=120
        image[20:40,10:30]=255
        mask=dict(points=[[10,20],[29,20],[29,39],[10,39]],width=0,copyFrom=[50,0],feather=5)
        clean,_=prepare(image,dict(erase=[mask]))
        result=decoded(clean)
        self.assertAlmostEqual(float(result[30,20,0]),120,delta=4)
        self.assertAlmostEqual(float(result[30,10,0]),20,delta=5)
        self.assertLess(float(result[30,9,0]),5)
        with self.assertRaises(ValueError):
            prepare(image,dict(erase=[dict(mask,feather=-1)]))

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

class Inspection(unittest.TestCase):
    def packet(self,image):
        import hashlib
        ok,raw=cv.imencode('.jpg',image)
        self.assertTrue(ok)
        return dict(image=base64.b64encode(raw).decode(),photo=hashlib.sha256(raw).hexdigest())

    def test_native_inspection_rotation_rgb_and_alternate_decoder(self):
        from artwork import artwork
        frame=np.zeros((80,120,3),np.uint8)
        frame[:,:,2]=224
        packet=self.packet(frame)
        view=artwork({**packet,'decoder':'pillow','inspect':dict(box=[15,13,30,20],rotate=90,zoom=2,histogram=True,pixels=[[25,25]])})
        self.assertEqual(decoded(view['view']).shape,(60,40,3))
        self.assertGreater(view['rgb'][0][0],215)
        self.assertEqual(list(map(sum,view['histogramRGB'])),[600]*3)
        self.assertEqual(view['histogramRGB'][2][0],600)
        with self.assertRaises(ValueError):
            artwork({**packet,'inspect':dict(box=[110,0,20,20])})

    def test_oversized_guide_preserves_native_dimensions(self):
        from artwork import artwork
        frame=np.full((3100,4000,3),120,np.uint8)
        frame[1500:1600,1520:1548]=220
        packet=self.packet(frame)
        del frame
        self.assertLessEqual(max(decoded(artwork(packet)['overview']).shape),1920)
        plan=dict(lines=[dict(points=[[1530,1500],[1530,1599]],badge=[1300,1450],label='2',anchor=0)],
                  erase=[dict(points=[[1534,1490],[1534,1610]],width=40)])
        result=artwork({**packet,'plan':plan,'decoder':'pillow'})
        from PIL import Image
        import io
        with Image.open(io.BytesIO(base64.b64decode(result['clean']))) as clean:
            self.assertEqual(clean.size,(4000,3100))
            self.assertLess(max(clean.getpixel((1536,1536))),150)
        for key in ('cleanView','overlay','solid'):
            self.assertLessEqual(max(decoded(result[key]).shape),2048)


class EdgeRepair(unittest.TestCase):
    def test_local_operator(self):
        image=np.zeros((80,80,3),np.uint8)
        image[20:40,20:40]=255
        mask=dict(points=[[19,19],[41,19],[41,41],[19,41]],width=0)
        clean,_=prepare(image,dict(erase=[mask],restoration=dict(method='ns',radius=2)))
        self.assertLess(int(decoded(clean).max()),5)
        with self.assertRaises(ValueError):
            prepare(image,dict(erase=[mask],restoration=dict(radius=10)))
