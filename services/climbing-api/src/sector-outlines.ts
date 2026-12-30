import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {PointSchema,FootprintSchema,type ClimbingRecord,type Visibility} from '../../../dist/climbing/model.js';
import {canonicalValue,type RecordState} from '../../../dist/climbing/record-state.js';

import {isContainerKind,isPositionedRockKind} from '../../../dist/climbing/container-definitions.js';

type OutlineRow={id:string;point:unknown;footprint:unknown};

// Retained for the source import policy, never used to publish borders.
export const ROUGH_POSITION_METRES=100;
export const PROVISIONAL_REACH_METRES=60;
type OutlineEntry={key:string;rows:Promise<OutlineRow[]>};
const fingerprints=new WeakMap<object,Map<string,{sequence:string;key:string}>>();
const outlineCache=new WeakMap<object,Map<string,OutlineEntry>>();

/** Include deliberate clearing on an otherwise empty branch. */
export function outlinesMayChange(current:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>):boolean{
  const input=(s:RecordState|undefined)=>{
    if(!s)return null;
    const r=s.record;
    if(!isContainerKind(r.kind)&&!isPositionedRockKind(r.kind))return null;
    return [r.kind,r.parentId,r.stage==='ARCHIVED',r.visibility,r.review??null,r.spatial,s.corrections.spatial??null];
  };
  for(const [id,next] of changed)if(canonicalValue(input(current.get(id)))!==canonicalValue(input(next)))return true;
  return false;
}

/** Record, inside the writer's transaction, that displayed outlines may have moved. */
export async function markOutlinesDirty(db:Pick<PoolClient,'query'>,mutationId:string){
  await db.query('INSERT INTO climbing.outline_dirty(mutation_id) VALUES($1)',[mutationId]);
}

export async function sectorOutlines(db:Pick<PoolClient,'query'>,records:readonly ClimbingRecord[],
  visibilities:readonly Visibility[],includeArchived:OutlineMembers=false,cacheOwner:object=db):Promise<ClimbingRecord[]>{
  const containers=records.filter(r=>isContainerKind(r.kind));
  if(!containers.length)return [...records];
  if(containers.length>50_000)throw Error('Place outlines exceed their input bound');
  // A place in use has one outline everywhere. The editor also sees archived places, but what was archived
  // never stretches or cuts a place in use, so those keep the outline every other reader gets; only a place
  // whose every member was archived takes its outline from them, so the editor can still find it.
  // Pending review is the opposite: the editor's live outline includes pending members, and the viewer outline does not.
  const active=await outlineShapes(db,visibilities,false,cacheOwner);
  const wantPending=includeArchived===true||includeArchived==='pending';
  const pending=wantPending?await outlineShapes(db,visibilities,'pending',cacheOwner):active;
  const editor=includeArchived===true?await outlineShapes(db,visibilities,true,cacheOwner):active;
  return records.map(record=>{
    // A physical position never inherits a container label.
    if(record.rock)return record;
    const shape=record.stage==='ARCHIVED'?editor.get(record.id):(wantPending?pending.get(record.id):undefined)??active.get(record.id)??editor.get(record.id);
    if(isContainerKind(record.kind)){
      if(record.spatial.evidenceIds.includes('rockingest:cartography:v1')){
        // Only the label of a footprint-only decision needs a representative point.
        return !record.spatial.point&&record.spatial.footprint&&shape?
          {...record,spatial:{...record.spatial,point:structuredClone(shape.point)}}:record;
      }
      const {measurement,...spatial}=record.spatial,drawn=shape&&measurement?.method==='MANUAL'&&record.spatial.footprint;
      return {...record,spatial:{...spatial,point:shape?structuredClone(shape.point):null,
        footprint:shape&&'footprint' in shape?structuredClone(shape.footprint):null,
        precision:shape?'APPROXIMATE':'UNKNOWN',horizontalUncertaintyMetres:null,...(drawn?{measurement}:{})}};
    }
    return record;
  });
}
/** The displayed outline of every container,  for one
 * audience, computed from the records as they stand (no cache). */
type OutlineMembers=boolean|'pending';
function outlineMembers(includeArchived:OutlineMembers){
  return includeArchived==='pending'?'editor_outline_ids':includeArchived?'editor_readable_ids':'readable_ids';
}
/** The frozen all-audience snapshot alone is insufficient proof of public
 * display. Keep a separately attested public outline through member changes.
 * A decision on the container itself always wins, including explicit absence.
 * Never promote unreviewed record geometry or generate a new polygon. */
export const publicOutlineScope='legacy:published-public-v1';
export const legacyOutlineScope='legacy:before-editorial-geometry-v1';
export const branchInputs=(readable:ReturnType<typeof outlineMembers>)=>`WITH RECURSIVE visible AS MATERIALIZED (
  SELECT id,state->'record' r,state#>'{corrections,spatial}' correction
  FROM climbing.records WHERE state#>>'{record,kind}' IN ('REGION','AREA','SECTOR','BOULDER','CLIFF')
    AND id IN (SELECT id FROM climbing.${readable}($1::text[]))
), ${branchMembership}`;
export const branchMembership=`places AS (
  SELECT id,r,r->>'parentId' parent,
    (correction#>>'{measurement,method}'='MANUAL'
      OR correction->'evidenceIds' ? 'rockingest:cartography:v1') IS TRUE decided
  FROM visible WHERE r->>'kind' IN ('REGION','AREA','SECTOR')
), members AS (
  SELECT id,r->>'parentId' parent,r#>'{spatial,point}' point FROM visible
    WHERE r->>'kind' IN ('BOULDER','CLIFF') AND r#>>'{spatial,point}' IS NOT NULL
  UNION ALL
  SELECT id,parent,r#>'{spatial,point}' FROM places WHERE decided AND r#>>'{spatial,point}' IS NOT NULL
), ancestry AS (
  SELECT id,parent,point,1 depth FROM members
  UNION ALL SELECT a.id,p.parent,a.point,a.depth+1 FROM ancestry a JOIN places p ON p.id=a.parent
    WHERE a.depth<35 AND NOT p.decided
), branches AS (
  SELECT parent,encode(sha256(convert_to(jsonb_agg(jsonb_build_array(id,point) ORDER BY id)::text,'UTF8')),'hex') fingerprint,
    (array_agg(point ORDER BY depth,id))[1] anchor
  FROM ancestry GROUP BY parent
)`;

async function computeOutlineRows(db:Pick<PoolClient,'query'>,visibilities:readonly Visibility[],includeArchived:OutlineMembers){
  const rows=await db.query<OutlineRow>(`${branchInputs(outlineMembers(includeArchived))},
    selected AS (
      SELECT p.id,CASE WHEN p.decided THEN p.r#>'{spatial,point}' ELSE coalesce(s.point,b.anchor) END point,
        CASE WHEN p.decided THEN p.r#>'{spatial,footprint}' ELSE s.footprint END footprint
      FROM places p LEFT JOIN branches b ON b.parent=p.id
      LEFT JOIN climbing.outline_shapes published ON published.scope='${publicOutlineScope}'
        AND published.record_id=p.id AND p.r->>'visibility'='PUBLIC' AND p.r->>'stage'<>'ARCHIVED'
      LEFT JOIN climbing.outline_shapes s ON s.scope=$2 AND s.record_id=p.id
        AND (s.shape_sha256=b.fingerprint OR (s.shape_sha256=published.shape_sha256
          AND s.footprint=published.footprint AND s.point IS NOT DISTINCT FROM published.point))
    )
    SELECT id,coalesce(nullif(point,'null'), ST_AsGeoJSON(ST_PointOnSurface(
      ST_GeomFromGeoJSON(nullif(footprint,'null'))),17)::jsonb) point,nullif(footprint,'null') footprint
    FROM selected WHERE nullif(point,'null') IS NOT NULL OR nullif(footprint,'null') IS NOT NULL`,
    [visibilities,legacyOutlineScope]);
  return rows.rows;
}

const roundCoordinates=(value:unknown):unknown=>typeof value==='number'?Math.round(value*1e7)/1e7
  :Array.isArray(value)?value.map(roundCoordinates)
  :value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,roundCoordinates(v)])):value;

/** Shapes closer than this (about 1 cm) are the same shape. Assembling the shared boundary network re-nodes an
 * unchanged outline when a neighbour moves: extra vertices on the same edges and ~1e-9 degree float noise. */
export const OUTLINE_TOLERANCE_DEGREES=1e-7;
export type DisplayedShape={point:unknown;footprint:unknown;sha256:string};

/** Every displayed shape for one audience, as published: a container's outline and label point,  with a hash of it rounded to 1e-7 degrees. Equal hashes are the same
 * shape; different hashes may still be within OUTLINE_TOLERANCE_DEGREES of each other. */
export async function displayedShapes(db:Pick<PoolClient,'query'>,visibilities:readonly Visibility[],includeArchived=false){
  const rows=await computeOutlineRows(db,visibilities,includeArchived);
  return new Map<string,DisplayedShape>(rows.map(row=>[row.id,{point:row.point,footprint:row.footprint,sha256:createHash('sha256').update(canonicalValue({
    kind:row.footprint===null?'drawn-point':'outline',point:roundCoordinates(row.point),footprint:roundCoordinates(row.footprint)})).digest('hex')}]));
}

async function outlineShapes(db:Pick<PoolClient,'query'>,visibilities:readonly Visibility[],includeArchived:OutlineMembers,cacheOwner:object){
  const readable=outlineMembers(includeArchived),scope=JSON.stringify([[...visibilities].sort(),includeArchived]);
  // Cache only display inputs. Source delivery receipts and unrelated metadata
  // must not make every pan/detail request rebuild the same complete geometry.
  // The fingerprint reads every container and boulder (about 165 ms of database time). Every record change writes a
  // change row, so it can only differ when the change sequence has moved: compute it once per sequence and scope.
  const memo=fingerprints.get(cacheOwner)??new Map<string,{sequence:string;key:string}>();fingerprints.set(cacheOwner,memo);
  const fingerprint=async()=>{
    const sequence=(await db.query<{sequence:string}>('SELECT coalesce(max(sequence),0)::text sequence FROM climbing.changes')).rows[0]!.sequence;
    const known=memo.get(scope);if(known?.sequence===sequence)return known.key;
    const key=await fullFingerprint();memo.set(scope,{sequence,key});return key;};
  const fullFingerprint=async()=>(await db.query<{key:string}>(`WITH visible AS(
    SELECT id,state->'record' r,state#>'{corrections,spatial}' correction FROM climbing.records WHERE id IN(SELECT id FROM climbing.${readable}($1::text[]))
  ) SELECT md5(coalesce(jsonb_agg(jsonb_build_array(id,r->'kind',r->'parentId',r ? 'rock',
    r->'spatial',correction) ORDER BY id)::text,'[]')) key
    FROM visible WHERE r->>'kind' IN('SECTOR','AREA','REGION','BOULDER','CLIFF')`,[visibilities])).rows[0]!.key;
  const key=await fingerprint(),cache=outlineCache.get(cacheOwner)??new Map<string,OutlineEntry>();outlineCache.set(cacheOwner,cache);
  let entry=cache.get(scope);
  if(entry?.key!==key){
    const compute=()=>computeOutlineRows(db,visibilities,includeArchived);
    const installed={key,rows:Promise.resolve([] as OutlineRow[])};
    installed.rows=(async()=>{
      try{
        const rows=await compute();
        if(await fingerprint()!==key&&cache.get(scope)===installed)cache.delete(scope);
        return rows;
      }catch(error){if(cache.get(scope)===installed)cache.delete(scope);throw error;}
    })();
    entry=installed;cache.set(scope,entry);
    if(cache.size>16)cache.delete(cache.keys().next().value!);
  }
  const rows=await entry.rows;
  return new Map(rows.map(row=>[row.id,row.footprint===null?{point:PointSchema.parse(row.point)}
    :{point:PointSchema.parse(row.point),footprint:FootprintSchema.parse(row.footprint)}]));
}
