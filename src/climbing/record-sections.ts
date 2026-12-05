import type {RecordViewV2} from './record-view.js';
import {isClimb} from './roped-model.js';
import {climbLinePendingReason} from './line-presentation.js';
import {sourceAssessmentPending} from './source-assessment-presentation.js';

/** The record panel's sections (user, 2026-11-20). Each kind has its own ordered list. A section appears only when it has
 * something to show, and the panel opens on the first one shown:
 * - climbs: Topo · Details · Sources
 * - rocks: Topos · Details · Sources
 * - sectors: Parking and Approach · Boulders/Cliffs · Details · Sources
 * - areas: Sectors · Details · Sources; regions: Areas · Details · Sources
 * - gyms, parkings, approaches, path segments, scouting areas: Details · Sources
 * The History tab is gone (the opening history moved into a route's Details) and Overview became Details. */
export const RECORD_SECTION_KEYS=['climbing','access','places','details','sources'] as const;
export type RecordSection=typeof RECORD_SECTION_KEYS[number];
/** Keys of earlier releases, still found in saved links and app state. */
export type LegacyRecordSection='overview'|'history'|'media';
export type RecordSectionItem={key:RecordSection;label:string};
/** Sections an application fills with its own content (RockDB's community block, Rockdev's editors): such a section is shown
 * even when the shared record has nothing for it. */
export type RecordSectionOptions={filled?:Iterable<RecordSection>|undefined};

const ROCKS=new Set(['BOULDER','CLIFF']);
const CONTAINERS=new Set(['REGION','AREA','PLACE']);
const PLACE_CHILD_KINDS=new Set(['REGION','AREA','SECTOR','SEARCH_AREA','BOULDER','CLIFF','CLIMBING_FACILITY','PLACE']);
const ORDER:Record<'climb'|'rock'|'sector'|'container'|'other',readonly RecordSection[]>={
  climb:['climbing','details','sources'],rock:['climbing','details','sources'],
  sector:['access','places','details','sources'],container:['places','details','sources'],other:['details','sources'],
};

function shape(kind:string):keyof typeof ORDER{
  return isClimb(kind)?'climb':ROCKS.has(kind)?'rock':kind==='SECTOR'?'sector':CONTAINERS.has(kind)?'container':'other';
}
/** Topos and photos, not the guide's printed area maps (those belong to the approach). */
export function recordTopos(view:RecordViewV2){return view.media.filter(m=>m.kind!=='SOURCE_MAP');}
export function recordSourceMaps(view:RecordViewV2){return view.record.media.filter(m=>m.kind==='SOURCE_MAP');}
export function recordChildPlaces(view:RecordViewV2){return view.children.filter(c=>PLACE_CHILD_KINDS.has(c.kind));}
export function recordChildClimbs(view:RecordViewV2){return view.children.filter(c=>isClimb(c.kind));}

/** What the Details section shows, so a record with nothing recorded does not get an empty section. */
export function recordHasDetails(view:RecordViewV2){
  const r=view.record,information=r.information as Record<string,unknown[]|undefined>|undefined;
  return Boolean(r.description)||r.characteristics.length>0||Boolean(information&&Object.values(information).some(v=>Array.isArray(v)&&v.length))||
    Boolean(r.ratings)||Boolean(r.roped||r.route||r.pitch||r.cliff||r.facility)||Boolean(r.parentOmission)||Boolean(r.climb?.locationHint)||
    Boolean(climbLinePendingReason(r.climb))||sourceAssessmentPending(r,view.ancestors).length>0||
    (!isClimb(r.kind)&&r.spatial.point!==null)||r.kind==='PARKING'||r.kind==='APPROACH'||Boolean(view.walks?.[r.id]);
}
function hasSources(view:RecordViewV2){
  const r=view.record;
  return r.sources.length>0||view.credits.length>0||(r.discoveryOrigins?.length??0)>0||view.possibleDuplicates.length>0||
    view.unresolvedSourceFields.length>0||(r.verification?.unverified.length??0)>0||Boolean(r.container||r.approachClassification)||
    view.media.some(m=>m.preparation)||Boolean(r.climb?.locationHint);
}
function has(view:RecordViewV2,key:RecordSection):boolean{
  const kind=view.record.kind;
  switch(key){
    // A climb's topo(s); a rock's topos, then its climbs not on a topo yet.
    case 'climbing':return recordTopos(view).length>0||Boolean(climbLinePendingReason(view.record.climb))||
      (ROCKS.has(kind)&&recordChildClimbs(view).length>0);
    case 'access':return sourceAssessmentPending(view.record).some(p=>p.element==='container_maps')||view.access.length>0||recordSourceMaps(view).length>0||Boolean(view.walks?.[view.record.id]);
    case 'places':return recordChildPlaces(view).length>0||(kind==='SECTOR'&&recordChildClimbs(view).length>0);
    case 'details':return recordHasDetails(view);
    case 'sources':return hasSources(view);
  }
}

const CHILD_LABELS:Record<string,string>={BOULDER:'Boulders',CLIFF:'Cliffs',SECTOR:'Sectors',AREA:'Areas',REGION:'Regions'};
function placesLabel(view:RecordViewV2){
  const kinds=new Set(recordChildPlaces(view).map(c=>c.kind));
  if(kinds.size===1){const label=CHILD_LABELS[[...kinds][0]!];if(label)return label;}
  if(kinds.size===2&&kinds.has('BOULDER')&&kinds.has('CLIFF'))return 'Boulders and cliffs';
  return 'Places inside';
}
/** English labels; the panel translates them. */
export function recordSectionLabel(view:RecordViewV2,key:RecordSection):string{
  const kind=view.record.kind;
  switch(key){
    // A rock with no topo yet lists its climbs under the climbs' own name.
    // (An editor filling an empty rock's section, to add its first topo, sees "Topos".)
    case 'climbing':{
      const media=recordTopos(view);
      if(media.some(m=>m.documentaryPhoto))return media.every(m=>m.documentaryPhoto)?'Photos':'Topos and photos';
      return isClimb(kind)?'Topo':media.length||!recordChildClimbs(view).length?'Topos':kind==='CLIFF'?'Routes':'Problems';
    }
    case 'access':return 'Parking and Approach';
    case 'places':return placesLabel(view);
    case 'details':return 'Details';
    case 'sources':return 'Sources';
  }
}
/** The sections this record shows, in order. With nothing to show anywhere, Details stays so the panel can say what is
 * not recorded. */
export function recordSections(view:RecordViewV2,options:RecordSectionOptions={}):RecordSectionItem[]{
  const filled=new Set(options.filled??[]);
  const keys=ORDER[shape(view.record.kind)].filter(key=>filled.has(key)||has(view,key));
  return (keys.length?keys:['details' as const]).map(key=>({key,label:recordSectionLabel(view,key)}));
}
export function defaultRecordSection(view:RecordViewV2,options:RecordSectionOptions={}):RecordSection{
  return recordSections(view,options)[0]!.key;
}
/** A requested section, from a link, a remembered tab or an app control, as this record shows it. "media" was the earlier
 * name of the topo section; "overview", "history" and anything this record does not show open its first section. */
export function normalizeRecordSection(key:string|null|undefined,view:RecordViewV2,options:RecordSectionOptions={}):RecordSection{
  const wanted=key==='media'?'climbing':key,sections=recordSections(view,options);
  return sections.find(s=>s.key===wanted)?.key??sections[0]!.key;
}
