"""Bind the owner review query and read-only adapter in a staged site copy."""
import ast
import json
from pathlib import Path


def bind(root):
    importer = (root / 'ops/guide-revision.mjs').read_text()
    sql = importer.split('export const reviewSQL=`', 1)[1].split('`', 1)[0]
    assert 'audit.blocked' in sql and '${' not in sql
    python = root / 'project.py'
    lines = python.read_text().splitlines(keepends=True)
    index, = [i for i, line in enumerate(lines) if line.startswith('review_sql=')]
    lines[index] = 'review_sql=' + json.dumps(sql) + '\n'
    ast.parse(''.join(lines))
    js = root / 'ops/project.mjs'
    code = js.read_text()
    assert code.count('evidenceMap,reviewEvidence}') == 1
    code = code.replace('evidenceMap,reviewEvidence}', 'evidenceMap,inspectReview as inspectTarget}')
    start = code.index('  const targets=inspectReview.map(')
    end = code.index('  console.log(JSON.stringify({readOnly:true,targets}))', start)
    assert code[start:end].count('reviewEvidence(') == 1
    code = code[:start] + (
        '  const targets=inspectReview.map(ref=>\n'
        '    inspectTarget(graph,ref,sectorId,original,origins.get(ref.id),core))\n'
    ) + code[end:]
    js.write_text(code)
    python.write_text(''.join(lines))


if __name__ == '__main__':
    bind(Path.cwd())
