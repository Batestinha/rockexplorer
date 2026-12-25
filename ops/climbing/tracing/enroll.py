"""Freeze the per-image owner bindings. No access to the producer or provider store."""
import json
import sys
import hashlib
from collections import defaultdict
from pathlib import Path
from uuid import UUID


def digest(obj):
    return hashlib.sha256(json.dumps(obj,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()


def group(rows):
    groups=defaultdict(list)
    for row in rows:
        groups[row['sha']].append(row)
    for sha,group in sorted(groups.items()):
        x=group[0]
        ids=x['members']
        if not ids or len(ids)>256 or len(set(ids))!=len(ids) or any(
                y[k]!=x[k] for y in group for k in ('provider','asset','members','published')):
            yield dict(sha=sha,state='conflicting references')
            continue
        if x['published']:
            yield dict(sha=sha,state='existing publication')
            continue
        record={y['holder']:y for y in group}
        if len(record)!=len(group) or set(record)!=set(ids) or len({y['parent'] for y in group})!=1:
            yield dict(sha=sha,state='check associations')
            continue
        if any(y['kind'] not in ('PROBLEM','ROUTE','PITCH') for y in group):
            yield dict(sha=sha,state='check type')
            continue
        expected=[dict(id=i,kind=record[i]['kind'],name=record[i]['name'],label=record[i]['label'],
                       revision=record[i]['revision']) for i in ids]
        params=dict(contract='rockexplorer.trace-input.v1',photo=sha,asset=str(UUID(x['asset'])),
                    provider=x['provider'],parent=x['parent'],climbs=expected)
        yield dict(sha=sha,state='ready',key=digest(params),input=params)


if __name__=='__main__':
    source,dest=map(Path,sys.argv[1:])
    with source.open() as stream:
        head=json.loads(next(stream))
        items=list(group(json.loads(line) for line in stream))
    dest.write_text(json.dumps(dict(**head,items=items),ensure_ascii=False))
    from collections import Counter
    print(head,Counter(x['state'] for x in items))
