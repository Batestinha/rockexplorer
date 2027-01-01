import type { ExploreToolPage } from '@rock/contract'

/**
 * What can be done to the selected record without leaving Explore. Every entry opens a tool over the same map and
 * record; the list follows the record's kind and the user's effective RockDev grants, never the URL.
 */
export interface ToolAction {
  id: 'edit' | 'boundary' | 'child' | 'reposition' | 'photograph' | 'climb' | 'photos' | 'draw' | 'geometry' | 'searched' | 'complete' | 'bust' | 'terrain'
  page: ExploreToolPage
  changes: Record<string, string | null>
  label: [english: string, portuguese: string]
}
export interface ActionSubject {
  id: string
  kind: string
  parentId?: string | null | undefined
  lifecycle?: string | undefined
  /** The boulder or cliff a climb is on, when the catalog knows it. */
  rockId?: string | null | undefined
  parentKind?: string | undefined
  /** Whether the record has a place on the map. The owner lets anyone who may add boulders give a boulder its first
   *  position; moving one that already has a position is a curator's step (`positionPermissions`). Unknown counts as placed. */
  positioned?: boolean | undefined
}

const containers = ['REGION', 'AREA', 'SECTOR']
const rocks = ['BOULDER', 'CLIFF']
const climbs = ['PROBLEM', 'ROUTE', 'PITCH']
const closed = ['BUSTED', 'ARCHIVED']

/** `working` says the person works in RockDev at all: it opens the tools that only read, such as terrain. */
export function contextualActions(item: ActionSubject, granted: (action: string) => boolean, working = false): ToolAction[] {
  const { id, kind } = item
  const at = { selected: id, at: null, draw: null, lead: null }
  const actions: ToolAction[] = []
  const add = (action: ToolAction['id'], page: ExploreToolPage, label: ToolAction['label'], changes: Record<string, string | null> = {}) =>
    actions.push({ id: action, page, label, changes: { ...at, ...changes } })
  const curate = granted('rockdev.curate'), create = granted('rockdev.location.create')
  if (containers.includes(kind)) {
    if (curate) add('edit', 'edit', ['Edit', 'Editar'])
    // No boundary to draw: the border of a region, an area or a sector is what its members cover (user, 2027-01-01).
    if (create) add('child', 'add', kind === 'SECTOR' ? ['Add place here', 'Adicionar local aqui'] : ['Add inside', 'Adicionar dentro'])
  } else if (rocks.includes(kind)) {
    if (curate) add('edit', 'edit', ['Edit', 'Editar'])
    if (granted('rockdev.topo.draw')) add('draw', 'draw', ['Draw topo', 'Desenhar croqui'])
    if (kind === 'BOULDER' && (granted('rockdev.photo.add') || granted('rockdev.topo.draw'))) add('photograph', 'photos', ['Photograph', 'Fotografar'])
    if (create) add('climb', 'add', kind === 'BOULDER' ? ['Add problem', 'Adicionar problema'] : ['Add route', 'Adicionar via'])
    if (curate || (kind === 'BOULDER' && item.positioned === false && granted('rockdev.boulder.add'))) add('reposition', 'position', ['Reposition', 'Reposicionar'])
    // Reading the ground needs no grant beyond working in RockDev: it changes nothing.
    if (working) add('terrain', 'terrain', ['Terrain', 'Terreno'])
  } else if (climbs.includes(kind)) {
    if (curate) add('edit', 'edit', ['Edit', 'Editar'])
    const rock = item.rockId ?? (rocks.includes(item.parentKind ?? '') ? item.parentId : null)
    if (granted('rockdev.topo.draw') && kind !== 'PITCH') add('draw', 'draw', ['Draw', 'Desenhar'])
    if (rock && (granted('rockdev.photo.add') || granted('rockdev.topo.draw')))
      add('photos', 'photos', ['Attach photographs', 'Associar fotografias'], { selected: rock })
    if (kind === 'ROUTE' && create) add('child', 'add', ['Add pitch', 'Adicionar largo'])
  } else if (kind === 'APPROACH') {
    if (curate) add('geometry', 'paths', ['Edit path', 'Editar trilho'])
  } else if (kind === 'SEARCH_AREA') {
    const open = !closed.includes(item.lifecycle ?? '')
    if (open && create) add('searched', 'area', ['Mark searched ground', 'Marcar terreno percorrido'], { draw: 'searched' })
    if (curate) add('boundary', 'area', ['Edit boundary', 'Editar limite'], { draw: 'boundary' })
    if (open && granted('rockdev.location.transition')) {
      add('complete', 'area', ['Complete', 'Concluir'], { draw: 'complete' })
      add('bust', 'area', ['Bust', 'Sem interesse'], { draw: 'bust' })
    }
  } else if (kind === 'PARKING' && curate) add('edit', 'edit', ['Edit', 'Editar'])
  return actions
}
