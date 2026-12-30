import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {type ClimbingRecord,type Visibility} from '../../../dist/climbing/model.js';
import {canonicalValue,type RecordState} from '../../../dist/climbing/record-state.js';

import {isContainerKind,isPositionedRockKind} from '../../../dist/climbing/container-definitions.js';

type OutlineRow={id:string;point:unknown;footprint:unknown};

// Retained for the source import policy, never used to publish borders.
export const ROUGH_POSITION_METRES=100;
export const PROVISIONAL_REACH_METRES=60;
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

/** Render only owner decisions. The audience-filtered graph supplies camera
 * bounds and display anchors separately. Never let a cached shape or label
 * manufacture record geography, even when the member fingerprint still fits.
 * Inputs have already passed the store's visibility and archive checks. */
export async function sectorOutlines(_db:Pick<PoolClient,'query'>,records:readonly ClimbingRecord[],
  _visibilities:readonly Visibility[],_includeArchived:OutlineMembers=false,_cacheOwner?:object):Promise<ClimbingRecord[]>{
  return records.map(record=>{
    if(!isContainerKind(record.kind))return record;
    const s=record.spatial;
    if(s.measurement?.method==='MANUAL'||s.evidenceIds.includes('rockingest:cartography:v1'))return record;
    // Keep source evidence and all candidate coordinates in canonical history.
    // A provider location by itself has never authorised a public container pin.
    const {measurement:_,...spatial}=s;
    return {...record,spatial:{...spatial,point:null,footprint:null,precision:'UNKNOWN' as const,horizontalUncertaintyMetres:null}};
  });
}

/** Historical dependency fingerprints drive the existing replica invalidation
 * protocol. Keep these snapshots and scopes intact across the read cutover.
 * They are not the public record, marker, offline shape or navigation target. */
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

/** Compatibility snapshot for change tracking only. */
export async function displayedShapes(db:Pick<PoolClient,'query'>,visibilities:readonly Visibility[],includeArchived=false){
  const rows=await computeOutlineRows(db,visibilities,includeArchived);
  return new Map<string,DisplayedShape>(rows.map(row=>[row.id,{point:row.point,footprint:row.footprint,sha256:createHash('sha256').update(canonicalValue({
    kind:row.footprint===null?'drawn-point':'outline',point:roundCoordinates(row.point),footprint:roundCoordinates(row.footprint)})).digest('hex')}]));
}
