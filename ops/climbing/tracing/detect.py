"""Candidate centre lines from the original ink. A detection is never an approval."""
import math
import cv2 as cv
import numpy as np

cv.setNumThreads(1)
BANDS = {'gold':[(14,29)], 'magenta':[(138,175)], 'red':[(0,8),(176,179)],
         'blue':[(94,133)],'cyan':[(78,93)],'green':[(38,77)]}


def mask_for(hsv, color):
    out=np.zeros(hsv.shape[:2], np.uint8)
    for lo,hi in BANDS[color]:
        out |= cv.inRange(hsv,(lo,120,105),(hi,255,255))
    return out


def extract(mask):
    """Fit the axis of each dash. Resolve links from both ends, declining forks."""
    h,w=mask.shape
    scale=max(.55,min(h,w)/500.)
    contours,_=cv.findContours(mask,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_NONE)
    dashes=[]
    for c in contours:
        area=cv.contourArea(c)
        if area<16*scale**2: continue
        _,sizes,_=cv.minAreaRect(c)
        thick,long=sorted(sizes)
        if not (long>=8*scale and long>=2.05*thick and thick>=1.2*scale and area>=.44*long*thick):
            continue
        points=c[:,0,:].astype(float)
        center=points.mean(axis=0)
        axis=np.linalg.eigh(np.cov(points.T))[1][:,-1]
        along=(points-center)@axis
        ends=np.asarray([center+axis*along.min(),center+axis*along.max()])
        dashes.append((ends,axis,long,thick))
    if not dashes or len(dashes)>450: return [],[]
    choices={}
    for i,(ends,axis,length,width) in enumerate(dashes):
        for k in (0,1):
            p=ends[k]
            tangent=axis*(2*k-1)
            possible=[]
            for j,(other,other_axis,long,thick) in enumerate(dashes):
                if i==j or max(thick,width)>1.95*min(thick,width): continue
                if max(length,long)>2*min(length,long): continue
                if abs(axis@other_axis)<.60: continue
                for l in (0,1):
                    delta=other[l]-p
                    gap=math.hypot(*delta)
                    if gap<1 or gap>min(length,long)*1.25: continue
                    direction=delta/gap
                    if direction@tangent<.68 or direction@(other_axis*(1-2*l))<.68: continue
                    possible.append((j,l))
            choices[i,k]=possible
    links={}
    for endpoint,others in choices.items():
        if len(others)==1 and choices[others[0]]==[endpoint]:
            links[endpoint]=others[0]
    seen=set()
    lines=[]
    for i,(ends,axis,length,thick) in enumerate(dashes):
        if i in seen:continue
        if (i,1) in links and (i,0) in links:continue
        k=int((i,0) in links)
        points=[]
        while i not in seen:
            seen.add(i)
            points.extend([dashes[i][0][k],dashes[i][0][1-k]])
            if (i,1-k) not in links:break
            i,k=links[i,1-k]
        if len(points)<6:continue
        if points[0][1]<points[-1][1]:points.reverse()
        points=np.asarray(points).round().astype(int)
        points[:,0]=np.clip(points[:,0],0,w-1)
        points[:,1]=np.clip(points[:,1],0,h-1)
        lines.append(points.tolist())
    return lines,[list(p) for p,q in choices.items() if len(q)>1]


def detect(im):
    h,w=im.shape[:2]
    hsv=cv.cvtColor(im,cv.COLOR_BGR2HSV)
    routes=[]
    flags=[]
    for color in BANDS:
        m=mask_for(hsv,color)
        if not 30<=np.count_nonzero(m)<h*w*.085:continue
        paths,forks=extract(m)
        if forks:flags.append('possible junction: '+color)
        for points in paths:
            routes.append(dict(ink=color,points=points))
    routes.sort(key=lambda r:r['points'][0][0])
    if not routes:flags.append('no reliable chain')
    return dict(width=w,height=h,paths=routes,flags=flags)
