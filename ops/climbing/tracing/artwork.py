"""Pixel operations requested by the visual reviewer. It can supply arbitrary paths and masks."""
import base64
import hashlib
import io
from pathlib import Path
from PIL import Image
import json
import math
import sys

import cv2 as cv
import numpy as np

cv.setNumThreads(1)


def jpeg(image):
    ok, raw = cv.imencode('.jpg',image,[cv.IMWRITE_JPEG_QUALITY,98])
    if not ok:
        raise ValueError('encoding failed')
    return base64.b64encode(raw).decode()


def pixels(path,w,h):
    if not isinstance(path,list) or not 1<=len(path)<=4096:
        raise ValueError('invalid path length')
    arr = np.asarray(path,dtype=float)
    if arr.shape!=(len(path),2) or not np.isfinite(arr).all() or (arr<0).any() or (arr>[w-1,h-1]).any():
        raise ValueError(f'coordinates outside {w} x {h}')
    return np.rint(arr).astype(np.int32)


def headroom():
    cgroup=Path('/sys/fs/cgroup')
    try:
        return int((cgroup/'memory.max').read_text())-int((cgroup/'memory.current').read_text())
    except (OSError,ValueError):
        return 768*1024**2


def restore(image,stencil,settings=None):
    settings=settings or {}
    method={'telea':cv.INPAINT_TELEA,'ns':cv.INPAINT_NS}.get(settings.get('method','telea'))
    radius=settings.get('radius',3)
    if method is None or type(radius) is not int or not 1<=radius<=9:
        raise ValueError('choose telea or ns and an integer radius from 1 to 9')
    # Bound OpenCV's distance fields and work queue. Read overlapping
    # tiles from the immutable original, committing only the inner region.
    h,w=stencil.shape
    side=max(256,min(1536,math.isqrt(max(0,headroom())//128)))
    if max(h,w)<=side:
        return cv.inpaint(image,stencil,radius,method)
    base=image.copy()
    for y in range(0,h,side):
        for x in range(0,w,side):
            inside=stencil[y:y+side,x:x+side]
            if not np.any(inside):
                continue
            rows,cols=inside.shape
            pad=64
            top,left=max(0,y-pad),max(0,x-pad)
            box=np.s_[top:y+rows+pad,left:x+cols+pad]
            if np.all(stencil[box]):
                raise ValueError('mask covers entire tile, use localized cleanup')
            patch=cv.inpaint(image[box],stencil[box],radius,method)
            base[y:y+rows,x:x+cols]=patch[y-top:y-top+rows,x-left:x-left+cols]
    return base


def prepare(image, plan):
    h,w = image.shape[:2]
    stencil = np.zeros((h,w),np.uint8)
    clones = []
    if len(plan['erase'])>512:
        raise ValueError('mask count')
    for mask in plan['erase']:
        pts = pixels(mask['points'],w,h)
        width = int(mask['width'])
        grow = int(mask.get('grow',0))
        if not 0<=grow<=32:
            raise ValueError('mask expansion')
        x,y,r,b=cv.boundingRect(pts)
        pad=max(0,width)+grow+2
        left,top=max(x-pad,0),max(y-pad,0)
        box=np.s_[top:y+b+pad,left:x+r+pad]
        region=np.zeros(stencil[box].shape,np.uint8)
        pts-=np.array([left,top],np.int32)
        if width==0 and len(pts)>=3:
            cv.fillPoly(region,[pts],255)
        elif 1<=width<=max(w,h):
            cv.polylines(region,[pts],False,255,width)
            if len(pts)==1:
                cv.circle(region,pts[0],width//2,255,-1)
        else:
            raise ValueError('mask width or polygon')
        if mask.get('rgb'):
            # Include only the colour(s) chosen by the model inside its region.
            selected = np.zeros_like(region)
            for rgb in mask['rgb']:
                if len(rgb)!=6 or not all(0<=v<=255 for v in rgb):
                    raise ValueError('invalid RGB range')
                selected |= cv.inRange(image[box],tuple(rgb[0:3][::-1]),tuple(rgb[3:6][::-1]))
            region &= selected
        if grow:
            region = cv.dilate(region,cv.getStructuringElement(cv.MORPH_ELLIPSE,(2*grow+1,)*2))
        texture='textureFrom' in mask
        if texture and 'copyFrom' in mask:
            raise ValueError('choose either texture or clone')
        if texture or 'copyFrom' in mask:
            dx,dy=mask['textureFrom' if texture else 'copyFrom']
            x,y,r,b=cv.boundingRect(region)
            patch=region[y:y+b,x:x+r].copy()
            x+=left
            y+=top
            if not (type(dx) is int and type(dy) is int and 0<=x+dx<=w-r and 0<=y+dy<=h-b):
                raise ValueError('copy offset leaves original')
            feather=mask.get('feather',0)
            if type(feather) is not int or not 0<=feather<=64:
                raise ValueError('feather must be 0 to 64 pixels')
            clones.append((x,y,r,b,dx,dy,texture,feather,patch))
        elif 'feather' in mask:
            raise ValueError('feather needs a clone or texture source')
        stencil[box] |= region
    if not np.any(stencil) or np.all(stencil):
        raise ValueError('empty mask or missing background')
    base = restore(image,stencil,plan.get('restoration'))
    for x,y,r,b,dx,dy,texture,feather,region in clones:
        if not r or not b:
            continue
        donor=image[y+dy:y+b+dy,x+dx:x+r+dx]
        target=base[y:y+b,x:x+r]
        if texture:
            # Transfer only fine grain. Keep the shading interpolated from
            # the mask boundary instead of copying a differently lit patch.
            detail=cv.subtract(donor,cv.GaussianBlur(donor,(0,0),1.6),dtype=cv.CV_16S)
            donor=cv.add(target,detail,dtype=cv.CV_8U)
        if feather:
            # Fade against the inpainted surface, never the printed ink.
            # Pad tight rectangles so even solid regions have a boundary.
            distance=cv.distanceTransform(cv.copyMakeBorder(region,1,1,1,1,cv.BORDER_CONSTANT,value=0),
                                          cv.DIST_L2,5)[1:-1,1:-1]
            weight=np.minimum(distance/(feather+1),1)
            donor=cv.blendLinear(donor,target,weight,1-weight)
        cv.copyTo(donor,region,target)
    return jpeg(base),hashlib.sha256(stencil).hexdigest()


def preview(base, lines,solid=False):
    # Same fractions of the shorter side and dash pattern as GuideOverlay.tsx.
    h,w = base.shape[:2]
    k = min(3,max(1,round(960/max(w,h))),1920/max(w,h))
    out = cv.resize(base,(max(1,round(w*k)),max(1,round(h*k))),interpolation=cv.INTER_AREA if k<1 else cv.INTER_LINEAR)
    u = min(w,h)*k/100
    def mark(a,b,color,size):
        cv.line(out,tuple(np.rint(np.asarray(a)*16).astype(int)),tuple(np.rint(np.asarray(b)*16).astype(int)),color,max(1,round(size*u)),cv.LINE_AA,shift=4)
    anchors = []
    for line in lines:
        pixels(line['points'],w,h)
        pts = np.asarray(line['points'],dtype=float)*k
        x,y = np.rint(pixels([line['badge']],w,h)[0]*k).astype(int)
        if not 0<=line['anchor']<len(pts) or len(pts)<2 or np.all(pts==pts[0]):
            raise ValueError('invalid leader index or line')
        anchors.append(((x,y),pts[line['anchor']],line['label']))
        strokes=[]
        phase = 0.
        gaps=set(line.get('gaps',[]))
        for index,(a,b) in enumerate(zip(pts,pts[1:])):
            if index in gaps:
                phase=0.
                continue
            if solid:
                strokes.append((a,b))
                continue
            length = math.dist(a,b)
            s = 0.
            while s<length:
                ink = phase<2.7
                t = min(length,s+((2.7 if ink else 4.7)-phase)*u)
                if ink:
                    strokes.append((a+(b-a)*s/length,a+(b-a)*t/length))
                phase = (phase+(t-s)/u)
                if phase>=4.7-1e-6:
                    phase=0.
                elif abs(phase-2.7)<1e-6:
                    phase=2.7
                s=t
        # The viewer paints a complete outline, then the foreground. An
        # outline at each vertex would introduce seams in a smooth curve.
        pens=(((14,18,24),2),((107,244,255),1.25)) if solid else (((255,255,255),1.55),((189,0,220),.95))
        for color,size in pens:
            for a,b in strokes:
                mark(a,b,color,size)
    for pos,target,_ in anchors:
        mark(pos,target,(20,20,20),1.15)
        mark(pos,target,(255,255,255),.65)
    for (x,y),_,label in anchors:
        half=round(u*max(4,1.5+len(label)*1.65))
        vert=round(3.8*u)
        cv.rectangle(out,(x-half,y-vert),(x+half,y+vert),(39,21,32),-1)
        cv.rectangle(out,(x-half,y-vert),(x+half,y+vert),(255,255,255),max(1,round(.45*u)))
        size=u*.18
        thick=max(1,round(.5*u))
        (tw,th),_=cv.getTextSize(label,cv.FONT_HERSHEY_SIMPLEX,size,thick)
        cv.putText(out,label,(x-tw//2,y+th//2),cv.FONT_HERSHEY_SIMPLEX,size,(255,255,255),thick,cv.LINE_AA)
    return jpeg(out)


def native(raw,decoder='auto'):
    # No EXIF rotation. The guide and all stored geometry use file coordinates.
    if decoder not in ('auto','pillow','opencv'):
        raise ValueError('unknown decoder')
    if decoder!='pillow':
        try:
            image=cv.imdecode(np.frombuffer(raw,np.uint8),cv.IMREAD_COLOR|cv.IMREAD_IGNORE_ORIENTATION)
            if image is not None:
                return image
        except cv.error:
            if decoder=='opencv':
                raise
    with Image.open(io.BytesIO(raw)) as im:
        rgb=im if im.mode=='RGB' else im.convert('RGB')
        return np.frombuffer(rgb.tobytes('raw','BGR'),np.uint8).reshape(rgb.height,rgb.width,3)


def detail(image,request):
    h,w=image.shape[:2]
    x,y,width,height=request.get('box',[0,0,w,h])
    angle=request.get('rotate',0)
    zoom=request.get('zoom',1)
    if not (all(type(v) is int for v in [x,y,width,height]) and 0<=x<x+width<=w and
            0<=y<y+height<=h and angle in (0,90,180,270) and 0<zoom<=16):
        raise ValueError('choose an in-bounds box, clockwise quarter-turns and zoom up to 16')
    scale=min(zoom,2048/max(width,height))
    crop=cv.resize(image[y:y+height,x:x+width],(max(1,round(width*scale)),max(1,round(height*scale))),
                   interpolation=cv.INTER_AREA if scale<1 else cv.INTER_CUBIC)
    if angle:
        crop=np.ascontiguousarray(np.rot90(crop,-int(angle//90)))
    samples=request.get('pixels',[])
    if not isinstance(samples,list) or len(samples)>128:
        raise ValueError('sample up to 128 pixels per inspection')
    rgb=[image[b,a,::-1].tolist() for a,b in pixels(samples,w,h)] if samples else []
    result=dict(view=jpeg(crop),rgb=rgb,box=[x,y,width,height],scale=scale,rotate=angle)
    if request.get('histogram'):
        region=image[y:y+height,x:x+width]
        result['histogramRGB']=[cv.calcHist([region],[c],None,[16],[0,256]).ravel().astype(int).tolist()
                                for c in (2,1,0)]
    return result


def artwork(data):
    raw=base64.b64decode(data['image'],validate=True)
    if hashlib.sha256(raw).hexdigest()!=data['photo']:
        raise ValueError('source changed')
    with Image.open(io.BytesIO(raw)) as header:
        w,h=header.size
        result=dict(width=w,height=h,seeds=[])
        if 'plan' not in data and 'inspect' not in data and max(w,h)>1920:
            # Use decoder subsampling for navigation only. A model can
            # request any native pixel or tile, and edits use full resolution.
            header.draft('RGB',(1400,1400))
            header.thumbnail((1920,1920))
            view=io.BytesIO()
            header.convert('RGB').save(view,'JPEG',quality=96)
            result['overview']=base64.b64encode(view.getvalue()).decode()
            return result
    if headroom()<w*h*(11 if 'plan' in data else 8)+64*1024**2:
        raise MemoryError('native image needs a quieter pixel worker')
    image=native(raw,data.get('decoder','auto'))
    if image.shape[:2]!=(h,w):
        raise ValueError('decoder changed the source coordinate system')
    if 'inspect' in data:
        return detail(image,data['inspect'])
    if 'plan' in data:
        plan=data['plan']
        clean,mask=prepare(image,plan)
        del image
        base=native(base64.b64decode(clean))
        result.update(clean=clean,mask=mask,overlay=preview(base,plan['lines']),solid=preview(base,plan['lines'],True))
        if max(w,h)>1920:
            result['cleanView']=detail(base,{})['view']
    else:
        try:
            from detect import detect
            result['seeds']=detect(image)['paths']
        except Exception:
            pass
    return result


if __name__=='__main__':
    print(json.dumps(artwork(json.load(sys.stdin))))
