import type {Item} from './records'

// Reviewed administrative coverage for guide regions without a map point.
// Keys are canonical climbing region IDs. Never join on a translated name,
// use a subdivision's label point as a climb position, or create a parent.
// Subdivisions follow the same NUTS 2024 edition as administrative-areas.
// https://ec.europa.eu/eurostat/web/nuts/maps
const coverage = new Map([
  // Norte
  ['0e311095-7428-5b1b-98c7-682766edc59d','PT11'], // Norte · Santo Tirso
  ['2d5aa7f1-e5a9-5781-b982-f5e95b921f43','PT11'], // Serra da Penha · Guimarães
  ['d4a621da-9762-528e-8c1e-6a9a57437533','PT11'], // Trás-os-Montes · Serra dos Passos
  // Algarve
  ['6bee6de9-a030-5c1f-a16e-474b209d7635','PT15'], // Algarve · Ingrina, Rocha da Pena, Sagres
  // Centro
  ['32916c30-6f8d-57f5-be92-28aed476c16c','PT19'], // Beira Baixa · Penha Garcia
  ['b754eb27-5b3f-5fc8-9110-39030e5054c8','PT19'], // Centro · Casmilo, Vale de Poios, Reguengo do Fetal
  ['f5a4f7b1-47cc-5530-a162-fa28c99a25f8','PT19'], // Serra da Estrela · Pedra do Urso, Covão da Ametade
  ['f346cf10-39c2-575e-82ba-3c4c80cd97f3','PT19'], // Vouzela · Penoita
  // Alentejo
  ['ff488c06-fc0d-5039-b08c-3827e0ff5486','PT1C'], // Alentejo · Escusa, Mito Alentejano
  // Oeste e Vale do Tejo
  ['3f6d0baf-f931-50a5-9c14-72b9945ae57d','PT1D'], // Oeste · Cabo Carvoeiro
  ['4eeb0c64-0a2d-5dce-a66a-e6deb0dbdd27','PT1D'], // Serra de Montejunto · Cadaval and Alenquer
])

export function guideRegions(items:readonly Pick<Item,'id'|'kind'|'geometry'|'details'>[]) {
  const identities = new Map<string,{country:string;region:string|null}>()
  for (const row of items) {
    for(const scope of row.details?.administrativeScopes??[]){
      const id=scope.recordId
      if(id)scope.members?.forEach((value,i)=>identities.set(memberKey(id,i),value))
    }
    const decision=row.details?.administrative
    if(decision){
      decision.members.forEach((value,i)=>identities.set(memberKey(decision.recordId??row.id,i),value))
      continue
    }
    if (row.kind !== 'REGION' || row.geometry?.type === 'Point') continue
    const code = coverage.get(row.id)
    if (code) identities.set(row.id,{country:'country:'+code.slice(0,2),region:'region:nuts:'+code})
  }
  return identities
}

// Rows can occur in several navigation branches. Never clone the underlying
// climbing record, allocate a cross-border branch by centroid, or add map points.
export function memberKey(id:string,index:number){return index===0?id:'administrative/'+index+'/'+id}
export function memberKeys(row:Pick<Item,'id'|'details'>,fallback=row.id){
  const decision=row.details?.administrative
  return decision?.members.map((_,i)=>memberKey(decision.recordId??row.id,i))??[fallback]
}

// A tree row is a path to matching records. Its direct classification stays
// separate from the coverage of those results, including reviewed unknowns.
export function browseScopes(row:Pick<Item,'id'|'details'>,fallback=row.id){
  return row.details?.administrativeScopes?.map(scope=>({
    scope,keys:scope.members?.map((_,i)=>memberKey(scope.recordId!,i))??[fallback]
  }))??[{scope:undefined,keys:memberKeys(row,fallback)}]
}

type Scopes=NonNullable<Item['details']['administrativeScopes']>
// Keep the hierarchy intact when expanding a cross-border result. Match on
// the decision and its request so a newer child cannot reuse stale coverage.
export function branchRow(row:Item,allowed:Scopes|undefined):Item|undefined{
  if(!allowed)return row
  const scopes=row.details.administrativeScopes
  const match=(id:string|null,request:string|null)=>allowed.some(s=>s.recordId===id&&s.request===request)
  if(!scopes){
    const direct=row.details.administrative
    return match(direct?.recordId??null,direct?.request??null)?row:undefined
  }
  const parts=scopes.filter(s=>match(s.recordId,s.request))
  if(!parts.length)return
  return {...row,hasChildren:parts.some(s=>s.descendants),details:{...row.details,
    administrativeScopes:parts,matches:parts.reduce((sum,s)=>sum+s.matches,0)}}
}
