"""Private diagnostics for scanned chapter maps. Never turn a paper label into an owner point."""
from itertools import combinations
from math import cos, radians, isfinite
import sys
from chapter_reconcile import digest, encode, index, read, require


def fit(pairs):
    """Least squares similarity in a local east/north frame."""
    require(len(pairs) >= 2, 'missing independent control')
    a = sum(x for x, _ in pairs) / len(pairs)
    b = sum(y for _, y in pairs) / len(pairs)
    den = sum(abs(x-a)**2 for x, _ in pairs)
    require(den > 0, 'coincident page controls')
    slope = sum((y-b)*(x-a).conjugate() for x, y in pairs)/den
    require(abs(slope) > 0, 'coincident ground controls')
    return lambda x: b + (x-a)*slope


def assess(sector, sheet):
    """Pages use explicit offsets in a common scan scale. Displaced insets need their own frame."""
    pages = index(sheet['pages'], 'page')
    rocks = index(sector['rocks'], 'key')
    excluded = set(sheet['insets'])
    require(excluded <= rocks.keys(), 'unknown inset')
    marks = {}
    for key, rock in rocks.items():
        label = rock['mapLabel']
        if not label or key in excluded or label['page'] not in pages:
            continue
        page = pages[label['page']]
        x, y = label['mark']
        require(label['space']=='page-1000' and 0 <= x <= 1000 and 0 <= y <= 1000, 'invalid page label')
        require(page['width']>0 and page['height']>0, 'invalid page size')
        marks[key] = complex(page['left']+x*page['width']/1000, -page['top']-y*page['height']/1000)
    controls = index(sheet['controls'], 'key')
    require(controls.keys() <= marks.keys(), 'control outside sheet')
    require(all(c['basis'] in ('individual','group') and c['source'] and
                all(isfinite(n) and abs(n) <= lim for n,lim in zip(c['point'],(180,90),strict=True))
                for c in controls.values()), 'invalid control')
    usable = {k:c for k,c in controls.items() if c['basis']=='individual' and rocks[k]['challenge']['identity']}
    result = dict(sector=sector['id'], controls=list(usable), excludedControls=sorted(controls.keys()-usable.keys()),
                  insets=sorted(excluded), residuals={}, labels={}, automatic=False)
    if len(usable)<2:
        return dict(result, reason='Insufficient independent controls')
    lon, lat = next(iter(usable.values()))['point']
    east, north = 111320*cos(radians(lat)), 111005
    require(east>1, 'unsupported projection')
    pairs = {k:(marks[k],complex((x-lon)*east,(y-lat)*north))
             for k,c in usable.items() for x,y in [c['point']]}
    model = fit(list(pairs.values()))
    models = [fit(pair) for pair in combinations(pairs.values(),2)]
    if len(pairs)>2:
        for k,(x,y) in pairs.items():
            other = fit([p for j,p in pairs.items() if j!=k])
            result['residuals'][k] = round(abs(other(x)-y),2)
    for k,x in marks.items():
        if not rocks[k]['challenge']['identity']:
            continue
        y = model(x)
        distances = [abs(a(x)-b(x)) for a,b in combinations(models,2)]
        result['labels'][k] = dict(precision='APPROXIMATE', reviewOnly=True,
            point=[round(lon+y.real/east,7),round(lat+y.imag/north,7)],
            spreadMetres=round(max(distances),2) if distances else None)
    return dict(result, reason='Check residuals and independent evidence' if result['residuals']
                else 'Two anchors fit exactly without an independent check')


def evidence(decisions, report, controls):
    require(controls['decisions']==digest(decisions) and decisions['chapter']==report['chapter']
            and decisions['review']==report['review'], 'stale sheet')
    sectors = index(decisions['sectors'], 'id')
    frames = [assess(sectors[s['sector']],s) for s in controls['sheets']]
    walks = []
    for sid,sector in sectors.items():
        for w in sector['walks']:
            if w['status']=='written':
                found, = [x for x in report['approaches'] if x['sector']==sid and x['parking']==w['parking']]
                require(found['name']==w['start'] and not w['navigation'] and not w['geometry'], 'changed walk')
                walks.append(found)
            else:
                walks.append(dict(sector=sid, name=w['start'], written='review', navigation=False,
                                  reason=w['reason']))
    require(len([w for w in walks if w.get('id')])==len(report['approaches']), 'missing start')
    lines = index(report['rows'],'source')
    variants = []
    for alt in report['variants']:
        parent = lines[alt['parent']]
        variants.append(dict(alt, parentOwner=parent['id'] if parent['action']=='retain' else None,
                             action='review', reason='No automatic line or number for a variant'))
    return dict(chapter=report['chapter'], reviewOnly=True, sheets=frames, walks=walks, variants=variants,
                registration=digest(controls), reconciliation=digest(report), navigation=False, complete=False)


if __name__=='__main__':
    root, = sys.argv[1:]
    print(encode(evidence(*(read(root,k) for k in ('decisions','reconciliation','controls')))).decode())
