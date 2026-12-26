import {isClimb} from '../../../dist/climbing/roped-model.js';
import type {ClimbingPermission} from '@topomare/climbing-authorization';
import type {ClimbingRecord} from '../../../dist/climbing/model.js';
import {CoreConflict,canonicalValue,type Edit} from '../../../dist/climbing/record-state.js';
import type {PlaceCommand} from '../../../dist/climbing/place-command.js';

const immutableEvidence=new Set(['sources','generated','establishment','grouping','access','gradeConversion','discoveryOrigins','searchArea']);
/** Core-owned semantics select the existing Platform permission. An editor
 * transport cannot turn a position edit into a publication or provenance edit. */
export function createPermissions(record:ClimbingRecord):ClimbingPermission[]{
  if(record.searchArea?.consumption||record.discoveryOrigins?.length||record.sources.length||record.establishment.length||record.media.length||record.generated||record.presentation||record.grouping||record.access||record.gradeConversion)
    throw new CoreConflict('DELIVERY_CONFLICT','Source and media evidence use their verified intake; field evidence uses an observation');
  const permissions:ClimbingPermission[]=[record.kind==='REGION'?'rockdev.admin':
    isClimb(record.kind)?'rockdev.topo.draw':['BOULDER'].includes(record.kind)?'rockdev.boulder.add':'rockdev.location.create'];
  if(record.stage!=='DEVELOPMENT_STARTED')permissions.push('rockdev.location.transition');
  return permissions;
}
export function editPermissions(before:ClimbingRecord,edit:Pick<Edit,'patch'|'reset'>):ClimbingPermission[]{
  const fields=[...new Set([...Object.keys(edit.patch),...edit.reset])];
  if(before.searchArea?.consumption&&fields.includes('stage')&&edit.patch.stage!=='ARCHIVED')throw new CoreConflict('DELIVERY_CONFLICT','A consumed search area cannot be reopened by a stage edit');
  if(fields.some(field=>immutableEvidence.has(field)))
    throw new CoreConflict('DELIVERY_CONFLICT','Retained provenance cannot be rewritten through an ordinary edit');
  if(fields.includes('media'))throw new CoreConflict('DELIVERY_CONFLICT','Media changes require a verified provider receipt');
  if(fields.includes('presentation')){
    const prior=before.presentation,next=edit.patch.presentation;
    if(!prior||!next||edit.reset.includes('presentation')||
      canonicalValue({...prior,mediaOrder:[]})!==canonicalValue({...next,mediaOrder:[]})||
      next.mediaOrder.some(id=>!before.media.some(media=>media.id===id&&media.status!=='ARCHIVED')))
      throw new CoreConflict('DELIVERY_CONFLICT','Drawing metadata requires a verified provider receipt');
  }
  return [...new Set(fields.flatMap((field):ClimbingPermission[]=>field==='stage'?['rockdev.location.transition']:
    field==='spatial'&&['BOULDER'].includes(before.kind)?positionPermissions(before,edit.patch.spatial?.point):['rockdev.curate']))];
}
export function positionPermissions(before:ClimbingRecord,point:ClimbingRecord['spatial']['point']|undefined):ClimbingPermission[]{
  return ['rockdev.boulder.add',...(before.spatial.point&&canonicalValue(before.spatial.point)!==canonicalValue(point)?['rockdev.curate' as const]:[])];
}
export function placeCommandPermissions(before:ClimbingRecord,command:PlaceCommand):ClimbingPermission[]{
  return command.operation==='POSITION'?positionPermissions(before,command.position):
    command.operation==='STAGE'?['rockdev.location.transition']:command.operation==='SEARCH_AREA_RADIUS'?['rockdev.location.create']:
    // Recording searched ground is a contribution; closing and reopening an area is a transition.
    command.operation==='SEARCH_AREA_EXPLORATION'?[['COMPLETE','REOPEN'].includes(command.action.type)?'rockdev.location.transition':'rockdev.location.create']:['rockdev.curate'];
}
