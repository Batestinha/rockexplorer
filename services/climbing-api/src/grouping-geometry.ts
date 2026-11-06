import type {PoolClient} from 'pg';
import {PointSchema,PolygonSchema,type ClimbingRecord} from '../../../dist/climbing/model.js';
import type {GroupEdge,GroupKind} from '../../../dist/climbing/grouping.js';
import type {GroupingGeometry} from './grouping.js';
import {CoreConflict} from '../../../dist/climbing/record-state.js';
import type {ParentMeasurement} from '../../../dist/climbing/parent-candidates.js';

type Shape=NonNullable<ClimbingRecord['spatial']['point']|ClimbingRecord['spatial']['footprint']>;
const shape=(record:ClimbingRecord):Shape=>{
  const value=['BOULDER','LOW_CLIFF'].includes(record.kind)?record.spatial.point:record.spatial.footprint??record.spatial.point;
  if(!value)throw Error('Grouping member has no geometry');return value;
};
type Bounds={south:number;north:number;longitude:number;span:number};
const boundedJson=(value:unknown)=>{const json=JSON.stringify(value);
  if(Buffer.byteLength(json)>32*1024*1024)throw Error('Grouping geometry exceeds its byte bound');return json;};
function bounds(geometry:Shape):Bounds{
  const points=geometry.type==='Point'?[geometry.coordinates]:geometry.type==='Polygon'?geometry.coordinates.flat():geometry.coordinates.flat(2),origin=points[0]![0];
  let west=Infinity,east=-Infinity,south=90,north=-90;
  for(const [longitude,latitude] of points){
    const unwrapped=origin+((longitude-origin+540)%360)-180;
    west=Math.min(west,unwrapped);east=Math.max(east,unwrapped);south=Math.min(south,latitude);north=Math.max(north,latitude);
  }
  // Large source boundaries take the conservative path. For local geodesic
  // polygon edges this angular allowance also covers their latitude bulge.
  const span=east-west,extra=geometry.type==='Point'?0:span/2;
  if(span>5||north-south>5)return {south:-90,north:90,longitude:0,span:360};
  return {south:Math.max(-90,south-extra),north:Math.min(90,north+extra),longitude:(west+east)/2,span};
}
function nearby(a:Bounds,b:Bounds,metres:number):boolean{
  const latitudeMargin=metres/110_000;
  if(a.south>b.north+latitudeMargin||b.south>a.north+latitudeMargin)return false;
  if(a.span>=180||b.span>=180)return true;
  const latitude=Math.min(90,Math.max(Math.abs(a.south),Math.abs(a.north),Math.abs(b.south),Math.abs(b.north))+latitudeMargin);
  const longitudeMargin=latitude>=89?360:latitudeMargin/Math.cos(latitude*Math.PI/180);
  const separation=Math.abs(((a.longitude-b.longitude+540)%360)-180);
  return separation<=(a.span+b.span)/2+longitudeMargin;
}

/** Geometry executes only in the owner's PostGIS database. Candidate bounding
 * boxes reduce work; WGS84 geography decides every accepted distance. */
export class PostgisGroupingGeometry implements GroupingGeometry{
  constructor(private readonly client:Pick<PoolClient,'query'>){}
  async parentMeasurements(records:readonly ClimbingRecord[],point:NonNullable<ClimbingRecord['spatial']['point']>):Promise<ParentMeasurement[]>{
    if(records.length>50_000)throw Error('Parent geometry exceeds its bound');
    if(!records.length)return [];
    const rows=(await this.client.query<{id:string;distance:number|null;footprint:boolean}>(`WITH members AS(
      SELECT id,geometry,footprint FROM jsonb_to_recordset($1::jsonb) member(id text,geometry jsonb,footprint boolean)
    ) SELECT id,footprint,CASE WHEN geometry IS NULL OR geometry='null'::jsonb THEN NULL
      ELSE ST_Distance(ST_SetSRID(ST_GeomFromGeoJSON(geometry),4326)::geography,
        ST_SetSRID(ST_GeomFromGeoJSON($2),4326)::geography) END distance FROM members`,
      [boundedJson(records.map(record=>({id:record.id,geometry:record.spatial.footprint??record.spatial.point,footprint:record.spatial.footprint!==null}))),boundedJson(point)])).rows;
    return rows.map(row=>({id:row.id,covers:row.footprint&&row.distance!==null&&Number(row.distance)===0,
      distanceMetres:row.distance===null?null:Number(row.distance)}));
  }
  async searchRadius(record:ClimbingRecord,metres:number,creating=false){
    if(record.kind!=='SEARCH_AREA'||!record.spatial.point||!creating&&!record.spatial.footprint)
      throw new CoreConflict('DELIVERY_CONFLICT','A search radius needs a located circular search area');
    if(!creating){
      const row=(await this.client.query(`WITH geometry AS(
        SELECT ST_SetSRID(ST_GeomFromGeoJSON($1),4326) point,ST_SetSRID(ST_GeomFromGeoJSON($2),4326) polygon
      ) SELECT ST_NumInteriorRings(polygon) holes,ST_NPoints(ST_ExteriorRing(polygon)) points,ST_Area(polygon::geography) area,
        (SELECT min(ST_Distance(point::geography,p.geom::geography)) FROM ST_DumpPoints(ST_ExteriorRing(polygon)) p) min,
        (SELECT max(ST_Distance(point::geography,p.geom::geography)) FROM ST_DumpPoints(ST_ExteriorRing(polygon)) p) max FROM geometry`,
        [boundedJson(record.spatial.point),boundedJson(record.spatial.footprint)])).rows[0];
      const min=Number(row?.min),max=Number(row?.max),area=Number(row?.area),circle=Math.PI*((min+max)/2)**2;
      if(!row||Number(row.holes)!==0||Number(row.points)<9||!(min>0)||max/min>1.35||area<circle*0.85||area>circle*1.15)
        throw new CoreConflict('DELIVERY_CONFLICT','This search area keeps its mapped outline');
    }
    const row=(await this.client.query('SELECT ST_AsGeoJSON(ST_Buffer(ST_SetSRID(ST_GeomFromGeoJSON($1),4326)::geography,$2::double precision)::geometry)::jsonb footprint',
      [boundedJson(record.spatial.point),metres])).rows[0];
    return PolygonSchema.parse(row.footprint);
  }
  async edges(records:readonly ClimbingRecord[],metres:number):Promise<GroupEdge[]>{
    if(records.length>10_000)throw Error('Grouping geometry exceeds its member bound');
    const geometries=records.map(record=>({id:record.id,geometry:shape(record)})),boxes=geometries.map(row=>bounds(row.geometry));
    const pairs:{a:string;b:string}[]=[];
    for(let a=0;a<records.length;a++)for(let b=a+1;b<records.length;b++)if(nearby(boxes[a]!,boxes[b]!,metres)){
      pairs.push({a:records[a]!.id,b:records[b]!.id});if(pairs.length>100_000)throw Error('Grouping geometry exceeds its pair bound');
    }
    if(!pairs.length)return [];
    const rows=(await this.client.query<GroupEdge>(`WITH members AS MATERIALIZED(
      SELECT id,ST_SetSRID(ST_GeomFromGeoJSON(geometry),4326)::geography location
      FROM jsonb_to_recordset($1::jsonb) member(id text,geometry jsonb)
    ),pairs AS(SELECT * FROM jsonb_to_recordset($2::jsonb) pair(a text,b text))
    SELECT a.id a,b.id b,ST_Distance(a.location,b.location) metres
    FROM pairs JOIN members a ON a.id=pairs.a JOIN members b ON b.id=pairs.b
    WHERE ST_DWithin(a.location,b.location,$3::double precision+0.000001)
    ORDER BY metres,a.id,b.id`,[boundedJson(geometries),boundedJson(pairs),metres])).rows;
    return rows.map(row=>({...row,metres:Number(row.metres)}));
  }
  async envelopes(groups:readonly {id:string;members:readonly ClimbingRecord[]}[],kind:GroupKind){
    if(!groups.length)return new Map();
    const members=groups.flatMap(group=>group.members.map(record=>({id:group.id,member:record.id,geometry:shape(record)})));
    if(members.length>10_000)throw Error('Grouping boundaries exceed their member bound');
    const rows=(await this.client.query<{id:string;point:unknown;footprint:unknown}>(`WITH members AS(
      SELECT id,member,ST_SetSRID(ST_GeomFromGeoJSON(geometry),4326) geometry
      FROM jsonb_to_recordset($1::jsonb) member(id text,member text,geometry jsonb)
    ),collections AS(SELECT id,ST_Collect(geometry ORDER BY member) geometry FROM members GROUP BY id),
    hulls AS(SELECT id,ST_ConvexHull(CASE WHEN ST_XMax(Box3D(geometry))-ST_XMin(Box3D(geometry))>180
      THEN ST_ShiftLongitude(geometry) ELSE geometry END) hull FROM collections),
    boundaries AS(SELECT id,CASE WHEN $2::boolean OR GeometryType(hull)<>'POLYGON'
      THEN ST_Buffer(hull::geography,25)::geometry ELSE hull END footprint FROM hulls),
    local AS(SELECT id,CASE WHEN ST_XMax(Box3D(footprint))-ST_XMin(Box3D(footprint))>180
      THEN ST_ShiftLongitude(footprint) ELSE footprint END footprint FROM boundaries)
    SELECT id,ST_AsGeoJSON(CASE WHEN ST_X(ST_PointOnSurface(footprint))>180 THEN ST_ShiftLongitude(ST_PointOnSurface(footprint))
      ELSE ST_PointOnSurface(footprint) END)::jsonb point,
      ST_AsGeoJSON(CASE WHEN ST_XMax(Box3D(footprint))>180 THEN ST_ShiftLongitude(footprint) ELSE footprint END)::jsonb footprint FROM local`,
      [boundedJson(members),kind==='SECTOR'])).rows;
    return new Map(rows.map(row=>[row.id,{point:PointSchema.parse(row.point),footprint:PolygonSchema.parse(row.footprint)}]));
  }
}
