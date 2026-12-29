const {test}=process.env.VITEST?await import('vitest'):await import('node:test')
import assert from 'node:assert/strict'
import {readSector,depicted,groupOriginal} from '../src/guide.ts'
import {photos,linkedSheet} from '../src/album.ts'

const raw={id:'a',kind:'PHOTO',status:'READY',sha256:'a'.repeat(64)}
const annotated={...raw,provider:'CATALOG',id:'guide-photo:'+'b'.repeat(64),sha256:'b'.repeat(64)}
const verdict={owner:'ROCKINGEST',schemaVersion:1,recipe:'topo-cleanup-v1',verificationId:'checked',
  originalSha256:raw.sha256,outputSha256:raw.sha256,outcome:'ALREADY_CLEAN'}
const side={...raw,id:'c',sha256:'c'.repeat(64)}
const holder={id:'rock',kind:'BOULDER',media:[raw,side,annotated],
  view:{media:[{...annotated,problemIds:['north','west']},{...side,problemIds:['west']}],children:[]},
  details:{originals:[{panels:[annotated.sha256],duplicates:[raw.sha256]}]}}

test('a confirmed guide pair is one photo without a blank alternate, independent angles keep their bindings',()=>{
  const slides=photos(holder)
  assert.deepEqual(slides.map(s=>s.id),[annotated.id,side.id])
  assert.equal(slides[0].background,undefined)
  assert.deepEqual(depicted(holder,slides[0]),['north','west'])
  assert.deepEqual(depicted(holder,slides[1]),['west'])
  assert.deepEqual(depicted(holder,{...side,sha256:raw.sha256}),[])
  assert.deepEqual(depicted(holder,{...side,crop:{}}),[])
  assert.ok(photos(holder,new Set([annotated.sha256])).some(s=>s.id===raw.id))
  assert.equal(photos({...holder,details:{}}).length,3)
})

test('a direct publication uses its bound background and keeps the published route identity',()=>{
  const topo={...annotated,kind:'TOPO',preparation:verdict,revisionId:'r',publication:{
    preparationEvidenceId:verdict.verificationId,originalSha256:raw.sha256,revisionId:'r',imageSha256:annotated.sha256,
    photoSha256:raw.sha256,routes:[{climbId:'west',number:4}]}}
  const background={...raw,provider:'CATALOG',preparation:verdict}
  const slides=photos({...holder,media:[background,topo],details:{}})
  assert.equal(slides.length,1)
  assert.equal(slides[0].background,background)
  assert.deepEqual(depicted(holder,slides[0]),['west'])
})

test('read every page with the same scope and reject inconsistent pages',async()=>{
  const path='/v1/explorer/items?within=sector&hideEmptyBoulders=true&mode=FLAT'
  const first={items:[{id:'one'}],revision:'1',offset:0,total:2}
  const last={...first,items:[{id:'two'}],offset:1}
  const load=next=>readSector(path,async url=>{
    if(url===path)return first
    assert.equal(url,path+'&offset=1')
    return next
  })
  assert.deepEqual((await load(last)).items,[...first.items,...last.items])
  for(const change of [{revision:'2'},{total:3},{offset:0},{items:[]},{items:first.items}])
    await assert.rejects(load({...last,...change}),/inventory changed/)
})

test('a missing parent background keeps the drawing that links to a cleaned child sheet',()=>{
  const sheet={...side,provider:'CATALOG',preparation:{...verdict,verificationId:'sheet',outputSha256:side.sha256,outcome:'CLEANED'}}
  const drawing={...annotated,kind:'TOPO',preparation:verdict,revisionId:'r',publication:{
    preparationEvidenceId:verdict.verificationId,originalSha256:raw.sha256,revisionId:'r',imageSha256:annotated.sha256,
    photoSha256:raw.sha256,routes:[{climbId:'west',number:1}]}}
  const item={...holder,media:[drawing,sheet],details:{},view:{children:[{id:'west',kind:'PROBLEM'}],
    media:[{...sheet,problemIds:['west']}]}}
  const slides=photos(item)
  assert.equal(slides.length,1)
  assert.deepEqual(linkedSheet(item,slides[0]),{id:'west',sha256:sheet.sha256})
  assert.deepEqual(photos({...item,media:[{...drawing,preparation:undefined},sheet]}),[])
})

test('hide a matched legacy background and retain independent source photographs',()=>{
  const original={...raw,imageView:{role:'ORIGINAL',originalSha256:raw.sha256}}
  const item={...holder,details:{},media:[original,annotated],view:{...holder.view,media:[...holder.view.media,{...original,problemIds:['north','west']}]}}
  const grouped=groupOriginal(item,photos(item))
  assert.equal(grouped.length,1)
  assert.equal(grouped[0].background,undefined)
  assert.deepEqual(depicted(item,grouped[0]),['north','west'])
  const unbound={...item,view:holder.view}
  assert.equal(groupOriginal(unbound,photos(unbound)).length,2)
  assert.equal(groupOriginal(unbound,[annotated,{...original,preparation:verdict}]).length,1)
  const independent={...item,view:{media:[...item.view.media,{...original,problemIds:['east']}]}}
  assert.equal(groupOriginal(independent,photos(independent)).length,2)
  assert.equal(groupOriginal(item,[original,annotated,side]).length,3)
  assert.equal(groupOriginal(item,[raw,annotated]).length,2)
})
