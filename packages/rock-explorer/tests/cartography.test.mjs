const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import { firstZoom, mapStyle, overlayChoices, tileChoices } from '../src/cartography.ts'

const osm = { id: 'world', title: 'OSM', kind: 'vector', role: 'VECTOR_BASEMAP',
  vectorSchema: 'PROTOMAPS', revision: 'r1', tileSize: 256, minzoom: 0, maxzoom: 14, offlineAllowed: true }
const imagery = { ...osm, id: 'photos', kind: 'raster', role: 'IMAGERY_BASEMAP', vectorSchema: undefined }
const dem = { ...osm, id: 'dtm', kind: 'dem', role: 'LIDAR_DEM', encoding: 'terrarium', terrainPurpose: 'BOTH' }
const trails = { ...osm, id: 'walks', role: 'TRAIL_OVERLAY', sourceLayer: 'trails' }
const geology = { ...imagery, id: 'geology', role: 'GEOLOGY_OVERLAY', minzoom: 9, offlineAllowed: false }
const contours = { ...osm, id: 'height', role: 'LIDAR_CONTOURS', sourceLayer: 'contour' }
const parcels = { ...osm, id: 'parcels', role: 'THEMATIC_OVERLAY', sourceLayer: 'objects',
  overlay: { status: 'STALE', color: '#338833' } }
const style = (base, overlays = [], relief = false) => mapStyle(base, overlays, relief, 'https://app.test', () => '#111111')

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
  assert.deepEqual(Object.keys(flat.sources).sort(), ['base','places-data'])
  assert.equal(flat.terrain, undefined)
  const shade = style(osm, [dem])
  assert.equal(shade.terrain, undefined)
  assert.equal(shade.sources['overlay-dtm'].encoding, 'terrarium')
  assert.equal(shade.layers.find(l => l.type === 'hillshade').source, 'overlay-dtm')
  const tilted = style(imagery, [dem], true)
  assert.equal(tilted.terrain.source, 'elevation')
  assert.equal(tilted.sources.elevation.type, 'raster-dem')
  assert.deepEqual(tilted.sources.elevation.tiles, ['https://app.test/api/v1/explorer/tiles/dtm/r1/{z}/{x}/{y}'])
})

test('raster and vector overlays render beneath selectable records with provider fields', () => {
  const { sources, layers } = style(imagery, [contours, trails, parcels, geology])
  const index = id => layers.findIndex(l => l.id === id)
  assert.equal(sources['overlay-geology'].minzoom, 9)
  assert.ok(index('imagery') < index('overlay-geology'))
  assert.ok(index('overlay-geology') < index('overlay-height'))
  assert.ok(index('overlay-walks') < index('areas'))
  assert.equal(layers[index('overlay-height')]['source-layer'], 'contour')
  assert.equal(layers[index('fill-overlay-parcels')].paint['fill-color'], '#338833')
})

test('outdoor geometry and declared labels use their own schema', () => {
  const outdoor = { ...osm, vectorSchema: 'ROCKDEV_OUTDOOR_V1', labelSchema: 'topomare.rockdev.osm-labels.v1',
    labelMetadata: { vector_layers: [{ id: 'label_lines' }] } }
  const { layers } = style(outdoor)
  assert.ok(layers.some(l => l['source-layer'] === 'trails'))
  assert.ok(!layers.some(l => l['source-layer'] === 'label_points'))
  const names = layers.find(l => l['source-layer'] === 'label_lines')
  assert.equal(names.layout['symbol-placement'], 'line')
  assert.deepEqual(names.layout['text-field'], ['get','label_text'])
  assert.ok(style({ ...osm, vectorSchema: 'OPENMAPTILES' }).layers.some(l => l['source-layer'] === 'transportation'))
})

test('zoom guidance accounts for raster tile size without shifting vector tiles', () => {
  assert.equal(firstZoom(geology), 8)
  assert.equal(firstZoom({ ...geology, tileSize: 512 }), 9)
  assert.equal(firstZoom({ ...contours, minzoom: 9 }), 9)
  assert.equal(firstZoom(imagery), 0)
})
