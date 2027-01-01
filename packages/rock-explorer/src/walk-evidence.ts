import type { AccessRecord } from './access'
import type { Translate } from './records'

// Only the owner's walking projection carries these tags. Conflicting or
// absent tags cannot establish a basis, passage status or connection.
export function walkEvidence(record?: AccessRecord) {
  const tags = record?.spatial?.evidenceIds ?? []
  if (!tags.includes('rockingest:walk:v1')) return
  const value = (key: string) => {
    const matches = tags.filter(tag => tag.startsWith(key + ':'))
    return matches.length === 1 ? matches[0]!.slice(key.length + 1) : undefined
  }
  return { basis: value('basis'), status: value('access'), start: value('start'), end: value('end'), tags }
}

export function evidenceLabel(t: Translate, basis?: string) {
  if (basis === 'documented') return t('Documented','Documentado')
  if (basis === 'field-verified') return t('Field verified','Verificado no local')
  if (basis === 'inferred') return t('Inferred','Inferido')
  return t('Basis unknown','Base desconhecida')
}

export function sectionStatus(t: Translate, status?: string) {
  if (status === 'CLOSED') return t('Closed','Encerrado')
  if (status === 'OPEN') return t('Reported open','Indicado como aberto')
  if (status === 'WITHHELD') return t('Directions withheld','Indicações omitidas')
  return t('Access unknown','Acesso desconhecido')
}

export function sectionLabel(t: Translate, tags: string[], id: string, record?: AccessRecord) {
  const evidence = walkEvidence(record)
  return [
    tags.includes('shared:' + id) && t('Shared section','Troço partilhado'),
    tags.includes('reverse:' + id) && t('Reversed order','Ordem inversa'),
    evidence ? evidenceLabel(t, evidence.basis) : t('Section unavailable','Troço indisponível'),
    evidence && sectionStatus(t, evidence.status)
  ].filter(Boolean).join(' · ')
}
