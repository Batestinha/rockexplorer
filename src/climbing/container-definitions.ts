/** Canonical climbing containers are membership-derived geography.
 *
 * Rocks carry observed/estimated positions. Containers do not need another
 * coordinate: sectors enclose their positioned rocks, areas their sectors, and
 * regions their areas. Source maps describe membership and remain evidence;
 * a source-supplied pin or polygon cannot replace the current child geometry.
 */
export const CONTAINER_DEFINITIONS = {
  SECTOR: {children: ['BOULDER', 'CLIFF'], parent: 'AREA', geometry: 'CHILDREN'},
  AREA: {children: ['SECTOR'], parent: 'REGION', geometry: 'CHILDREN'},
  REGION: {children: ['AREA'], parent: null, geometry: 'CHILDREN'},
} as const;
export type ContainerKind = keyof typeof CONTAINER_DEFINITIONS;
export const isContainerKind = (kind: string): kind is ContainerKind => Object.hasOwn(CONTAINER_DEFINITIONS, kind);
export const isPositionedRockKind = (kind: string) => CONTAINER_DEFINITIONS.SECTOR.children.some(child => child === kind);

/** New imports must supply the connected physical branch. Historical source
 * observations remain readable while their missing locations/parents recover.
 * The original evidence must support the rock point; a container pin or a
 * textual hint alone cannot supply it. No container coordinate is required. */
export function assertPositionedRockHierarchy(records:readonly {
  id:string;kind:string;parentId:string|null;
  spatial:{point:unknown;precision:string;evidenceIds:readonly string[]};
}[]){
  const byId=new Map(records.map(record=>[record.id,record]));
  for(const record of records){
    const physical=isPositionedRockKind(record.kind);
    if(!physical&&!isContainerKind(record.kind))continue;
    if(physical&&(!record.spatial.point||record.spatial.precision==='UNKNOWN'||!record.spatial.evidenceIds.length))
      throw Error('rock_position_required:'+record.id);
    const kind=record.kind as ContainerKind;
    const parentKind=physical?'SECTOR':CONTAINER_DEFINITIONS[kind].parent;
    if(parentKind){
      if(!record.parentId||byId.get(record.parentId)?.kind!==parentKind)throw Error('container_parent_required:'+record.id+':'+parentKind);
    }else if(record.parentId!==null)throw Error('region_parent_forbidden:'+record.id);
    if(isContainerKind(record.kind)&&!records.some(child=>child.parentId===record.id&&
      (CONTAINER_DEFINITIONS[kind].children as readonly string[]).includes(child.kind)))throw Error('container_child_required:'+record.id);
  }
}
