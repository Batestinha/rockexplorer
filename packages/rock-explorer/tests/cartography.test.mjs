const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import { extent, segmentLine, pathResults, firstZoom, extendMapStyle, overlayChoices, tileChoices } from '../src/cartography.ts'

const osm = { id: 'world', title: 'OSM', kind: 'vector', role: 'VECTOR_BASEMAP',
  vectorSchema: 'PROTOMAPS', revision: 'r1', tileSize: 256, minzoom: 0, maxzoom: 14, offlineAllowed: true }
const imagery = { ...osm, id: 'photos', kind: 'raster', role: 'IMAGERY_BASEMAP', vectorSchema: undefined }
const dem = { ...osm, id: 'dtm', kind: 'dem', role: 'LIDAR_DEM', encoding: 'terrarium', terrainPurpose: 'BOTH' }
const trails = { ...osm, id: 'walks', role: 'TRAIL_OVERLAY', sourceLayer: 'trails' }
const geology = { ...imagery, id: 'geology', role: 'GEOLOGY_OVERLAY', minzoom: 9, offlineAllowed: false }
const contours = { ...osm, id: 'height', role: 'LIDAR_CONTOURS', sourceLayer: 'contour' }
const parcels = { ...osm, id: 'parcels', role: 'THEMATIC_OVERLAY', sourceLayer: 'objects',
  overlay: { status: 'STALE', color: '#338833' } }
const catalog = {version:8, glyphs:'labels', sources:{world:osm}, layers:[{id:'roads'},{id:'labels'}]}
const style = (base, overlays = [], relief = false) => extendMapStyle(catalog,base,overlays,relief,'https://app.test')

test('choices exclude unrenderable, restricted and analysis-only sources', () => {
  const manifest = { sources: [imagery, osm, dem, trails, geology, contours, parcels,
    { ...imagery, rights: { viewAllowed: false } }, { ...dem, encoding: 'unknown' },
    { ...dem, terrainPurpose: 'ANALYSIS' }, { ...dem, terrainPurpose: undefined },
    { ...trails, sourceLayer: undefined }, { ...parcels, overlay: { status: 'FAILED' } }] }
  assert.deepEqual(tileChoices(manifest), [osm, imagery])
  assert.deepEqual(overlayChoices(manifest), [dem, trails, geology, contours, parcels])
  assert.deepEqual(overlayChoices({ ...manifest, offlinePack: 'saved' }), [dem, trails, contours, parcels])
})

test('height data only loads on demand and a 3D view has a dedicated elevation source', () => {
  const flat = style(osm, [], true)
  assert.equal(flat, catalog)
  assert.equal(flat.terrain, undefined)
  const shade = style(osm, [dem])
  assert.equal(shade.terrain, undefined)
  assert.equal(shade.sources['overlay-dtm'].encoding, 'terrarium')
  assert.equal(shade.layers.find(l => l.type === 'hillshade').source, 'overlay-dtm')
  const tilted = style(imagery, [dem], true)
  assert.equal(tilted.terrain, undefined, 'wait for decoded elevation tiles before enabling terrain')
  assert.equal(tilted.sources.elevation.type, 'raster-dem')
  assert.deepEqual(tilted.sources.elevation.tiles, ['https://app.test/api/v1/explorer/tiles/dtm/r1/{z}/{x}/{y}'])
})

test('raster and vector overlays render beneath selectable records with provider fields', () => {
  const { sources, layers } = style(imagery, [contours, trails, parcels, geology])
  const index = id => layers.findIndex(l => l.id === id)
  assert.equal(sources['overlay-geology'].minzoom, 9)
  assert.ok(index('customBase') < index('overlay-geology'))
  assert.ok(index('overlay-geology') < index('overlay-height'))
  assert.ok(index('overlay-walks') > index('overlay-geology'))
  assert.equal(layers[index('overlay-height')]['source-layer'], 'contour')
  assert.equal(layers[index('fill-overlay-parcels')].paint['fill-color'], '#338833')
})

test('extensions preserve the original outdoor labels and never install replacement pins', () => {
  const enhanced = style(osm, [contours])
  assert.equal(enhanced.glyphs, catalog.glyphs)
  assert.deepEqual(enhanced.layers.slice(0,2),catalog.layers)
  assert.equal(enhanced.sources.world,osm)
  assert.equal(enhanced.sources['places-data'],undefined)
  assert.equal(catalog.layers.length,2)
})

test('zoom guidance accounts for raster tile size without shifting vector tiles', () => {
  assert.equal(firstZoom(geology), 8)
  assert.equal(firstZoom({ ...geology, tileSize: 512 }), 9)
  assert.equal(firstZoom({ ...contours, minzoom: 9 }), 9)
  assert.equal(firstZoom(imagery), 0)
})

test('empty roots use a valid published opening box for framing only', async () => {
  const { browseFrame, extent } = await import('../src/cartography.ts')
  const box = [[1,2],[5,6]]
  for (const kind of ['REGION','AREA','SECTOR']) {
    const row = {kind,geometry:null,extent:null,details:{openingBounds:box}}
    const before = structuredClone(row)
    assert.deepEqual(extent([row]),[1,2,5,6])
    assert.deepEqual(row,before)
    for (const openingBounds of [undefined,[],box.slice().reverse(),[[NaN,2],[4,5]],[[0,0],[1,91]]])
      assert.equal(extent([{...row,details:{openingBounds}}]),null)
    for (const change of [{kind:'ROUTE'},{kind:'PARKING'},{view:{located:false}},{lifecycle:'ARCHIVED'}])
      assert.equal(browseFrame({...row,...change}),undefined)
  }
})

test('a segment frames every original vertex, never a point, enclosing area or derived connection', () => {
  const geometry = {type:'LineString',coordinates:[[3,2],[9,7],[6,1]]}
  const row = {kind:'PATH_SEGMENT',id:'s',revision:4,geometry,
    extent:{type:'Polygon',coordinates:[[[-10,-10],[10,-10],[10,10],[-10,-10]]]}}
  const record = {kind:row.kind,id:row.id,revision:row.revision,line:structuredClone(geometry)}
  for (const view of [undefined, {located:true}, {located:false,record}]) {
    const item = {...row,view}
    assert.equal(segmentLine(item),geometry)
    assert.deepEqual(extent([item]),[3,1,9,7])
  }
  for (const changed of [{id:'different'}, {kind:'APPROACH'}, {revision:3}, {stage:'ARCHIVED'}, {line:null},
    {line:{...geometry,coordinates:[[3,2],[8,7],[6,1]]}}]) {
    assert.equal(extent([{...row,view:{located:false,record:{...record,...changed}}}]),null)
  }
  for (const geometry of [null, {type:'Point',coordinates:[3,2]},
    ...[[],[[3,2]],[[3,2],null,[6,1]],[[3,2],[6,91]],[[3,2],[NaN,1]]].map(coordinates=>({type:'LineString',coordinates}))]) {
    assert.equal(extent([{...row,geometry,view:{located:true,record}}]),null)
  }
  assert.equal(extent([{...row,lifecycle:'ARCHIVED'}]),null)
  assert.equal(segmentLine({...row,kind:'APPROACH'}),undefined)
})

test('only a path filter or deliberate search adds other segments to ordinary arrival discovery', () => {
  for (const query of ['kind=PATH_SEGMENT','q=trail']) assert.ok(pathResults(new URLSearchParams(query)))
  for (const query of ['','q=+','bounds=1,2,3,4','within=sector','kind=APPROACH'])
    assert.equal(pathResults(new URLSearchParams(query)),false)
})
