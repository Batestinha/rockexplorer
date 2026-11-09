/** What a place from a guidebook source is called, where it is and what it belongs to.
 * RockDB and Rockdev read the same reviewed facts, so they must reach the same answer:
 * both use this rule. RockDB aggregates in SQL, so each rule is stated beside its SQL form,
 * and RockDB's integration test holds the two to the same results. */

export interface SourceSubjectFact {sequence:number;subjectKind:string;field:string;value:unknown;operation?:string}
export interface SourceSubjectPlace {
  subjectKind:string|undefined;name:string;description:string;grade:string|null;parentId:string|null;
  /** The mark the guide prints for the subject, such as a problem's number ("1", "2'"); null when it prints none. */
  label:string|null;
  position:{type:'Point';coordinates:[number,number]}|null;positionUncertaintyMetres:number|null;positionSequence:number|null;
  /** The position is only the sketch's arrangement around a known anchor, so its scale and direction are guesses. */
  positionSketch:boolean;
  /** How far off the position may be: a printed coordinate counts as exact, a position that states nothing as unknown. */
  positionMetres:number|null;
  /** The polygon a source gives for the subject, or the extent stated with its position. */
  footprint:unknown|null;
}

// A parking or area reference is never where a boulder or climb itself is.
const CONTAINERS=['region','area','sector','crag','wall','place'];
const UNKNOWN_METRES=1e9;
const record=(value:unknown):Record<string,any>=>value&&typeof value==='object'?value as Record<string,any>:{};

/** The exact one wins, whichever fact arrived last. A printed coordinate is exact even when it states no error. */
function effectiveMetres(value:Record<string,any>){
  const stated=record(value.positionalUncertainty).horizontalMetres;
  return typeof stated==='number'?stated:record(value.raw).basis==='printed_coordinates'?0:UNKNOWN_METRES;
}
function geometryType(value:Record<string,any>){return record(record(value.normalized).geometry).type;}
export const SKETCH_WARNING='sketch_arrangement_only';
/** A position the producer marks as the sketch's arrangement only, or one too rough to say where in a place something is. */
export function sketchOnly(value:Record<string,any>){
  const warnings=record(value.normalization).warnings;
  return Array.isArray(warnings)&&warnings.includes(SKETCH_WARNING)||effectiveMetres(value)>SKETCH_METRES;
}
export const SKETCH_METRES=100;
/** The producer's recipe for positions worked out from a sketch: a boulder's own marker may be placed that way,
 * but a container's position and extent calculated from its boulders are not evidence of where the container is.
 * The owner works a container's marker and outline out from its members itself, so they never outlive them. */
export const CALCULATED_RECIPE='source-sketch-georeference-v1';
/** The containers whose calculated positions are derived from their boulders. A landmark (place) or parking
 * marked on a sketch is placed like a boulder: its own mark, not a derivation from members. */
const DERIVED_CONTAINERS=['region','area','sector','crag','wall'];
export function calculatedContainerPosition(subjectKind:string|undefined,value:Record<string,any>){
  return DERIVED_CONTAINERS.includes(subjectKind??'')&&record(value.normalization).recipeVersion===CALCULATED_RECIPE;
}

export function sourceSubjectPlace(facts:readonly SourceSubjectFact[]):SourceSubjectPlace{
  const active=facts.filter(fact=>(fact.operation??'upsert')==='upsert').sort((a,b)=>b.sequence-a.sequence);
  const subjectKind=active[0]?.subjectKind.toLowerCase();
  const text=(field:string)=>{const value=active.find(fact=>fact.field===field&&typeof fact.value==='string')?.value as string|undefined;return value?.trim()||null;};
  const label=text('source_label');
  const kindName=subjectKind?subjectKind.charAt(0).toUpperCase()+subjectKind.slice(1):'Place';
  const name=text('name')||text('source_name')||(label?`${kindName} ${label}`:`Unnamed ${subjectKind??'place'}`);
  const spatial=active.filter(fact=>fact.field==='spatial_observation').map(fact=>({fact,value:record(fact.value)}))
    .filter(({value})=>!calculatedContainerPosition(subjectKind,value));
  const container=CONTAINERS.includes(subjectKind??'');
  // A coordinate printed on a place's sheet that the source does not tie to anything in particular still says where
  // the place is: it anchors a container when nothing more specific does.
  const anchorOnly=(value:Record<string,unknown>)=>container&&value.role==='unknown'&&record(value.raw).basis==='printed_coordinates';
  const position=spatial.filter(({value})=>geometryType(value)==='Point'&&(value.role==='subject_position'||container&&value.role==='area_reference'||subjectKind==='parking'&&value.role==='parking'||anchorOnly(value)))
    .sort((a,b)=>Number(b.value.role==='subject_position')-Number(a.value.role==='subject_position')
      ||Number(anchorOnly(a.value))-Number(anchorOnly(b.value))
      ||effectiveMetres(a.value)-effectiveMetres(b.value)||b.fact.sequence-a.fact.sequence)[0];
  const boundary=spatial.find(({value})=>geometryType(value)==='Polygon'&&['boundary','subject_position'].includes(value.role));
  const stated=active.find(fact=>fact.field==='subject_relation'&&record(fact.value).relation==='parent'&&typeof record(fact.value).targetSourceSubjectId==='string');
  const parentId:string|null=stated?record(stated.value).targetSourceSubjectId
    :spatial.find(({value})=>typeof record(value.subject).parentSourceSubjectId==='string')?.value.subject.parentSourceSubjectId??null;
  const metres=position?record(position.value.positionalUncertainty).horizontalMetres:undefined;
  return {subjectKind,name,description:text('description')??text('notes')??'',grade:text('grade'),label,parentId,position:position?record(position.value.normalized).geometry:null,
    positionUncertaintyMetres:typeof metres==='number'?metres:null,positionSequence:position?.fact.sequence??null,
    positionSketch:position?sketchOnly(position.value):false,
    positionMetres:position?effectiveMetres(position.value):null,
    footprint:boundary?record(boundary.value.normalized).geometry:position?.value.extent??null};
}

const CONTAINERS_SQL=CONTAINERS.map(kind=>`'${kind}'`).join(',');
// coalesce: a fact without a normalization block must not vanish into SQL's unknown.
const NOT_CALCULATED_CONTAINER=`NOT (subject_kind IN(${DERIVED_CONTAINERS.map(kind=>`'${kind}'`).join(',')}) AND coalesce(fact#>>'{value,normalization,recipeVersion}','')='${CALCULATED_RECIPE}')`;
const POSITION_FILTER=`field='spatial_observation' AND ${NOT_CALCULATED_CONTAINER} AND fact#>>'{value,normalized,geometry,type}'='Point' AND (fact#>>'{value,role}'='subject_position' OR subject_kind IN(${CONTAINERS_SQL}) AND fact#>>'{value,role}'='area_reference' OR subject_kind IN(${CONTAINERS_SQL}) AND fact#>>'{value,role}'='unknown' AND fact#>>'{value,raw,basis}'='printed_coordinates' OR subject_kind='parking' AND fact#>>'{value,role}'='parking')`;
const POSITION_ORDER=`fact#>>'{value,role}'='subject_position' DESC,fact#>>'{value,role}'='unknown' ASC,coalesce((fact#>>'{value,positionalUncertainty,horizontalMetres}')::float8,CASE WHEN fact#>>'{value,raw,basis}'='printed_coordinates' THEN 0 ELSE ${UNKNOWN_METRES} END),sequence DESC`;
const text=(field:string)=>`nullif(btrim((array_agg(fact->>'value' ORDER BY sequence DESC) FILTER(WHERE field='${field}' AND jsonb_typeof(fact->'value')='string'))[1]),'')`;
const KIND=`(array_agg(subject_kind ORDER BY sequence DESC))[1]`;

/** Aggregate expressions over upserted facts of one subject, with columns subject_kind, field, fact and sequence. */
export const sourceSubjectSql={
  name:`coalesce(${text('name')},${text('source_name')},upper(left(${KIND},1))||substr(${KIND},2)||' '||${text('source_label')},'Unnamed '||${KIND})`,
  // Structured alternatives remain provenance, never JSON masquerading as a
  // description or grade. Each audience resolves its own current visible claims.
  description:`coalesce(${text('description')},${text('notes')},'')`,
  grade:text('grade'),
  label:text('source_label'),
  parentId:`coalesce((array_agg(fact#>>'{value,targetSourceSubjectId}' ORDER BY sequence DESC) FILTER(WHERE field='subject_relation' AND fact#>>'{value,relation}'='parent' AND fact#>>'{value,targetSourceSubjectId}' IS NOT NULL))[1],
    (array_agg(fact#>>'{value,subject,parentSourceSubjectId}' ORDER BY sequence DESC) FILTER(WHERE field='spatial_observation' AND fact#>>'{value,subject,parentSourceSubjectId}' IS NOT NULL))[1])`,
  position:`(array_agg(fact#>'{value,normalized,geometry}' ORDER BY ${POSITION_ORDER}) FILTER(WHERE ${POSITION_FILTER}))[1]`,
  positionSketch:`coalesce((array_agg(coalesce(fact#>'{value,normalization,warnings}','[]'::jsonb) ? '${SKETCH_WARNING}'
    OR coalesce((fact#>>'{value,positionalUncertainty,horizontalMetres}')::float8,CASE WHEN fact#>>'{value,raw,basis}'='printed_coordinates' THEN 0 ELSE ${UNKNOWN_METRES} END)>${SKETCH_METRES} ORDER BY ${POSITION_ORDER}) FILTER(WHERE ${POSITION_FILTER}))[1],false)`,
  footprint:`coalesce((array_agg(fact#>'{value,normalized,geometry}' ORDER BY sequence DESC) FILTER(WHERE field='spatial_observation' AND ${NOT_CALCULATED_CONTAINER} AND fact#>>'{value,normalized,geometry,type}'='Polygon' AND fact#>>'{value,role}' IN('boundary','subject_position')))[1],
    nullif((array_agg(fact#>'{value,extent}' ORDER BY ${POSITION_ORDER}) FILTER(WHERE ${POSITION_FILTER}))[1],'null'::jsonb))`,
};
