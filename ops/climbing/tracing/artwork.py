"""Pixel operations requested by the visual reviewer. It can supply arbitrary paths and masks."""
import base64
import hashlib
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


def prepare(image, plan):
    h,w = image.shape[:2]
    stencil = np.zeros((h,w),np.uint8)
    clones = []
    if len(plan['erase'])>512:
        raise ValueError('mask count')
    for mask in plan['erase']:
        pts = pixels(mask['points'],w,h)
        region = np.zeros_like(stencil)
        width = int(mask['width'])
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
                selected |= cv.inRange(image,tuple(rgb[0:3][::-1]),tuple(rgb[3:6][::-1]))
            region &= selected
        grow = int(mask.get('grow',0))
        if not 0<=grow<=32:
            raise ValueError('mask expansion')
        if grow:
            region = cv.dilate(region,cv.getStructuringElement(cv.MORPH_ELLIPSE,(2*grow+1,)*2))
        texture='textureFrom' in mask
        if texture and 'copyFrom' in mask:
            raise ValueError('choose either texture or clone')
        if texture or 'copyFrom' in mask:
            dx,dy=mask['textureFrom' if texture else 'copyFrom']
            x,y,r,b=cv.boundingRect(region)
            if not (type(dx) is int and type(dy) is int and 0<=x+dx<=w-r and 0<=y+dy<=h-b):
                raise ValueError('copy offset leaves original')
            feather=mask.get('feather',0)
            if type(feather) is not int or not 0<=feather<=64:
                raise ValueError('feather must be 0 to 64 pixels')
            clones.append((x,y,r,b,dx,dy,texture,feather,region[y:y+b,x:x+r].copy()))
        elif 'feather' in mask:
            raise ValueError('feather needs a clone or texture source')
        stencil |= region
    if not np.any(stencil) or np.all(stencil):
        raise ValueError('empty mask or missing background')
    base = cv.inpaint(image,stencil,3,cv.INPAINT_TELEA)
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
    return jpeg(base),hashlib.sha256(stencil.tobytes()).hexdigest()


def preview(base, lines,solid=False):
    # Same fractions of the shorter side and dash pattern as GuideOverlay.tsx.
    h,w = base.shape[:2]
    k = min(3,max(1,round(960/max(w,h))))
    out = cv.resize(base,(w*k,h*k))
    u = min(w,h)*k/100
    def mark(a,b,color,size):
        cv.line(out,tuple(np.rint(np.asarray(a)*16).astype(int)),tuple(np.rint(np.asarray(b)*16).astype(int)),color,max(1,round(size*u)),cv.LINE_AA,shift=4)
    anchors = []
    for line in lines:
        pixels(line['points'],w,h)
        pts = np.asarray(line['points'],dtype=float)*k
        x,y = pixels([line['badge']],w,h)[0]*k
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


def artwork(data):
    raw=base64.b64decode(data['image'],validate=True)
    if hashlib.sha256(raw).hexdigest()!=data['photo']:
        raise ValueError('source changed')
    decode=lambda b:cv.imdecode(np.frombuffer(b,np.uint8),cv.IMREAD_COLOR|cv.IMREAD_IGNORE_ORIENTATION)
    image=decode(raw)
    h,w=image.shape[:2]
    result=dict(width=w,height=h)
    if 'plan' in data:
        plan=data['plan']
        clean,mask=prepare(image,plan)
        base=decode(base64.b64decode(clean))
        result.update(clean=clean,mask=mask,overlay=preview(base,plan['lines']),solid=preview(base,plan['lines'],True))
    else:
        # Optional seeds only. Failure cannot veto model tracing.
        try:
            from detect import detect
            result['seeds']=detect(image)['paths']
        except Exception:
            result['seeds']=[]
    return result


if __name__=='__main__':
    print(json.dumps(artwork(json.load(sys.stdin))))
