"""An independent check against original pixels. Does not select, edit, or publish paths."""
import cv2 as cv
import numpy as np


def stroke_evidence(frame, points):
    # Independent RGB test on both edges and the interior, not detector components.
    # Return per-dash coverage, endpoint support and average colour separation.
    h,w=frame.shape[:2]
    samples=[]
    for start,end in zip(points[::2],points[1::2],strict=True):
        a,b=np.array(start),np.array(end)
        delta=b-a
        length=np.linalg.norm(delta)
        if length<3 or length>max(h,w)*.6:
            return []
        step=np.array([-delta[1],delta[0]])/length
        p=np.linspace(a,b,24)[2:-2]
        offset=max(5,min(w,h)*.019)
        def rgb(grid):
            xs,ys=np.rint(grid).astype(int).T
            if xs.min()<0 or ys.min()<0 or xs.max()>=w or ys.max()>=h:
                return None
            return frame[ys,xs].astype(float)
        base=rgb(p)
        left,right=rgb(p+step*offset),rgb(p-step*offset)
        if base is None or left is None or right is None:
            return []
        distance=np.minimum(np.linalg.norm(base-left,axis=1),np.linalg.norm(base-right,axis=1))
        chroma=base.max(axis=1)-base.min(axis=1)
        samples.append(float(((distance>28)&(chroma>32)).mean()))
    return samples


def review(frame, draft, claims):
    flags=list(draft['flags'])
    h,w=frame.shape[:2]
    if (w,h)!=(draft['width'],draft['height']):
        flags.append('dimensions')
    routes=draft['paths']
    labels=[x.get('label') for x in claims]
    if len(routes)!=len(claims) or not claims:flags.append('route count')
    if not all(labels) or len(set(labels))!=len(labels):flags.append('ambiguous printed labels')
    masks=[]
    measurements=[]
    for route in routes:
        pts=route['points']
        if len(pts)<6 or len(pts)%2 or any(x<0 or y<0 or x>=w or y>=h for x,y in pts):
            flags.append('invalid path')
            continue
        evidence=stroke_evidence(frame,pts)
        measurements.append(evidence)
        if not evidence or min(evidence)<.5 or np.mean(evidence)<.8:
            flags.append('weak source support')
        for a,b in zip(pts[1:-1:2],pts[2::2],strict=True):
            if np.linalg.norm(np.subtract(a,b))>max(12,min(h,w)*.075):
                flags.append('unexplained gap')
        mask=np.zeros((h,w),np.uint8)
        cv.polylines(mask,[np.array(pts,np.int32)],False,255,4)
        if any(np.any(earlier & mask) for earlier in masks):
            flags.append('crossing or shared path')
        masks.append(mask)
    return dict(status='needs-inspection' if flags else 'check-labels-and-endpoints',
                findings=sorted(set(flags)),support=measurements)
