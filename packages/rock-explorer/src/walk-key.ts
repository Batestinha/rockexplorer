import type { AccessRecord } from './access'
import type { Item, Translate } from './records'

type Journey = NonNullable<Item['details']['journey']>

// Describe the selected line, never individual legs. A documented line can
// have unknown passage conditions and a field check does not grant access.
export function traceCaption(t: Translate, j: Journey, item: Item) {
  const record = item.view?.record as AccessRecord | undefined
  const tags = record?.kind === 'APPROACH' && record.id === item.id ? record.spatial?.evidenceIds : undefined
  const basis = tags?.includes('rockingest:walk:v1') ? tags.filter(tag => tag.startsWith('basis:')) : []
  const line = basis.length !== 1 ? t('Reference only','Apenas para consulta') :
    basis[0] === 'basis:documented' ? t('Documented line','Traçado documentado') :
    basis[0] === 'basis:field-verified' ? t('Line checked in the field','Traçado verificado no local') :
    basis[0] === 'basis:inferred' ? t('Inferred line','Traçado inferido') : t('Reference only','Apenas para consulta')
  const start = j.start === 'GAP', end = j.end === 'GAP'
  const coverage = start && end ? t('Gaps at both ends','Faltam os troços inicial e final') :
    start ? t('Gap at the start','Falta o troço inicial') : end ? t('Gap before destination','Falta o troço final') :
    j.scope === 'PARTIAL' ? t('Partial coverage','Cobertura parcial') :
    j.scope === 'COMPLETE' ? t('Complete coverage','Cobertura completa') : t('Coverage unknown','Cobertura desconhecida')
  const access = j.status === 'CLOSED' ? t('Closed','Encerrado') :
    j.status === 'OPEN' ? t('Reported open','Indicado como aberto') :
    j.status === 'UNKNOWN' ? t('Access unknown','Acesso desconhecido') : null
  const warning = j.blocked || j.status === 'WITHHELD' || j.status === 'CLOSED'
    ? t('Directions withheld','Indicações omitidas') : t('Not for navigation','Não usar para navegação')
  return [line, coverage, access, warning].filter(Boolean).join(' · ')
}
