"""Recover a single unambiguous chain of printed strokes for review."""
import cv2 as cv
import numpy as np


def strokes(mask):
    h,w=mask.shape
    n,cc,stats,_=cv.connectedComponentsWithStats(mask)
    ids=np.flatnonzero(stats[1:,4]>=max(8,int(h*w*.00002)))+1
    if len(ids)>160:return []
    lines=[]
    for i in ids:
        x,y,a,b,area=stats[i]
        if max(a,b)<min(w,h)*.019 or area>h*w*.05:continue
        Y,X=np.where(cc[y:y+b,x:x+a]==i)
        pts=np.column_stack((X+x,Y+y))
        center=pts.mean(axis=0)
        axis=np.linalg.eigh(np.cov(pts.T))[1][:,1]
        along=(pts-center)@axis
        across=(pts-center)@np.array([-axis[1],axis[0]])
        length=np.ptp(along)+1
        width=np.ptp(across)+1
        if length<2.35*width or area<.52*length*width:continue
        ends=center+np.outer([along.min(),along.max()],axis)
        lines.append((ends,length,width))
    return lines


def chains(lines,h,w):
    # Connect only facing endpoints of approximately equal, collinear dashes.
    edges={i:[] for i in range(len(lines))}
    for i,(p,L,d) in enumerate(lines):
        for j,(q,K,e) in enumerate(lines[:i]):
            if min(L,K)<.55*max(L,K) or min(d,e)<.5*max(d,e):continue
            u,v=divmod(np.linalg.norm(p[:,None]-q,axis=2).argmin(),2)
            gap=q[v]-p[u]
            r=np.linalg.norm(gap)
            if not .09*min(L,K)<r<.95*max(L,K):continue
            if (p[u]-p[1-u])@gap<.72*(L-1)*r or (q[1-v]-q[v])@gap<.72*(K-1)*r:continue
            edges[i].append((j,u,v,r))
            edges[j].append((i,v,u,r))
    seen=set()
    for i,adj in edges.items():
        if i in seen:continue
        component=set()
        todo=[i]
        while todo:
            k=todo.pop()
            if k in component:continue
            component.add(k)
            todo.extend(x[0] for x in edges[k])
        seen.update(component)
        if len(component)==1:
            if lines[i][1]>.32*min(h,w) and lines[i][1]>12*lines[i][2]:
                yield [lines[i][0]],1.
            continue
        if len(component)<4:continue
        ends=[k for k in component if len(edges[k])==1]
        if len(ends)!=2 or any(len({e[1] for e in edges[k]})!=len(edges[k]) for k in component):
            raise ValueError('branching ink')
        start=ends[0]
        side=1-edges[start][0][1]
        parts=[]
        gaps=[]
        while True:
            parts.append(lines[start][0][::1 if side==0 else -1])
            nxt=[x for x in edges[start] if x[1]!=side]
            if not nxt:break
            start,_,side,gap=nxt[0]
            gaps.append(gap)
        total=sum(lines[k][1] for k in component)
        if total+sum(gaps)>.30*min(h,w) and np.std(gaps)<.34*np.mean(gaps):
            yield parts,float(total/(total+sum(gaps)))


def detect(rgb):
    h,w=rgb.shape[:2]
    hue,sat,val=cv.split(cv.cvtColor(rgb,cv.COLOR_RGB2HSV))
    vivid=(sat>=165)&(val>=195)
    hist=np.bincount(hue[vivid],minlength=180)
    candidates=[]
    for _ in range(8):
        peak=hist.argmax()
        if hist[peak]<max(20,h*w*.00007):break
        diff=np.abs(np.arange(180)-peak)
        window=np.minimum(diff,180-diff)<=8
        mask=vivid&window[hue]
        hist[window]=0
        for parts,fraction in chains(strokes(mask.astype('uint8')),h,w):
            if parts[0][0,1]<parts[-1][1,1]:
                parts=[p[::-1] for p in reversed(parts)]
            candidates.append(dict(style='solid' if len(parts)==1 else 'dashed',
                parts=[(p/[w-1,h-1]).clip(0,1).tolist() for p in parts],inkFraction=fraction))
    if len(candidates)!=1:raise ValueError('need one distinct stroke chain')
    return candidates[0]
