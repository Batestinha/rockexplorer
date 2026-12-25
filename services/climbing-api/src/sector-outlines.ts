import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {PointSchema,FootprintSchema,type ClimbingRecord,type Visibility} from '../../../dist/climbing/model.js';
import {canonicalValue,type RecordState} from '../../../dist/climbing/record-state.js';
import {VERY_ROUGH_METRES} from '../../../dist/climbing/very-rough.js';
import {isContainerKind,isPositionedRockKind} from '../../../dist/climbing/container-definitions.js';

type OutlineRow={id:string;point:unknown;footprint:unknown;parent?:string|null;role?:'very'|'firm'|null;given?:unknown};

/** A boulder further from the rest of its sector than this, or than three times their usual spacing, is reached by a
 * narrow strip, not by spreading the sector over the ground between them. */
export const SECTOR_SPAN_METRES=60;
/** How far a sector's ground reaches beyond its outermost boulders. */
export const SECTOR_MARGIN_METRES=15;
/** Each higher container encloses its children's complete outlines with room
 * for the border, including a region containing only one area. */
export const CONTAINER_MARGIN_METRES=25;
/** Geography buffers normalize longitudes to [-180,180]. Put a date-line
 * result back in its continuous local frame before the shared polygon wrap. */
const containerEnvelope=`(SELECT CASE WHEN shifted THEN ST_ShiftLongitude(buffered) ELSE buffered END
  FROM (SELECT ST_Buffer(ST_ConvexHull(CASE WHEN ST_XMax(Box3D(child_shapes))-ST_XMin(Box3D(child_shapes))>180
    THEN ST_ShiftLongitude(child_shapes) ELSE child_shapes END)::geography,
    ${CONTAINER_MARGIN_METRES},'quad_segs=8')::geometry buffered) parent_shape)`;
/** A higher container with a drawn boundary: exactly that boundary while it encloses its children's outlines, and
 * grown to take them in when one has since spread beyond it. Never across the date line, where the envelope is shifted. */
const drawnEnvelope=`CASE WHEN original IS NULL OR ST_XMax(Box3D(child_shapes))-ST_XMin(Box3D(child_shapes))>180 THEN ${containerEnvelope}
  WHEN ST_Covers(original,child_shapes) THEN original
  ELSE ST_UnaryUnion(ST_Collect(original,${containerEnvelope})) END`;
/** Where a sector must hug its boulders, no neck of its ground is narrower than twice this. */
export const CLOSING_METRES=25;
/** A boulder position rougher than this (or a sketch placement) says which place it is in, not where in it. */
export const ROUGH_POSITION_METRES=100;
/** How far beyond its anchor a place's rough boulders may be drawn. A guide groups boulders that stand together, so
 * a rough position further out is a bad calculation, not the boulder's whereabouts: the rough boulders keep their
 * sketched arrangement, drawn smaller round the anchor, and stay marked as provisional. */
export const PROVISIONAL_REACH_METRES=60;
/** How far inside its sector's edge a very rough boulder is drawn when its point lies outside. */
export const VERY_ROUGH_INSET_METRES=5;
/** A sector with very rough boulders is at least a disc this wide (radius) round its firm points' middle. */
export const VERY_ROUGH_MIN_RADIUS_METRES=25;
/** Very rough boulders spread inside a sector stand at least this far from each other and from its other boulders. */
export const VERY_ROUGH_SPACING_METRES=5;
/** Used only where a sector's hull would take in another place's boulder. The ground a sector's boulders stand on: the triangles between near neighbours, a margin round every boulder, and
 * a lobe joining every group that stands apart to the group holding most boulders, rounded so no narrow neck remains, so a sector holds all of its
 * boulders in one piece that follows them rather than a padded convex hull. `points` is the sector's multipoint. */
const HUGGING_SHAPE=`WITH pts AS (SELECT DISTINCT ON(ST_AsBinary(d.geom)) d.geom g FROM ST_Dump(points) d),
  near AS (SELECT (SELECT min(ST_Distance(a.g::geography,b.g::geography)) FROM pts b WHERE NOT ST_Equals(a.g,b.g)) metres FROM pts a),
  span AS (SELECT greatest(${SECTOR_SPAN_METRES},3*coalesce(percentile_cont(.5) WITHIN GROUP(ORDER BY metres),0)) metres FROM near),
  triangles AS (SELECT t.geom FROM ST_Dump(ST_DelaunayTriangles(ST_Collect(ARRAY(SELECT g FROM pts)))) t,span
    WHERE greatest(ST_Distance(ST_PointN(ST_ExteriorRing(t.geom),1)::geography,ST_PointN(ST_ExteriorRing(t.geom),2)::geography),
      ST_Distance(ST_PointN(ST_ExteriorRing(t.geom),2)::geography,ST_PointN(ST_ExteriorRing(t.geom),3)::geography),
      ST_Distance(ST_PointN(ST_ExteriorRing(t.geom),3)::geography,ST_PointN(ST_ExteriorRing(t.geom),1)::geography))<=span.metres),
  body AS (SELECT ST_UnaryUnion(ST_Collect(ARRAY(SELECT geom FROM triangles)||ARRAY(
    SELECT ST_Buffer(g::geography,${SECTOR_MARGIN_METRES},'quad_segs=4')::geometry FROM pts))) geometry),
  pieces AS (SELECT d.geom,row_number() OVER(ORDER BY (SELECT count(*) FROM pts WHERE ST_Covers(d.geom,pts.g)) DESC,
    ST_Area(d.geom) DESC,ST_AsBinary(d.geom)) n FROM body,ST_Dump(body.geometry) d),
  near_pieces AS (SELECT p.geom,p.n,main.geom main FROM pieces p,pieces main WHERE main.n=1),
  -- A group standing apart joins the main body by a lobe as wide as itself (never a narrow strip), and the whole is
  -- closed so no neck is left narrower than the closing: one rounded piece of ground.
  joined AS (SELECT ST_UnaryUnion(ST_Collect(ARRAY(SELECT geom FROM near_pieces)||ARRAY(
    SELECT ST_ConvexHull(ST_Collect(geom,ST_Intersection(main,ST_Buffer(ST_ClosestPoint(main,geom)::geography,
      greatest(${SECTOR_MARGIN_METRES},sqrt(ST_Area(geom::geography)/pi())),'quad_segs=8')::geometry)))
    FROM near_pieces WHERE n>1))) geometry)
  SELECT ST_CollectionExtract(ST_MakeValid(ST_Buffer(ST_Buffer(geometry::geography,${CLOSING_METRES},'quad_segs=8')::geometry::geography,
    -${CLOSING_METRES},'quad_segs=8')::geometry),3) FROM joined`;
/** The pieces of a possibly split outline that hold any of the place's own boulders (never dropped: a boulder lies
 * inside its sector), or the largest piece when none does. Empty pieces cut off by a neighbour are not its ground. */
const seededPieces=(shape:string,seeds:string)=>`(SELECT CASE WHEN count(*) FILTER(WHERE piece_.seeded)>0
    THEN ST_UnaryUnion(ST_Collect(piece_.geom) FILTER(WHERE piece_.seeded))
    ELSE (array_agg(piece_.geom ORDER BY ST_Area(piece_.geom) DESC,ST_AsBinary(piece_.geom)))[1] END
  FROM (SELECT part_.geom,EXISTS(SELECT 1 FROM ST_Dump(${seeds}) seed_ WHERE ST_Covers(part_.geom,seed_.geom)) seeded
    FROM ST_Dump(${shape}) part_) piece_)`;
type OutlineEntry={key:string;rows:Promise<OutlineRow[]>};
const fingerprints=new WeakMap<object,Map<string,{sequence:string;key:string}>>();
const outlineCache=new WeakMap<object,Map<string,OutlineEntry>>();

/** Whether these changes can move any displayed outline or rough-boulder drawing. A moved, withdrawn or new
 * member changes its sector's presentation (and, through the shared partition, possibly its neighbours') even
 * when a retained authored polygon stays the same. The write path only records that outlines may have moved
 * (climbing.outline_dirty); the outline reconciler then recomputes them outside the write lock and gives a normal
 * revision/feed event to exactly the records whose shape changed, so saved maps and offline consumers update.
 * Bumping every container of a family here cost ~900 revision-only rewrites per delivery (2026-11-09). */
export function outlinesMayChange(current:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>):boolean{
  const after=new Map([...current,...changed]);
  const container=(r:ClimbingRecord|undefined)=>r&&isContainerKind(r.kind);
  const measured=new Set<string>();
  for(const graph of [current,after])for(const {record} of graph.values()){
    if(!record.spatial.point&&(!container(record)||!record.spatial.footprint))continue;
    let r:ClimbingRecord|undefined=record;const seen=new Set<string>();
    while(r&&!seen.has(r.id)){seen.add(r.id);measured.add(r.id);r=r.parentId?graph.get(r.parentId)?.record:undefined;}
  }
  for(const [id,next] of changed){
    const previous=current.get(id)?.record,record=next.record;
    const physical=(r:ClimbingRecord|undefined)=>r&&isPositionedRockKind(r.kind);
    if(!container(record)&&!container(previous)&&!physical(record)&&!physical(previous))continue;
    // An entirely unlocated branch has no display territory to change. Its
    // lifecycle or visibility must not invalidate every other root's outline.
    if(!measured.has(id))continue;
    if(!container(record)&&!container(previous)&&!record.spatial.point&&!previous?.spatial.point)continue;
    if(!previous&&!record.spatial.point&&!record.spatial.footprint)continue;
    // Container coordinates are retained evidence, not calculation inputs.
    const signature=(r:ClimbingRecord|undefined)=>r&&[r.kind,r.parentId,r.stage==='ARCHIVED',r.review==='PENDING',r.visibility,
      // ...except a boundary a person drew, which is the outline.
      container(r)&&r.spatial.measurement?.method==='MANUAL'?r.spatial.footprint:null,
      container(r)?null:r.spatial.point,Boolean(r.rock),
      container(r)?null:r.spatial.precision==='SKETCH'||(r.spatial.horizontalUncertaintyMetres??0)>ROUGH_POSITION_METRES,
    ];
    if(canonicalValue(signature(previous))!==canonicalValue(signature(record)))return true;
  }
  return false;
}

/** Record, inside the writer's transaction, that displayed outlines may have moved. */
export async function markOutlinesDirty(db:Pick<PoolClient,'query'>,mutationId:string){
  await db.query('INSERT INTO climbing.outline_dirty(mutation_id) VALUES($1)',[mutationId]);
}

/** A source polygon is retained evidence, not permission to draw a member
 * outside its sector. Resolve the displayed outline from the current authorized
 * membership. Hidden coordinates must never enlarge an audience's outline.
 * Physical positions, uncertainty, source claims and training evidence stay intact.
 * Containers of one kind partition the ground among their members' Voronoi cells
 * whatever their parentage, so two sectors of different areas never overlap, and
 * each child is then clipped to its parent, so no child is larger than its parent.
 */
export async function sectorOutlines(db:Pick<PoolClient,'query'>,records:readonly ClimbingRecord[],
  visibilities:readonly Visibility[],includeArchived:OutlineMembers=false,cacheOwner:object=db):Promise<ClimbingRecord[]>{
  const containers=records.filter(r=>isContainerKind(r.kind));
  // A rough boulder alone still needs the outlines: they work out the anchor it is drawn near.
  if(!containers.length&&!records.some(r=>!r.rock&&['BOULDER'].includes(r.kind)&&r.spatial.point&&
    (r.spatial.precision==='SKETCH'||(r.spatial.horizontalUncertaintyMetres??0)>ROUGH_POSITION_METRES)))return [...records];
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
    // Physical positions stay as delivered. Source container preparation is
    // provenance, not an exemption from deriving geometry from its children.
    if(record.rock)return record;
    const shape=record.stage==='ARCHIVED'?editor.get(record.id):wantPending?pending.get(record.id)??active.get(record.id):active.get(record.id)??editor.get(record.id);
    if(isContainerKind(record.kind)){
      // Source measurements describe the retained pin, not the current child
      // envelope. An empty container is unlocated, never a precise null point.
      // A manual measurement with an outline is a boundary a person drew: readers keep the mark so an editor can offer
      // to hand the boundary back to the members.
      const {measurement,...spatial}=record.spatial,drawn=shape&&measurement?.method==='MANUAL'&&record.spatial.footprint;
      return {...record,spatial:{...spatial,point:shape?structuredClone(shape.point):null,
        footprint:shape&&'footprint' in shape?structuredClone(shape.footprint):null,
        precision:shape?'APPROXIMATE':'UNKNOWN',horizontalUncertaintyMetres:null,...(drawn?{measurement}:{})}};
    }
    // A rough boulder drawn nearer its anchor is shown as provisional: a sketch placement, not its real position.
    if(shape&&!('footprint' in shape))return {...record,spatial:{...record.spatial,point:structuredClone(shape.point),precision:'SKETCH'}};
    if(shape)return {...record,spatial:{...record.spatial,...structuredClone(shape)}};
    return record;
  });
}
/** The displayed outline of every container, and the drawn position of every rough boulder, for one
 * audience, computed from the records as they stand (no cache). */
type OutlineMembers=boolean|'pending';
function outlineMembers(includeArchived:OutlineMembers){
  return includeArchived==='pending'?'editor_outline_ids':includeArchived?'editor_readable_ids':'readable_ids';
}
async function computeOutlineRows(db:Pick<PoolClient,'query'>,visibilities:readonly Visibility[],includeArchived:OutlineMembers){
  const readable=outlineMembers(includeArchived);
  const rows=(await db.query<OutlineRow>(`WITH RECURSIVE
    visible AS MATERIALIZED (
      SELECT id,state->'record' r,
        -- A boundary a person drew for a container (GEOMETRY command; marked by its manual measurement). Any other
        -- retained container polygon is evidence only and shapes nothing.
        CASE WHEN state#>>'{corrections,spatial,measurement,method}'='MANUAL' AND state#>>'{record,kind}' IN('SECTOR','AREA','REGION')
          AND jsonb_typeof(state#>'{corrections,spatial,footprint}')='object' THEN state#>'{corrections,spatial,footprint}' END drawn
      FROM climbing.records
      WHERE id IN(SELECT id FROM climbing.${readable}($1::text[]))
    ), siblings AS (
      -- Every container of one kind shares one partition: sectors of different areas, like siblings,
      -- never cover the same ground. Nesting below then keeps each child inside its parent.
      SELECT v.id,v.r,v.drawn,(v.r->>'kind') family,
        (v.r->>'generated')::boolean AND v.r->'sources'='[]'::jsonb AND
          coalesce(v.r#>>'{grouping,membership}','AUTOMATIC')='AUTOMATIC' automatic
      FROM visible v WHERE v.r->>'kind' IN('SECTOR','AREA','REGION')
    ), given AS (
      SELECT id,r->>'parentId' parent,ST_SetSRID(ST_GeomFromGeoJSON(r->'spatial'->'point'),4326) point,
        NOT(r ? 'rock') AND r->>'kind'='BOULDER' AND (coalesce(r->'spatial'->>'precision','')='SKETCH' OR
          coalesce((r->'spatial'->>'horizontalUncertaintyMetres')::float8,0)>${ROUGH_POSITION_METRES}) rough,
        -- Very rough (user 2026-11-10): a sketch point more than VERY_ROUGH_METRES in doubt never shapes an outline.
        NOT(r ? 'rock') AND r->>'kind'='BOULDER' AND coalesce(r->'spatial'->>'precision','')='SKETCH' AND
          coalesce((r->'spatial'->>'horizontalUncertaintyMetres')::float8,0)>${VERY_ROUGH_METRES} very
      FROM visible WHERE r->>'kind' IN('BOULDER','CLIFF') AND r->'spatial'->'point'<>'null'::jsonb
    ), anchors AS (
      -- A container's old pin cannot locate its children (that would be circular).
      -- The existing provisional drawing rule uses the rocks themselves.
      SELECT g.parent,coalesce(ST_Collect(g.point) FILTER(WHERE NOT g.rough),
          -- The median, not the centroid: one boulder thrown kilometres out must not drag the anchor after it.
          ST_GeometricMedian(ST_Collect(g.point))) anchor,
        bool_or(NOT g.rough) located
      FROM given g GROUP BY g.parent HAVING bool_or(g.rough)
    ), shrink AS (
      -- With located boulders the anchor is their spread. With none, the sketch's own layout is the best there is:
      -- its core (twice the median distance from the middle) stays as drawn, and only boulders beyond it move in.
      SELECT a.parent,c.middle,CASE WHEN a.located
          THEN coalesce((SELECT max(ST_Distance(c.middle::geography,d.geom::geography)) FROM ST_Dump(a.anchor) d),0)
          ELSE coalesce((SELECT 2*percentile_cont(.5) WITHIN GROUP(ORDER BY ST_Distance(c.middle::geography,g.point::geography))
            FROM given g WHERE g.parent=a.parent AND g.rough),0) END+${PROVISIONAL_REACH_METRES} allowed
      FROM anchors a CROSS JOIN LATERAL (SELECT ST_Centroid(a.anchor) middle) c
    ), located AS (
      SELECT g.id,g.parent,g.rough,g.very,g.point given,CASE WHEN g.rough AND ST_Distance(s.middle::geography,g.point::geography)>s.allowed THEN
        -- Pulled in along its own bearing to the edge of what the anchor allows; nearer boulders keep their places.
        ST_Project(s.middle::geography,s.allowed,ST_Azimuth(s.middle,g.point))::geometry ELSE g.point END point
      FROM given g LEFT JOIN shrink s ON s.parent=g.parent
    ), pads AS (
      -- A sector holding very rough boulders and at least one firm one has room for them (user 2026-11-10, "firm-only,
      -- minimum size"): when its firm ground is smaller than the minimum disc, a fixed ring of shaping points round the
      -- firm points' middle (with the sector margin, the minimum disc) widens it, and its parents with it. The ring never
      -- depends on where the rough points are, so they still expand nothing.
      SELECT f.parent,ST_Centroid(ST_Collect(f.point)) middle FROM given f
      WHERE NOT f.very AND f.parent IN(SELECT parent FROM given WHERE very) GROUP BY f.parent
      HAVING ST_Area(ST_Buffer(ST_ConvexHull(ST_Collect(f.point))::geography,${SECTOR_MARGIN_METRES},'quad_segs=8'))<pi()*${VERY_ROUGH_MIN_RADIUS_METRES}^2
    ), shaping_seeds AS (
      SELECT id,parent,point,very FROM located
      UNION ALL SELECT 'pad:'||p.parent||':'||k,p.parent,
        ST_Project(p.middle::geography,${VERY_ROUGH_MIN_RADIUS_METRES-SECTOR_MARGIN_METRES},radians(k*45))::geometry,false
      FROM pads p CROSS JOIN generate_series(0,7) k
    ), ancestry AS (
      -- A guide puts boulders in one sector because they stand together, so every located boulder lies inside its
      -- sector, however rough its position. A position far from its siblings is wrong data to correct, never hidden.
      -- A very rough point shapes nothing while its sector has firmer points. A sector whose points are all very rough
      -- keeps exactly the outline its sketch gives it (far outliers pulled in, as above), never an older stored polygon,
      -- which may be larger (Torre, 11-10).
      SELECT l.id member,l.parent,l.point,NOT l.very OR NOT EXISTS(SELECT 1 FROM given f WHERE f.parent=l.parent AND NOT f.very) shaping,
        1 depth FROM shaping_seeds l
      UNION ALL SELECT a.member,p.r->>'parentId',a.point,a.shaping,a.depth+1
      FROM ancestry a JOIN visible p ON p.id=a.parent WHERE a.depth<35
    ), members AS (
      SELECT s.id,s.family,NULL::geometry label,
        CASE WHEN s.drawn IS NOT NULL THEN ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(s.drawn),4326)),3) END original,
        ST_Collect(a.point ORDER BY a.member) FILTER(WHERE a.shaping) points
      FROM siblings s LEFT JOIN ancestry a ON a.parent=s.id GROUP BY s.id,s.family,s.r,s.automatic,s.drawn
    ), combined AS (
      -- A sector nobody located yet still shows the boundary a person drew for it.
      SELECT m.*,coalesce(m.points,CASE WHEN m.family='SECTOR' THEN m.original END) geometry,
        EXISTS(SELECT 1 FROM siblings child WHERE child.r->>'parentId'=m.id) children
      FROM members m
    ), checked AS (
      SELECT *,ST_XMax(Box3D(geometry))-ST_XMin(Box3D(geometry))>180 shifted FROM combined WHERE NOT ST_IsEmpty(geometry)
    ), sector_envelopes AS (
      SELECT *,CASE WHEN original IS NOT NULL AND NOT children AND (points IS NULL OR ST_Covers(
          CASE WHEN shifted THEN ST_ShiftLongitude(original) ELSE original END,
          CASE WHEN shifted THEN ST_ShiftLongitude(points) ELSE points END))
        THEN CASE WHEN shifted THEN ST_ShiftLongitude(original) ELSE original END
        -- A boulder added outside a drawn boundary still lies inside its sector: the boundary grows to take it in.
        WHEN original IS NOT NULL AND NOT children AND NOT shifted THEN ST_UnaryUnion(ST_Collect(original,
          ST_Buffer(ST_ConvexHull(points)::geography,${SECTOR_MARGIN_METRES},'quad_segs=8')::geometry))
        -- A sector is drawn like an area: its boulders' hull with the sector margin. Only where that hull would take in
        -- another place's boulder does it hug its own boulders instead.
        WHEN family='SECTOR' AND points IS NOT NULL AND original IS NULL AND NOT shifted THEN CASE WHEN EXISTS(
            SELECT 1 FROM located l WHERE l.parent IS DISTINCT FROM checked.id
              AND l.point && ST_Expand(ST_Envelope(checked.points),0.001)
              AND ST_DWithin(l.point::geography,ST_ConvexHull(checked.points)::geography,${SECTOR_MARGIN_METRES}))
          THEN (${HUGGING_SHAPE})
          ELSE ST_Buffer(ST_ConvexHull(points)::geography,${SECTOR_MARGIN_METRES},'quad_segs=8')::geometry END
        ELSE ST_Buffer(ST_ConvexHull(CASE WHEN shifted THEN ST_ShiftLongitude(geometry) ELSE geometry END),0.000225) END envelope
      FROM checked WHERE family='SECTOR'
    ), area_inputs AS (
      SELECT m.*,ST_Collect(child.envelope ORDER BY child.id) child_shapes
      FROM checked m JOIN visible v ON v.r->>'parentId'=m.id
      JOIN sector_envelopes child ON child.id=v.id WHERE m.family='AREA'
      GROUP BY m.id,m.family,m.label,m.original,m.points,m.geometry,m.children,m.shifted
    ), area_envelopes AS (
      SELECT id,family,label,original,points,geometry,children,shifted,
        ${drawnEnvelope} envelope FROM area_inputs
    ), region_inputs AS (
      SELECT m.*,ST_Collect(child.envelope ORDER BY child.id) child_shapes
      FROM checked m JOIN visible v ON v.r->>'parentId'=m.id
      JOIN area_envelopes child ON child.id=v.id WHERE m.family='REGION'
      GROUP BY m.id,m.family,m.label,m.original,m.points,m.geometry,m.children,m.shifted
    ), region_envelopes AS (
      SELECT id,family,label,original,points,geometry,children,shifted,
        ${drawnEnvelope} envelope FROM region_inputs
    ), envelopes AS (
      SELECT * FROM sector_envelopes UNION ALL SELECT * FROM area_envelopes UNION ALL SELECT * FROM region_envelopes
    ), expanded AS (
      SELECT *,ST_CollectionExtract(ST_WrapX(ST_WrapX(envelope,180,-360),-180,360),3) outline FROM envelopes
    ), family_geometry AS (
      SELECT family,ST_Collect(outline) geometry FROM expanded GROUP BY family
    ), families AS (
      SELECT *,ST_XMax(Box3D(geometry))-ST_XMin(Box3D(geometry))>180 AND
        ST_XMax(Box3D(geometry))-ST_XMin(Box3D(geometry))>ST_XMax(Box3D(ST_ShiftLongitude(geometry)))-ST_XMin(Box3D(ST_ShiftLongitude(geometry))) shifted FROM family_geometry
    ), local AS MATERIALIZED (
      SELECT e.id,e.family,e.label,e.points,e.points IS NOT NULL located,v.r->>'parentId' parent,f.shifted,
        -- Wrap/split polygons at the chosen meridian before translating them.
        -- Shifting vertices alone makes a region crossing Greenwich self-intersect.
        CASE WHEN f.shifted THEN ST_UnaryUnion(ST_WrapX(e.outline,0,360)) ELSE e.outline END outline,
        coalesce(e.points,ST_PointOnSurface(e.outline)) seeds
      FROM expanded e JOIN families f USING(family) JOIN visible v ON v.id=e.id
    ), crowded AS (
      SELECT DISTINCT a.family FROM local a JOIN local b ON a.family=b.family AND a.id<b.id
      WHERE a.outline && b.outline AND ST_Area(ST_Intersection(a.outline,b.outline))>0
    ), seed_owners AS (
      SELECT DISTINCT l.id,l.parent,p.geom canonical FROM local l CROSS JOIN LATERAL ST_Dump(l.seeds) p
    ), ranked_owners AS (
      SELECT *,row_number() OVER(PARTITION BY canonical,parent ORDER BY id) n,
        count(*) OVER(PARTITION BY canonical,parent) siblings FROM seed_owners
    ), spans AS (
      SELECT r.id,r.parent,r.canonical,2*pi()*(r.n-1)/r.siblings low,2*pi()*r.n/r.siblings high,1 depth
      FROM ranked_owners r WHERE r.parent IS NULL OR NOT EXISTS(
        SELECT 1 FROM seed_owners p WHERE p.id=r.parent AND p.canonical=r.canonical)
      UNION ALL SELECT c.id,c.parent,c.canonical,p.low+(p.high-p.low)*(c.n-1)/c.siblings,
        p.low+(p.high-p.low)*c.n/c.siblings,p.depth+1 FROM ranked_owners c
        JOIN spans p ON p.id=c.parent AND p.canonical=c.canonical WHERE p.depth<35
    ), sites AS (
      -- Places with located boulders share their overlaps among themselves; a place nobody located only keeps
      -- ground none of them claims, so its stated polygon never cuts through boulders on the ground.
      SELECT l.family,l.located,p.canonical,CASE WHEN l.shifted THEN ST_ShiftLongitude(p.canonical) ELSE p.canonical END point,
        array_agg(DISTINCT l.id ORDER BY l.id) owners
      FROM local l JOIN crowded c USING(family) JOIN seed_owners p ON p.id=l.id GROUP BY l.family,l.located,l.shifted,p.canonical
    ), diagrams AS (
      SELECT s.family,s.located,CASE WHEN count(*)=1 THEN ST_Envelope(ST_Collect(l.outline))
        ELSE ST_VoronoiPolygons(ST_Collect(s.point),0,ST_Envelope(ST_Collect(l.outline))) END cells
      FROM sites s JOIN (SELECT family,ST_Collect(outline) outline FROM local GROUP BY family) l USING(family) GROUP BY s.family,s.located
    ), cells AS (
      SELECT d.family,d.located,p.geom cell FROM diagrams d CROSS JOIN LATERAL ST_Dump(d.cells) p
    ), territories AS (
      SELECT s.family,s.point,s.canonical,s.owners,c.cell,
        greatest(ST_XMax(Box3D(c.cell))-ST_XMin(Box3D(c.cell)),ST_YMax(Box3D(c.cell))-ST_YMin(Box3D(c.cell)))*4 radius
      FROM sites s JOIN cells c ON c.family=s.family AND c.located=s.located AND ST_Covers(c.cell,s.point)
    ), pieces AS (
      SELECT owner.id,CASE WHEN cardinality(t.owners)=1 THEN t.cell ELSE ST_Intersection(t.cell,
        ST_MakePolygon(ST_MakeLine(ARRAY[t.point]||ARRAY(
          SELECT ST_SetSRID(ST_MakePoint(ST_X(t.point)+t.radius*cos(span.low+(span.high-span.low)*step/16.0),
            ST_Y(t.point)+t.radius*sin(span.low+(span.high-span.low)*step/16.0)),4326)
          FROM generate_series(0,16) step ORDER BY step)||ARRAY[t.point]))) END piece
      FROM territories t CROSS JOIN LATERAL unnest(t.owners) WITH ORDINALITY owner(id,n)
      JOIN spans span ON span.id=owner.id AND span.canonical=t.canonical
    ), territories_by_owner AS (
      SELECT id,ST_UnaryUnion(ST_Collect(piece)) territory FROM pieces GROUP BY id
    ), neighbours AS (
      -- Only ground two outlines both cover is shared out, so a sector is never cut where nobody else stands.
      SELECT a.id,ST_UnaryUnion(ST_Collect(b.outline) FILTER(WHERE b.located=a.located)) same,
        ST_UnaryUnion(ST_Collect(b.outline) FILTER(WHERE b.located)) located
      FROM local a JOIN local b ON a.family=b.family AND a.id<>b.id AND a.outline&&b.outline AND ST_Intersects(a.outline,b.outline)
      GROUP BY a.id
    ), partitioned AS (
      SELECT l.*,ST_CollectionExtract(CASE WHEN n.id IS NULL THEN l.outline ELSE
        (WITH kept AS (SELECT CASE WHEN n.same IS NULL THEN l.outline ELSE ST_Union(
          ST_CollectionExtract(ST_Intersection(l.outline,coalesce(t.territory,l.outline)),3),
          ST_Difference(l.outline,n.same)) END geometry)
        SELECT CASE WHEN l.located OR n.located IS NULL THEN geometry ELSE ST_Difference(geometry,n.located) END FROM kept) END,3) cut
      FROM local l LEFT JOIN territories_by_owner t USING(id) LEFT JOIN neighbours n USING(id)
    ), clipped AS (
      -- Where the partition leaves islands a place keeps every piece holding one of its boulders, and no empty ones.
      SELECT p.*,${seededPieces('p.cut','CASE WHEN p.shifted THEN ST_ShiftLongitude(p.seeds) ELSE p.seeds END')} footprint FROM partitioned p
    ), nested AS (
      SELECT c.id,c.parent,c.shifted,c.footprint,1 depth FROM clipped c
      WHERE c.parent IS NULL OR NOT EXISTS(SELECT 1 FROM clipped p WHERE p.id=c.parent)
      UNION ALL SELECT c.id,c.parent,p.shifted,CASE WHEN ST_Covers(p.footprint,
        CASE WHEN c.shifted<>p.shifted THEN ST_UnaryUnion(CASE WHEN p.shifted THEN ST_WrapX(c.footprint,0,360) ELSE ST_WrapX(c.footprint,180,-360) END) ELSE c.footprint END)
        THEN CASE WHEN c.shifted<>p.shifted THEN ST_UnaryUnion(CASE WHEN p.shifted THEN ST_WrapX(c.footprint,0,360) ELSE ST_WrapX(c.footprint,180,-360) END) ELSE c.footprint END
        ELSE ST_CollectionExtract(ST_Intersection(p.footprint,
        CASE WHEN c.shifted<>p.shifted THEN ST_UnaryUnion(CASE WHEN p.shifted THEN ST_WrapX(c.footprint,0,360) ELSE ST_WrapX(c.footprint,180,-360) END) ELSE c.footprint END),3) END,p.depth+1
      FROM clipped c JOIN nested p ON p.id=c.parent WHERE p.depth<35
    ), whole AS (
      SELECT n.id,n.parent,n.shifted,n.depth,${seededPieces('n.footprint','CASE WHEN n.shifted THEN ST_ShiftLongitude(c.seeds) ELSE c.seeds END')} footprint FROM nested n JOIN clipped c USING(id)
    ), labels AS (
      -- Container pins follow the current child outline, using an interior point when the centroid lies outside.
      SELECT c.id,n.shifted,n.footprint,coalesce(c.label,(SELECT CASE WHEN n.shifted THEN ST_ShiftLongitude(inside) ELSE inside END
        FROM (SELECT CASE WHEN ST_Covers(shape,ST_Centroid(shape)) THEN ST_Centroid(shape) ELSE ST_PointOnSurface(shape) END inside
          FROM (SELECT CASE WHEN n.footprint IS NULL OR ST_IsEmpty(n.footprint) THEN c.outline ELSE n.footprint END shape) shape) inside)) point
      FROM clipped c JOIN whole n USING(id)
    ), wrapped AS MATERIALIZED (
      SELECT l.id,c.parent,n.depth,l.point,
        ST_CollectionExtract(ST_WrapX(ST_WrapX(l.footprint,180,-360),-180,360),3) footprint
      FROM labels l JOIN clipped c USING(id) JOIN whole n USING(id) WHERE NOT ST_IsEmpty(l.footprint)
    ), linework AS (
      SELECT ST_UnaryUnion(ST_Collect(ST_Boundary(footprint))) geometry FROM wrapped
    ), faces AS MATERIALIZED (
      SELECT row_number() OVER() face,p.geom geometry,ST_PointOnSurface(p.geom) point
      FROM (SELECT ST_Polygonize(geometry) geometry FROM linework) network CROSS JOIN LATERAL ST_Dump(network.geometry) p
    ), owners AS (
      SELECT DISTINCT ON(f.face) f.face,w.id,w.parent,f.geometry FROM faces f JOIN wrapped w
        ON w.footprint&&f.point AND ST_Covers(w.footprint,f.point)
      ORDER BY f.face,w.depth DESC,w.id
    ), inherited_faces AS (
      SELECT face,id,parent,geometry,1 depth FROM owners
      UNION ALL SELECT f.face,p.id,p.parent,f.geometry,f.depth+1 FROM inherited_faces f JOIN wrapped p ON p.id=f.parent WHERE f.depth<35
    ), assembled AS (
      SELECT id,ST_UnaryUnion(ST_Collect(geometry)) footprint FROM inherited_faces GROUP BY id
    ), published AS MATERIALIZED (
      SELECT a.id,w.point,
      -- Assembling faces can leave slivers along shared edges; they are not ground (halves wrapped at the date line are).
      CASE WHEN ST_Equals(a.footprint,w.footprint) THEN w.footprint ELSE coalesce((SELECT ST_Multi(ST_Collect(d.geom))
        FROM ST_Dump(a.footprint) d WHERE ST_NumGeometries(a.footprint)>1 AND ST_Area(d.geom)>=ST_Area(a.footprint)/1000
        HAVING count(*)<ST_NumGeometries(a.footprint)),a.footprint) END footprint
      FROM assembled a JOIN wrapped w USING(id)
    ) SELECT id,ST_AsGeoJSON(point,17)::jsonb point,ST_AsGeoJSON(footprint,17)::jsonb footprint,NULL::text parent,NULL::text role,NULL::jsonb given FROM published
      -- Rough boulders drawn nearer their anchor than their calculation put them.
      UNION ALL SELECT id,ST_AsGeoJSON(point,17)::jsonb,NULL::jsonb,NULL::text,NULL::text,NULL::jsonb FROM located WHERE NOT very AND NOT ST_Equals(point,given)
      -- Very rough boulders and their sectors' other boulders, which spreadVeryRough() places inside the outline.
      UNION ALL SELECT id,ST_AsGeoJSON(point,17)::jsonb,NULL::jsonb,parent,CASE WHEN very THEN 'very' ELSE 'firm' END,ST_AsGeoJSON(given,17)::jsonb FROM located
        WHERE parent IN(SELECT parent FROM given WHERE very)`,[visibilities])).rows;
  return spreadVeryRough(rows);
}

type XY=[number,number];
type Rings=XY[][];
const polygonsOf=(footprint:unknown):Rings[]=>{const f=footprint as {type?:string;coordinates?:unknown}|null;
  if(f?.type==='Polygon')return [f.coordinates as Rings];if(f?.type==='MultiPolygon')return f.coordinates as Rings[];return [];};
const inRing=(ring:readonly XY[],[x,y]:XY)=>{let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i]!,b=ring[j]!;
    if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside;};
const insideFootprint=(polygons:readonly Rings[],p:XY)=>polygons.some(rings=>rings.length&&inRing(rings[0]!,p)&&!rings.slice(1).some(hole=>inRing(hole,p)));
/** Very rough boulders drawn inside their sector (user 2026-11-10): one already inside stays where it is; the others keep
 * their sketch's arrangement, scaled about its middle to fit round the sector's label point, at least
 * VERY_ROUGH_SPACING_METRES from every other boulder of the sector (a small spiral search where they would meet). */
export function spreadVeryRough(rows:readonly OutlineRow[]):OutlineRow[]{
  const published=rows.filter(r=>!r.role),containers=new Map(published.filter(r=>r.footprint).map(r=>[r.id,r]));
  const groups=new Map<string,OutlineRow[]>();
  for(const r of rows)if(r.role&&r.parent)groups.set(r.parent,[...groups.get(r.parent)??[],r]);
  const out=[...published];
  for(const [parent,members] of [...groups].sort(([a],[b])=>a.localeCompare(b))){
    const sector=containers.get(parent),polygons=polygonsOf(sector?.footprint);
    const point=(r:OutlineRow)=>(r.point as {coordinates:XY}).coordinates,given=(r:OutlineRow)=>(r.given as {coordinates:XY}).coordinates;
    const emit=(r:OutlineRow,p:XY)=>{const g=given(r);if(p[0]!==g[0]||p[1]!==g[1])out.push({id:r.id,point:{type:'Point',coordinates:p},footprint:null});};
    const very=members.filter(r=>r.role==='very').sort((a,b)=>a.id.localeCompare(b.id));
    if(!polygons.length||!sector){for(const r of very)emit(r,point(r));continue;}
    const label=(sector.point as {coordinates:XY}).coordinates,lat=label[1]*Math.PI/180;
    const toM=([x,y]:XY):XY=>[(x-label[0])*Math.cos(lat)*111_320,(y-label[1])*110_540];
    const toLL=([x,y]:XY):XY=>[label[0]+x/(Math.cos(lat)*111_320),label[1]+y/110_540];
    const inside=(p:XY)=>insideFootprint(polygons,p);
    let edge=Infinity;
    for(const rings of polygons)for(const ring of rings)for(let i=1;i<ring.length;i++){
      const a=toM(ring[i-1]!),b=toM(ring[i]!),dx=b[0]-a[0],dy=b[1]-a[1],len=dx*dx+dy*dy;
      const t=len?Math.max(0,Math.min(1,-(a[0]*dx+a[1]*dy)/len)):0;edge=Math.min(edge,Math.hypot(a[0]+t*dx,a[1]+t*dy));}
    const placed:XY[]=members.filter(r=>r.role==='firm').map(r=>toM(point(r)));
    const spaced=(p:XY)=>placed.every(q=>Math.hypot(p[0]-q[0],p[1]-q[1])>=VERY_ROUGH_SPACING_METRES);
    const outside=very.filter(r=>!inside(point(r)));
    for(const r of very)if(inside(point(r))){placed.push(toM(point(r)));emit(r,point(r));}
    if(!outside.length)continue;
    const sketch=outside.map(r=>toM(given(r))),middle:XY=[sketch.reduce((s,p)=>s+p[0],0)/sketch.length,sketch.reduce((s,p)=>s+p[1],0)/sketch.length];
    const reach=Math.max(...sketch.map(p=>Math.hypot(p[0]-middle[0],p[1]-middle[1]))),room=Math.max(2,edge-VERY_ROUGH_INSET_METRES);
    const scale=reach>0?Math.min(1,room/reach):0;
    // The arranged group keeps its sketch's bearing from the sector: it sits towards where the sketch put it, as far
    // out as the room left beside its own (scaled) spread allows.
    const away=Math.hypot(middle[0],middle[1]),shift=away>0?Math.max(0,room-scale*reach)*0.7/away:0;
    const centre:XY=[middle[0]*shift,middle[1]*shift];
    outside.forEach((r,i)=>{
      const target:XY=[centre[0]+(sketch[i]![0]-middle[0])*scale,centre[1]+(sketch[i]![1]-middle[1])*scale];
      let chosen:XY|undefined=inside(toLL(target))&&spaced(target)?target:undefined;
      for(let ring=1;!chosen&&ring<=12;ring++)for(let k=0;k<12&&!chosen;k++){
        const a=2*Math.PI*k/12,c:XY=[target[0]+ring*VERY_ROUGH_SPACING_METRES*Math.cos(a),target[1]+ring*VERY_ROUGH_SPACING_METRES*Math.sin(a)];
        if(inside(toLL(c))&&spaced(c))chosen=c;}
      // No spaced room left: inside, as near its arranged place as the outline allows (the label point at worst).
      chosen??=inside(toLL(target))?target:[0,0];
      placed.push(chosen);emit(r,toLL(chosen));
    });
  }
  return out;
}

const roundCoordinates=(value:unknown):unknown=>typeof value==='number'?Math.round(value*1e7)/1e7
  :Array.isArray(value)?value.map(roundCoordinates)
  :value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,roundCoordinates(v)])):value;

/** Shapes closer than this (about 1 cm) are the same shape. Assembling the shared boundary network re-nodes an
 * unchanged outline when a neighbour moves: extra vertices on the same edges and ~1e-9 degree float noise. */
export const OUTLINE_TOLERANCE_DEGREES=1e-7;
export type DisplayedShape={point:unknown;footprint:unknown;sha256:string};

/** Every displayed shape for one audience, as published: a container's outline and label point, or a rough
 * boulder's drawn position (footprint null), with a hash of it rounded to 1e-7 degrees. Equal hashes are the same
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
    SELECT id,state->'record' r FROM climbing.records WHERE id IN(SELECT id FROM climbing.${readable}($1::text[]))
  ) SELECT md5(coalesce(jsonb_agg(jsonb_build_array(id,r->'kind',r->'parentId',r ? 'rock',
    CASE WHEN r->>'kind' NOT IN('SECTOR','AREA','REGION') THEN r->'spatial'
      WHEN r#>>'{spatial,measurement,method}'='MANUAL' THEN r#>'{spatial,footprint}' END) ORDER BY id)::text,'[]')) key
    FROM visible WHERE r->>'kind' IN('SECTOR','AREA','REGION','BOULDER','CLIFF')`,[visibilities])).rows[0]!.key;
  const key=await fingerprint(),cache=outlineCache.get(cacheOwner)??new Map<string,OutlineEntry>();outlineCache.set(cacheOwner,cache);
  let entry=cache.get(scope);
  if(entry?.key!==key){
  // Resolve every sibling in the authorized scope, even for a single-record or
  // paged read. Camera bounds and response pagination never change the borders.
  // Voronoi cells belong to member positions, not container centroids. A shared
  // approximate coordinate splits its cell into deterministic wedges meeting at
  // that exact point, so every owner contains it without positive-area overlap.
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
