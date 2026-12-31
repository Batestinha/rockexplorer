const {test}=process.env.VITEST?await import('vitest'):await import('node:test')
import assert from 'node:assert/strict'
import {mapGroups} from '../src/map-groups.ts'
import {placeMapViews} from '../src/album.ts'

const ref=(id,hash,mapId,page,extra={})=>({
  id,assetId:hash,kind:'SOURCE_MAP',status:'READY',sha256:hash.repeat(64),attribution:'Edition',
  source:{mapId,sourceId:'guide',sourceDocumentId:'chapter',role:'PAGE',page,order:0,...extra}
})
const spread=ref('spread','a','wide',8,{role:'FIGURE',joinedPages:[8,9],printedPage:83})
const linked=ref('guide-leaf:small:wide','b','wide',8)
const right=ref('right','c','wide',9,{printedPage:85})
const inset=ref('inset','d','small',8,{role:'FIGURE',crop:[0,0,.4,.4]})
const original=ref('original','b','small',8)
const other=ref('other','e','second',8,{role:'FIGURE',sourceDocumentId:'new'})
const another=ref('another','f','second',8,{sourceDocumentId:'new',printedPage:15})
const media=[right,original,spread,linked,inset,another,other]

test('group by explicit assignment across a shared scan, different editions and saved snapshots',()=>{
  for(const kind of ['REGION','AREA','SECTOR'])for(const rows of [media,[...media].reverse()]){
    const item={kind,details:{},view:{media},media:rows}
    for(const entry of [item,JSON.parse(JSON.stringify(item)),{...item,view:undefined}]){
      const views=placeMapViews(entry)
      const groups=mapGroups(entry,views)
      assert.equal(groups.size,7)
      for(const [id,members] of [['wide',[spread,linked,right]],['small',[inset,original]],['second',[other,another]]]){
        for(const m of members){
          const g=groups.get(m.id)
          assert.equal(g.mapId,id)
          assert.deepEqual(g.members.map(v=>v.id),members.map(v=>v.id))
          assert.equal(g.figure.id,members[0].id)
          assert.ok(g.members.every(v=>views.includes(v)))
        }
      }
      assert.notEqual(groups.get(original.id).number,groups.get(linked.id).number)
      assert.equal(groups.get('original').members[1].assetId,groups.get('spread').members[1].assetId)
      assert.equal(groups.get('another').members[1].source.printedPage,15)
    }
  }
})

test('missing, ambiguous and unrelated originals stay unlinked and available',()=>{
  const check=(members)=>{
    const entry={kind:'AREA',details:{},media:[...members,inset,original]}
    const views=placeMapViews(entry)
    assert.ok(views.some(m=>m.id==='spread'))
    assert.equal(mapGroups(entry,views).has('spread'),false)
  }
  for(const change of [{sourceDocumentId:'new'},{sourceId:'other'},{sourceId:undefined},
    {order:1},{mapId:'second'},{page:9},{role:'FIGURE'}])
    check([spread,right,{...linked,source:{...linked.source,...change}}])
  check([spread,right])
  check([spread,right,linked,{...linked,id:'alias'}])
  const legacy={kind:'AREA',details:{},media:[inset,original]}
  assert.equal(mapGroups(legacy,placeMapViews(legacy)).size,0)
  assert.deepEqual(placeMapViews(legacy).map(m=>m.id),['inset','original'])
  const projection={...legacy,media,view:{media:media.filter(m=>m!==inset)}}
  assert.equal(mapGroups(projection,placeMapViews(projection)).has('original'),false)
  const stale={...projection,view:{media:media.map(m=>m===linked?{...m,source:original.source}:m)}}
  assert.equal(mapGroups(stale,placeMapViews(stale)).has('spread'),false)
})
