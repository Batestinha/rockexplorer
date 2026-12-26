const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import * as g from '../src/canvas-geometry.ts'

const square=[[-9,38],[-8.99,38],[-8.99,38.01],[-9,38.01]]

test('drawing grows, undoes and redoes one step at a time and knows when it changed',()=>{
  let h=g.createHistory('line')
  assert.equal(g.isDirty(h),false)
  h=g.addVertex(h,[-9,38]);h=g.addVertex(h,[-9,38]);h=g.addVertex(h,[-8.99,38.004])
  assert.equal(h.vertices.length,2,'a repeated click does not add a duplicate point')
  h=g.insertVertex(h,1,[-8.995,38.001]);h=g.moveVertex(h,1,[-8.995,38.002])
  assert.deepEqual(h.vertices[1],[-8.995,38.002])
  h=g.undo(h);assert.deepEqual(h.vertices[1],[-8.995,38.001])
  h=g.undo(h);assert.equal(h.vertices.length,2)
  h=g.redo(h);h=g.redo(h);assert.deepEqual(h.vertices[1],[-8.995,38.002])
  h=g.removeVertex(h,1);assert.equal(h.vertices.length,2)
  assert.equal(h.future.length,0,'a new edit drops the redo stack')
  assert.equal(g.isDirty(h),true)
  for(let i=0;i<5;i++)h=g.undo(h)
  assert.equal(g.isDirty(h),false)
  assert.equal(g.undo(g.createHistory('line')).vertices.length,0)
})

test('a point is replaced, not accumulated',()=>{
  let h=g.createHistory('point',{type:'Point',coordinates:[-9,38]})
  h=g.addVertex(h,[-9.1234567891,38.5])
  assert.deepEqual(h.vertices,[[-9.1234568,38.5]])
  assert.deepEqual(g.toGeometry('point',h.vertices),{type:'Point',coordinates:[-9.1234568,38.5]})
  assert.deepEqual(g.midpoints('point',h.vertices),[])
})

test('a polygon is saved closed and counter-clockwise, and reopened without its closing point',()=>{
  const clockwise=[...square].reverse()
  const geometry=g.toGeometry('polygon',clockwise)
  assert.equal(geometry.coordinates[0].length,5)
  assert.deepEqual(geometry.coordinates[0][0],geometry.coordinates[0].at(-1))
  assert.deepEqual(g.toGeometry('polygon',square).coordinates[0].slice(0,4),square)
  assert.deepEqual(geometry.coordinates[0].slice(0,4).map(String).sort(),square.map(String).sort())
  assert.deepEqual(g.verticesOf(geometry).length,4)
  assert.equal(g.midpoints('polygon',square).length,4,'the closing segment has a handle too')
  assert.equal(g.midpoints('line',square).length,3)
})

test('measurement is geodesic',()=>{
  const metres=g.distanceMetres([-9,38],[-9,38.01])
  assert.ok(Math.abs(metres-1111.95)<1,String(metres))
  assert.ok(Math.abs(g.lengthMetres('line',square)-(g.distanceMetres(square[0],square[1])*2+metres))<1)
  const area=g.areaSquareMetres(square),expected=g.distanceMetres(square[0],square[1])*metres
  assert.ok(Math.abs(area-expected)/expected<0.002,area+' vs '+expected)
  const circle=g.circlePolygon([-9,38],100)
  assert.ok(Math.abs(g.areaSquareMetres(g.verticesOf(circle))-Math.PI*1e4)/(Math.PI*1e4)<0.01)
  for(const p of g.verticesOf(circle))assert.ok(Math.abs(g.distanceMetres([-9,38],p)-100)<0.05)
})

test('validation names what is wrong and never saves an invalid shape',()=>{
  assert.deepEqual(g.validate('polygon',square.slice(0,2)),['TOO_FEW_POINTS'])
  const bow=[square[0],square[2],square[1],square[3]]
  assert.deepEqual(g.validate('polygon',bow),['SELF_INTERSECTION'])
  assert.equal(g.toGeometry('polygon',bow),null)
  assert.deepEqual(g.validate('line',bow),[],'a path may cross itself')
  assert.deepEqual(g.validate('line',[[0,0],[0,89]]),['OUT_OF_RANGE'])
  assert.equal(g.toGeometry('line',[[-9,38]]),null)
})

test('snapping prefers a shared vertex, then the nearest point on a segment, within the pixel tolerance',()=>{
  const project=([lon,lat])=>[(lon+9)*1e4,(38.01-lat)*1e4],unproject=([x,y])=>[x/1e4-9,38.01-y/1e4]
  const path=[[-9,38],[-8.99,38],[-8.99,38.01]]
  assert.deepEqual(g.snap([-8.9902,38.0003],[path],project,unproject,12),{position:[-8.99,38],snapped:true})
  const onSegment=g.snap([-8.995,38.0006],[path],project,unproject,12)
  assert.equal(onSegment.snapped,true);assert.deepEqual(onSegment.position,[-8.995,38])
  assert.deepEqual(g.snap([-8.995,38.005],[path],project,unproject,12),{position:[-8.995,38.005],snapped:false})
})

test('a GPS track yields an editable path segment without duplicate fixes',()=>{
  const track=[[-9,38],[-9,38],[-8.9999,38.00001],[-8.9998,38],[-8.9997,38.00001],[-8.9990,38.0008],[-8.998,38.001]]
  assert.deepEqual(g.trackSegment(track,5,1),[[-9,38],[-8.9999,38.00001],[-8.9998,38],[-8.9997,38.00001],[-8.999,38.0008]])
  const simple=g.simplify(track.slice(1),3)
  assert.deepEqual(simple[0],[-9,38]);assert.deepEqual(simple.at(-1),[-8.998,38.001])
  assert.ok(simple.length<track.length-1&&simple.length>=3,'jitter under the tolerance is dropped, the bend is kept')
  assert.deepEqual(g.simplify(track,0),track)
})
