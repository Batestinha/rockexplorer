const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import { evidenceLabel, sectionLabel, sectionStatus, walkEvidence } from '../src/walk-evidence.ts'
import { approachMode } from '../src/access.ts'

const en = english => english
const pt = (_, portuguese) => portuguese
const reviewed = (...tags) => ({ spatial: { evidenceIds: ['rockingest:walk:v1', ...tags] } })

test('section status is independent of route scope, withholding and evidence basis', () => {
  const parent = reviewed('scope:PARTIAL','access:WITHHELD','shared:a','reverse:a','reverse:b2')
  const { tags, status } = walkEvidence(parent)
  assert.equal(sectionStatus(en,status),'Directions withheld')
  assert.equal(sectionLabel(en,tags,'a',reviewed('access:UNKNOWN','basis:documented')),
    'Shared section · Reversed order · Documented · Access unknown')
  assert.equal(sectionLabel(pt,tags,'a',reviewed('access:CLOSED','basis:inferred')),
    'Troço partilhado · Ordem inversa · Inferido · Encerrado')
  assert.equal(sectionLabel(en,tags,'b',reviewed('access:OPEN','basis:field-verified')),
    'Field verified · Reported open')
  assert.equal(sectionLabel(pt,tags,'b',reviewed('access:UNKNOWN','basis:documented')),
    'Documentado · Acesso desconhecido')
  assert.equal(sectionStatus(pt,'WITHHELD'),'Indicações omitidas')
  assert.equal(sectionStatus(pt,'OPEN'),'Indicado como aberto')
})

test('missing, unreviewed and conflicting sections never borrow a passage or a basis', () => {
  assert.equal(sectionLabel(en,[],'b'),'Section unavailable')
  assert.equal(sectionLabel(pt,[],'b',{spatial:{evidenceIds:['access:OPEN']}}),'Troço indisponível')
  assert.equal(sectionLabel(en,[],'a',reviewed('access:CLOSED','access:OPEN','basis:documented','basis:inferred')),
    'Basis unknown · Access unknown')
  assert.equal(evidenceLabel(pt,'unsupported'),'Base desconhecida')
})

test('a current complete route and a partial trace cannot share navigation eligibility', () => {
  const complete = { ...reviewed('basis:field-verified','scope:COMPLETE','access:OPEN','start:TRAILHEAD','end:DESTINATION'),
    kind:'APPROACH',sectorId:'s',segmentIds:['a'] }
  const route = {legs:[{instruction:'FOLLOW',metres:999}]}
  assert.equal(approachMode(complete,route),'mapped')
  const partial = { ...complete, ...reviewed('basis:documented','scope:PARTIAL','access:WITHHELD','start:GAP','end:GAP') }
  assert.equal(approachMode(partial,route),'partial')
})
