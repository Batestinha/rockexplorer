"""Bind a second inspection to exact original bytes, line paths and printed labels."""
import sys
import hashlib
import json
import math
from pathlib import Path
import cv2 as cv
import numpy as np
from detect import mask_for
from check import review
from enroll import digest


def require(condition,reason):
    if not condition:
        raise ValueError(reason)


def prepare(raw,draft,inspection,root):
    source=draft['source']
    key=digest(source)
    require(source['photo']==hashlib.sha256(raw).hexdigest() and
            draft['revision']==key==inspection['key'] and
            digest(draft)==inspection['draft'],'stale trace')
    frame=cv.imdecode(np.frombuffer(raw,np.uint8),cv.IMREAD_COLOR|cv.IMREAD_IGNORE_ORIENTATION)
    data=draft['candidates']
    h,w=frame.shape[:2]
    claims={x['id']:x for x in source['climbs']}
    require(len(claims)==len(source['climbs']) and
            review(frame,data,source['climbs'])['status']=='check-labels-and-endpoints','needs inspection')
    lines=inspection['lines']
    require(set(x['id'] for x in lines)==set(claims) and len(lines)==len(claims) and
            sorted(x['path'] for x in lines)==list(range(len(lines))),'incomplete mapping')
    hsv=cv.cvtColor(frame,cv.COLOR_BGR2HSV)
    stencil=np.zeros((h,w),np.uint8)
    masks=[]
    records=[]
    for item in lines:
        claim=claims[item['id']]
        path=data['paths'][item['path']]
        pts=path['points']
        require(claim['label']==item['printed'] and
                math.dist(item['start'],pts[0])<=6 and math.dist(item['finish'],pts[-1])<=6,'label or endpoints')
        x,y,a,b=item['labelBox']
        require(0<=x<a<w and 0<=y<b<h and max(a-x,b-y)<=min(w,h)*.15 and
                math.dist([(x+a)/2,(y+b)/2],pts[0])<=min(w,h)*.18,'label bounds')
        ink=mask_for(hsv,path['ink'])
        box=ink[y:b,x:a]
        require(.035<=np.count_nonzero(box)/box.size<.75,'missing printed label')
        area=np.zeros_like(stencil)
        for start,end in zip(pts[::2],pts[1::2],strict=True):
            cv.line(area,start,end,255,max(9,round(min(h,w)*.027)))
        require(not np.any(area[y:b,x:a]),'label overlaps line')
        area[y:b,x:a]=255
        remove=cv.dilate(area & ink,np.ones((7,7),np.uint8))
        require(not np.any(stencil & remove),'overlapping source markings')
        stencil|=remove
        stroke=np.zeros_like(area)
        # Each pair is an observed dash. The gap between pairs has no ink.
        weight=max(3,round(min(w,h)*.008))
        for start,end in zip(pts[::2],pts[1::2],strict=True):
            delta=np.subtract(end,start)
            length=np.linalg.norm(delta)
            require(length>weight+3,'short dash')
            # Keep rounded caps and the renderer outline inside the original extent.
            inset=delta*(weight*.5+1)/length
            cv.line(stroke,np.rint(start+inset).astype(int),np.rint(end-inset).astype(int),255,weight,cv.LINE_AA)
        for end,start in zip(pts[1:-1:2],pts[2::2],strict=True):
            x,y=np.rint(np.mean([end,start],axis=0)).astype(int)
            require(not np.any(stroke[y-2:y+3,x-2:x+3]),'dash gap too narrow')
        masks.append(stroke)
        records.append(dict(climbId=claim['id'],kind=claim['kind'],points=pts,style='source-dashes',printed=item['printed']))
    require(np.count_nonzero(stencil)<h*w*.09,'large erase region')
    background=cv.inpaint(frame,stencil,3,cv.INPAINT_TELEA)
    require(np.array_equal(background[stencil==0],frame[stencil==0]),'unexpected pixel change')
    root.mkdir(mode=0o700,parents=True,exist_ok=False)
    for i,mask in enumerate(masks):
        (root/f'{i}.mask').write_bytes(mask.tobytes())
    for name,pixels in [('base',background),('removed',stencil)]:
        require(cv.imwrite(str(root/(name+'.png')),pixels),'image write failed')
    (root/'revision.json').write_text(json.dumps(dict(width=w,height=h,lines=records,
        source=source,review=inspection,revisionId=digest([inspection,records])),ensure_ascii=False))


if __name__=='__main__':
    photo,draft,inspection,dest=map(Path,sys.argv[1:])
    prepare(photo.read_bytes(),json.loads(draft.read_bytes()),json.loads(inspection.read_bytes()),dest)
