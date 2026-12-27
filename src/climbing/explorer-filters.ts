import {ROCK_TYPE_LEAVES} from "../map/rock-types.js"
/** Shared by the authorized index, saved areas and the filter dialog. A comma-separated
 * choice is OR within a field except for required traits. Different fields must match the same record. */
export const choices = {
  quality: ['1','2','3','RATED','UNRATED'],
  landing: ['1','2','3'],
  angle: ['SLAB','VERTICAL','OVERHANG','ROOF'],
  holds: ['CRIMP','EDGE','SLOPER','POCKET','JUG','PINCH','CRACK','HUECO'],
  movement: ['COMPRESSION','DYNAMIC','POWERFUL','TECHNICAL','BALANCE','ENDURANCE','MANTLE','LAYBACK','JAMMING'],
  traits: ['SIT_START','TRAVERSE','HIGHBALL','MORPHO','TIDE_DEPENDENT'],
  rock: ROCK_TYPE_LEAVES.map(leaf => leaf.id),
} as const
export type Facet = keyof typeof choices
export const facets = Object.keys(choices) as Facet[]
export function validChoice(key: Facet, text: string) {
  const values = text.split(',')
  return (key !== 'quality' && key !== 'landing' || values.length === 1) &&
    values.length === new Set(values).size && values.every(value => (choices[key] as readonly string[]).includes(value))
}

interface Value {
  stars?: number
  outOf?: number
  observations?: {types?: string[]; position?: string}[]
  rockTypeIds?: string[]
}
interface Facts {
  ratings?: {quality?: {value: number | null; status: string; baseline?: Value | null}}
  characteristics?: {key: string; value: Value}[]
}
const characteristic = (facts: Facts | undefined, key: string) =>
  facts?.characteristics?.find(c => c.key === key)?.value

/** A withdrawn community rating must stay withdrawn. Never infer a scale from a star count. */
export function qualityOf(facts?: Facts) {
  const rating = facts?.ratings?.quality
  if (rating) return rating.value != null ? {stars: rating.value, outOf: 3}
    : rating.status === 'UNSCALED' ? rating.baseline ?? undefined : undefined
  return characteristic(facts, 'QUALITY')
}
export function qualityRank(facts?: Facts) {
  const value = qualityOf(facts)
  return value?.stars != null && value.outOf ? value.stars * 3 / value.outOf : undefined
}

type Row = {kind: string; details?: Facts | undefined; path?: readonly {id:string; kind:string}[] | undefined}
const types = {angle:'WALL_ANGLE', holds:'HOLD_TYPES', movement:'MOVEMENT_STYLE'}
export function facetMatcher(query: Partial<Record<Facet,string | undefined>>, lookup: (id:string) => Row | undefined) {
  const selected = facets.flatMap(key => query[key] ? [{key, values: query[key]!.split(',')}] : [])
  if (!selected.length) return () => true
  return (row: Row) => {
    if (!['PROBLEM','ROUTE','PITCH'].includes(row.kind)) return false
    const facts = row.details
    return selected.every(({key,values}) => {
      if (key === 'quality') {
        const rated = qualityOf(facts)?.stars != null
        return values[0] === 'RATED' ? rated : values[0] === 'UNRATED' ? !rated :
          (qualityRank(facts) ?? -1) >= Number(values[0])
      }
      if (key === 'landing') return (characteristic(facts,'LANDING')?.stars ?? 0) >= Number(values[0])
      if (key === 'traits') return values.every(name => !!characteristic(facts,name) ||
        name === 'SIT_START' && characteristic(facts,'START_POSITION')?.observations?.some(o => o.position === 'SIT'))
      if (key === 'rock') {
        // Match the nearest stated geology on this path. Never borrow another climb's characteristics.
        let rock = characteristic(facts,'ROCK_TYPE')
        for (const part of [...(row.path ?? [])].reverse()) {
          if (rock) break
          if (['BOULDER','CLIFF','SECTOR','AREA'].includes(part.kind))
            rock = characteristic(lookup(part.id)?.details,'ROCK_TYPE')
        }
        return values.some(type => rock?.rockTypeIds?.includes(type))
      }
      return characteristic(facts,types[key])?.observations?.some(o => o.types?.some(type => values.includes(type))) ?? false
    })
  }
}

/** After comparable scores, keep the guide's ordering for unscaled stars. Unrated climbs come last. */
export function qualityOrder(facts?: Facts) {
  const scale = qualityRank(facts)
  if (scale != null) return scale
  const stars = qualityOf(facts)?.stars
  return stars == null ? -2 : -1 + stars / 11
}
