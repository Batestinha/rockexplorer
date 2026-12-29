"""Bind the reviewed owner SQL to the site's private offline projection.
Run during staging only. No DB connection or service identity is needed.
"""
import ast
import re
import sys
from pathlib import Path


def project(source, owner):
    def sql(name):
        statement, = re.findall(r'export const '+name+r'=`([^`]+)`', owner)
        assert '${' not in statement and statement.count('$1') == 1
        return repr(statement)

    # Keep the existing source, revision, public visibility and preview-only
    # checks. Never return the private state used for write eligibility.
    anchor = "    with Path('projection.json').open('xb') as f:f.write(encode(dict(status=rows,readOnly=True)))"
    assert source.count(anchor)==1
    if "target['protectionEvents'].append(event)" not in source:
        source = source.replace(anchor, """    sql="""+sql('protectionSQL')+"""
    by_id={r['id']:r for r in rows}
    for r in rows:r['protectionEvents']=[]
    for event in query("SELECT coalesce(json_agg(e ORDER BY e.record_id,e.revision,e.field),'[]') FROM ("+sql.replace('$1','ARRAY['+ids+']')+") e"):
        target=by_id[event.pop('record_id')]
        check(event.pop('head')==target['revision'],'Changed protection history')
        target['protectionEvents'].append(event)
"""+anchor)

    start = source.index("if any(p.get('plan',{}).get('subject')=='hierarchy'")
    pos = source.index('    if ids:\n        sql=', start)
    sector = source.find("    sector=p['plan']['sectorId']", start, pos)
    if sector >= 0:
        assert 'if literal(sector) in ids:' in source[sector:pos]
        pos = sector
    end = source.index('\n        for row in query(', pos)
    assert 'climbing.changes' in source[pos:end] and 'withdrawn' in source[pos:end]
    out = source[:pos]+"""    sector=p['plan']['sectorId']
    if literal(sector) in ids:
        ids.remove(literal(sector))
        sql="""+sql('sectorProofSQL')+"""
        history[sector]=query("SELECT coalesce(json_agg(h ORDER BY h.revision),'[]') FROM ("+sql.replace('$1','ARRAY['+literal(sector)+']')+") h")
    if p['plan']['context'].get('withdrawal'):
        check(len(p['edits'])==1 and len(ids)==1,'Use one withdrawn climb')
        ids.extend([literal(sector),literal(p['edits'][0]['value']['from']['id'])])
    if ids:
        sql="""+sql('withdrawalSQL')+source[end:]
    ast.parse(out)
    return out


if __name__ == '__main__':
    source, owner, destination = map(Path, sys.argv[1:])
    result = project(source.read_text(), owner.read_text())
    with destination.open('x') as out:
        out.write(result)
