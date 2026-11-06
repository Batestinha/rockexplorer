import type {PoolClient} from 'pg';
import {PointSchema,PolygonSchema,type ClimbingRecord,type Visibility} from '../../../dist/climbing/model.js';
import {canonicalValue,type RecordState} from '../../../dist/climbing/record-state.js';

/** A moved/withdrawn/new member changes its sector's presentation even when a
 * retained authored polygon stays the same. Emit the normal revision/feed event
 * so saved maps and offline consumers invalidate that derived outline. */
export function invalidateSectorOutlines(current:ReadonlyMap<string,RecordState>,changed:Map<string,RecordState>):void{
  const after=new Map([...current,...changed]),affected=new Set<string>();
  const ancestors=(record:ClimbingRecord|undefined,graph:ReadonlyMap<string,RecordState>)=>{
    let parent=record?.parentId;const seen=new Set<string>();
    while(parent&&!seen.has(parent)){seen.add(parent);const state=graph.get(parent);
      if(!state||state.record.kind!=='SECTOR')break;affected.add(parent);parent=state.record.parentId;}
  };
  for(const [id,next] of changed){
    const previous=current.get(id)?.record,record=next.record;
    const relevant=(r:ClimbingRecord|undefined)=>r&&['BOULDER','LOW_CLIFF','SECTOR'].includes(r.kind);
    if(!relevant(record)&&!relevant(previous))continue;
    if(record.kind!=='SECTOR'&&previous?.kind!=='SECTOR'&&!record.spatial.point&&!previous?.spatial.point)continue;
    const signature=(r:ClimbingRecord|undefined)=>r&&[r.kind,r.parentId,r.stage==='ARCHIVED',r.visibility,
      r.kind==='BOULDER'||r.kind==='LOW_CLIFF'?r.spatial.point:null];
    if(canonicalValue(signature(previous))===canonicalValue(signature(record)))continue;
    ancestors(previous,current);ancestors(record,after);
  }
  for(const id of affected)if(!changed.has(id)){
    const before=current.get(id)!;changed.set(id,{...before,record:{...before.record,revision:before.record.revision+1}});
  }
}

/** A source polygon is retained evidence, not permission to draw a member
 * outside its sector. Resolve the displayed outline from the current authorized
 * membership. Hidden coordinates must never enlarge an audience's outline.
 * Physical positions, uncertainty, source claims and training evidence stay intact.
 */
export async function sectorOutlines(db:Pick<PoolClient,'query'>,records:readonly ClimbingRecord[],
  visibilities:readonly Visibility[],includeArchived=false):Promise<ClimbingRecord[]>{
  const sectors=records.filter(r=>r.kind==='SECTOR');if(!sectors.length)return [...records];
  const input=JSON.stringify(sectors.map(r=>({id:r.id,point:r.spatial.point,footprint:r.spatial.footprint})));
  if(Buffer.byteLength(input)>32*1024*1024)throw Error('Sector outlines exceed their input bound');
  const rows=(await db.query<{id:string;point:unknown;footprint:unknown}>(`WITH RECURSIVE
    visible AS MATERIALIZED (
      SELECT id,state->'record' r FROM climbing.records
      WHERE id IN(SELECT id FROM climbing.${includeArchived?'editor_readable_ids':'readable_ids'}($2::text[]))
    ), ancestry AS (
      SELECT id member,r->>'parentId' parent,ST_SetSRID(ST_GeomFromGeoJSON(r->'spatial'->'point'),4326) point,1 depth
      FROM visible WHERE r->>'kind' IN('BOULDER','LOW_CLIFF') AND r->'spatial'->'point'<>'null'::jsonb
      UNION ALL SELECT a.member,p.r->>'parentId',a.point,a.depth+1
      FROM ancestry a JOIN visible p ON p.id=a.parent WHERE p.r->>'kind'='SECTOR' AND a.depth<35
    ), wanted AS (
      SELECT id,ST_SetSRID(ST_GeomFromGeoJSON(point),4326) label,
        ST_SetSRID(ST_GeomFromGeoJSON(footprint),4326) original
      FROM jsonb_to_recordset($1::jsonb) x(id text,point jsonb,footprint jsonb)
    ), members AS (
      SELECT w.id,w.label,w.original,ST_Collect(a.point ORDER BY a.member) points
      FROM wanted w JOIN ancestry a ON a.parent=w.id GROUP BY w.id,w.label,w.original
    ), combined AS (
      SELECT *,CASE WHEN original IS NULL THEN points ELSE ST_Collect(original,points) END all_geometry FROM members
    ), normalized AS (
      SELECT *,ST_XMax(Box3D(all_geometry))-ST_XMin(Box3D(all_geometry))>180 shifted FROM combined
    ), checked AS (
      SELECT *,CASE WHEN shifted THEN ST_ShiftLongitude(original) ELSE original END boundary,
        CASE WHEN shifted THEN ST_ShiftLongitude(points) ELSE points END positions,
        CASE WHEN shifted THEN ST_ShiftLongitude(all_geometry) ELSE all_geometry END geometry FROM normalized
    ), expanded AS (
      SELECT *,CASE WHEN boundary IS NOT NULL AND ST_Covers(boundary,positions) THEN boundary
        ELSE ST_Buffer(ST_ConvexHull(geometry)::geography,25)::geometry END outline FROM checked
    ), local AS (
      SELECT *,CASE WHEN ST_XMax(Box3D(outline))-ST_XMin(Box3D(outline))>180
        THEN ST_ShiftLongitude(outline) ELSE outline END footprint FROM expanded
    ), labels AS (
      SELECT id,footprint,CASE WHEN label IS NOT NULL AND ST_Covers(footprint,
        CASE WHEN shifted THEN ST_ShiftLongitude(label) ELSE label END)
        THEN CASE WHEN shifted THEN ST_ShiftLongitude(label) ELSE label END ELSE ST_PointOnSurface(footprint) END point
      FROM local
    ) SELECT id,ST_AsGeoJSON(CASE WHEN ST_X(point)>180 THEN ST_ShiftLongitude(point) ELSE point END,15)::jsonb point,
      ST_AsGeoJSON(CASE WHEN ST_XMax(Box3D(footprint))>180 THEN ST_ShiftLongitude(footprint) ELSE footprint END,15)::jsonb footprint
      FROM labels`,[input,visibilities])).rows;
  const byId=new Map(rows.map(row=>[row.id,{point:PointSchema.parse(row.point),footprint:PolygonSchema.parse(row.footprint)}]));
  return records.map(record=>{const shape=byId.get(record.id);return shape?{...record,spatial:{...record.spatial,...shape}}:record;});
}
