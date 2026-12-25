import {accessParentId,type ClimbingRecord,type RecordPatch} from './model.js';
import {PlaceCommandSchema,type PlaceCommand} from './place-command.js';
import {CoreConflict,editRecord,observeRecord,resolveRecordState,type RecordState} from './record-state.js';
import {isContainerKind,isPositionedRockKind} from './container-definitions.js';
import {mapAreaCoversPoint} from '../map/coverage.js';
import {applyExploration} from './search-area-exploration.js';

/** A container boundary a person drew (GEOMETRY command), as opposed to a retained source or legacy polygon. */
export function isDrawnBoundary(spatial:ClimbingRecord['spatial']|undefined):spatial is ClimbingRecord['spatial']&{footprint:NonNullable<ClimbingRecord['spatial']['footprint']>}{
  return Boolean(spatial?.footprint&&spatial.measurement?.method==='MANUAL');
}
/** Names of the located boulders and cliffs below a container that a drawn outline would leave outside. */
function locatedRocksOutside(containerId:string,footprint:NonNullable<ClimbingRecord['spatial']['footprint']>,records:ReadonlyMap<string,RecordState>){
  const outside:string[]=[];
  for(const {record} of records.values()){
    if(!isPositionedRockKind(record.kind)||!record.spatial.point||record.stage==='ARCHIVED')continue;
    let parent=record.parentId,depth=0,member=false;
    while(parent&&depth++<8){if(parent===containerId){member=true;break;}parent=records.get(parent)?.record.parentId??null;}
    if(member&&!mapAreaCoversPoint(footprint,record.spatial.point.coordinates))outside.push(record.name||record.id);
  }
  return outside.sort();
}
/** No adapter supplies derived geometry, observations or current field values.
 * An advanced/busted physical stage is a retained human development decision;
 * an area stage alone never asserts that its whole display polygon is evidence. */
export function applyPlaceCommand(state:RecordState,raw:PlaceCommand,context:{mutationId:string;actorId:string;
  recordedAt:number;evidenceId:string;records:ReadonlyMap<string,RecordState>;radiusFootprint?:ClimbingRecord['spatial']['footprint']}):RecordState{
  const command=PlaceCommandSchema.parse(raw),record=state.record;
  if(command.id!==record.id)throw new CoreConflict('REVISION_CONFLICT','The saved identity changed; refresh its canonical record');
  if(command.expectedRevision!==record.revision)throw new CoreConflict('REVISION_CONFLICT','The record changed; compare the saved edit with its current revision');
  const physical=isPositionedRockKind(record.kind);
  const edit=(patch:RecordPatch)=>editRecord(state,{mutationId:context.mutationId,expectedRevision:command.expectedRevision,patch,reset:[]});
  if(command.operation==='SEARCH_AREA_EXPLORATION')return applyExploration(state,command.action,context);
  if(command.operation==='POSITION'){
    if(!physical)throw new CoreConflict('DELIVERY_CONFLICT','A physical position belongs to a boulder or cliff');
    if(command.observedAt&&Date.parse(command.observedAt)>context.recordedAt+30_000)
      throw new CoreConflict('DELIVERY_CONFLICT','The observation time is in the future');
    return edit({spatial:{...record.spatial,point:command.position,horizontalUncertaintyMetres:command.horizontalUncertaintyMetres,
      precision:command.horizontalUncertaintyMetres===null?'UNKNOWN':command.horizontalUncertaintyMetres<=10?'PRECISE':'APPROXIMATE',
      evidenceIds:[],measurement:{method:command.method,observedAt:command.observedAt}}});
  }
  if(command.operation==='STAGE'){
    if(command.stage==='BUSTED'&&record.kind!=='SEARCH_AREA')throw new CoreConflict('DELIVERY_CONFLICT','Only a search area or opportunity can be busted; archive this place instead');
    if(record.searchArea?.consumption&&command.stage!=='ARCHIVED')throw new CoreConflict('DELIVERY_CONFLICT',record.searchArea.consumption.outcome==='BUSTED'?'A busted search area stays busted':'This search area was closed by its first find; reopen it first');
    if(physical&&command.stage==='DEVELOPMENT_ADVANCED')return observeRecord(state,{
      mutationId:context.mutationId,expectedRevision:command.expectedRevision,observation:{origin:'DEVELOPMENT',
        presence:command.stage==='DEVELOPMENT_ADVANCED'?'PRESENT':'ABSENT',position:record.spatial.point,
        horizontalUncertaintyMetres:record.spatial.point?record.spatial.horizontalUncertaintyMetres:null,containingArea:null,
        observedAt:command.observedAt??new Date(context.recordedAt).toISOString(),stage:command.stage}},
      context.actorId,context.recordedAt,context.evidenceId);
    return edit({stage:command.stage,...(record.kind==='SEARCH_AREA'&&command.stage==='BUSTED'?{searchArea:{...record.searchArea,target:record.searchArea?.target??'BOULDER',consumption:{outcome:'BUSTED' as const,mutationId:context.mutationId,consumedAt:new Date(context.recordedAt).toISOString()}}}:{})});
  }
  if(command.operation==='GEOMETRY'){
    if(isContainerKind(record.kind)){
      // A person may draw a container's boundary in Explore. It is a correction laid over the outline the children give,
      // never evidence of where rock is: it must still enclose every located rock of the container, and clearing it
      // returns the membership-derived outline.
      if(!command.footprint){
        if(command.point)throw new CoreConflict('DELIVERY_CONFLICT','A container boundary is an outline; a point alone cannot place it');
        if(!isDrawnBoundary(state.corrections.spatial))throw new CoreConflict('DELIVERY_CONFLICT','This boundary already follows its children');
        // Not an ordinary reset: an owner-generated container has no source value to restore, only its children's outline,
        // which the outline reconciler supplies again after this commit.
        const {spatial:_drawn,...corrections}=state.corrections;
        const empty={point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN' as const,evidenceIds:[]};
        const next:RecordState={...state,record:{...record,spatial:state.derivations?.spatial??empty},corrections};
        return {...next,record:{...resolveRecordState(next),revision:record.revision+1}};
      }
      const outside=locatedRocksOutside(record.id,command.footprint,context.records);
      if(outside.length)throw new CoreConflict('DELIVERY_CONFLICT','The boundary must enclose the located rocks of this place: '+
        outside.slice(0,5).join(', ')+(outside.length>5?` and ${outside.length-5} more`:''));
      if(command.point&&!mapAreaCoversPoint(command.footprint,command.point.coordinates))
        throw new CoreConflict('DELIVERY_CONFLICT','The label point must lie inside the drawn boundary');
      // The manual measurement is what marks this correction as a drawn boundary. Older container corrections carry
      // none: they stay retained evidence and never shape the displayed outline.
      return edit({spatial:{point:command.point,footprint:command.footprint,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[],
        measurement:{method:'MANUAL',observedAt:new Date(context.recordedAt).toISOString()}}});
    }
    if(!['SEARCH_AREA','PLACE','PARKING'].includes(record.kind))
      throw new CoreConflict('DELIVERY_CONFLICT','This kind does not have an editable display boundary');
    return edit({spatial:{point:command.point,footprint:command.footprint,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]}});
  }
  if(command.operation==='SEARCH_AREA_RADIUS'){
    if(record.kind!=='SEARCH_AREA'||!context.radiusFootprint)throw new CoreConflict('DELIVERY_CONFLICT','A search radius needs a checked circular search area');
    return edit({spatial:{...record.spatial,footprint:context.radiusFootprint}});
  }
  if(command.parentId){const parent=context.records.get(command.parentId)?.record;
    if(!parent||parent.revision!==command.expectedParentRevision||['ARCHIVED','BUSTED'].includes(parent.stage))
      throw new CoreConflict('REVISION_CONFLICT','The selected parent changed or is unavailable');
  }else if(command.expectedParentRevision!==null)throw new CoreConflict('DELIVERY_CONFLICT','A parent revision needs a parent');
  const grouped=['REGION','AREA','SECTOR','BOULDER'].includes(record.kind);
  if(command.membership==='AUTOMATIC'&&(!grouped||command.parentId!==null))
    throw new CoreConflict('DELIVERY_CONFLICT','Automatic membership lets the owner choose a grouped parent');
  if(physical&&command.membership==='EXPLICIT'&&!command.parentId)
    throw new CoreConflict('DELIVERY_CONFLICT','A boulder needs a sector');
  if(physical&&command.parentId&&context.records.get(command.parentId)?.record.kind!=='SECTOR')
    throw new CoreConflict('DELIVERY_CONFLICT','A boulder needs a sector');
  // Access records lead to a sector and live beside it. Reparenting one onto a
  // sector changes which sector it serves; its parent becomes that sector's area
  // or region. Reparenting onto an area or region only moves it.
  const target=command.parentId?context.records.get(command.parentId)?.record:undefined;
  if(record.kind==='APPROACH'&&!target)throw new CoreConflict('DELIVERY_CONFLICT','An approach needs its owning sector');
  const access=(record.kind==='APPROACH'||record.kind==='PARKING')&&target?.kind==='SECTOR';
  const next=edit(access?{parentId:accessParentId(target!.id,id=>context.records.get(id)?.record,record.kind as 'APPROACH'|'PARKING'),
    ...(record.kind==='APPROACH'?{sectorId:target!.id}:{sectorIds:[...new Set([...record.sectorIds,target!.id])].sort()})}:{parentId:command.parentId});
  if(grouped){
    const grouping={membership:command.membership,nameComponents:record.grouping?.nameComponents??[]};
    next.record={...next.record,grouping};next.corrections={...next.corrections,grouping};
    if(command.membership==='AUTOMATIC'){delete next.corrections.parentId;
      next.derivations={...next.derivations,parentId:null};}
  }
  return next;
}
