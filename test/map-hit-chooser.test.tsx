import {renderToStaticMarkup} from 'react-dom/server'
import {expect,it} from 'vitest'
import {MapHitChooser} from '../src/MapHitChooser.js'
import type {MapHit} from '../src/map/map-hits.js'

it('binds duplicate place labels to the individual displayed hit IDs',()=>{
  const hits:MapHit[]=['west','east'].map(id=>({
    id,key:'place:'+id,kind:'PLACE',objectType:'AREA',name:'Twin',
    geometry:{type:'Point',coordinates:[0,0]}
  }))
  const html=renderToStaticMarkup(<MapHitChooser collection={{hits,truncated:false}}
    onSelect={()=>{}} onHighlight={()=>{}} onZoom={()=>{}}/>)
  const rows=html.match(/<button\b[^>]*\bmap-hit-choice\b[^>]*>/g)??[]
  expect(rows).toHaveLength(2)
  for(const [i,row] of rows.entries()){
    expect(row).toContain(`data-object-id="${hits[i]!.id}"`)
    expect(row).toContain('data-map-hit-kind="PLACE"')
  }
})
