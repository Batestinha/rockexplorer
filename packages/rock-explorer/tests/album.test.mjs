const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {depicted} from '../src/guide.ts'
import {toneQuery} from '../src/photo-tone.ts'
import {linkedTopo,topoKey} from '../src/album.ts'
import {markedView,guideKey,pairedOriginal,fullFrames,originalFallback,guideAlbum,placeMapViews,printedMembers,printedNumber,printedPhoto,photos,photoPanels,splitPhoto,preferPanels,linkedSheet,sameNumbering,coversNumbering} from '../src/album.ts'

const raw='a'.repeat(64), output='b'.repeat(64), published='c'.repeat(64)
const original={kind:'PHOTO',id:'raw',status:'READY',sha256:raw,provider:'CATALOG'}
const clean={...original,id:'clean',sha256:output,
  imageView:{role:'CLEANED',originalSha256:raw,processing:'PENDING'},
  preparation:{owner:'ROCKINGEST',schemaVersion:1,recipe:'topo-cleanup-v1',verificationId:'checked',outcome:'CLEANED',originalSha256:raw,outputSha256:output}}
const render={...original,id:'render',kind:'TOPO',sha256:published,revisionId:'r',
  preparation:clean.preparation,publication:{preparationEvidenceId:'checked',revisionId:'r',imageSha256:published,originalSha256:raw,photoSha256:output,
    routes:[{climbId:'one',start:[40,100],number:1},{climbId:'other',start:[40,300],number:4}]}}
const item={kind:'PROBLEM',id:'other',details:{mediaOrder:['raw','alias','clean']},
  media:[original,clean,{...original,sha256:output,id:'alias'},render]}

test('published cleaned topo replaces page, aliases and background, falling back only when necessary',()=>{
  const ids=(input,failed)=>photos(input,failed).map(m=>m.id)
  assert.deepEqual(ids(item),['render'])
  assert.deepEqual(ids(item,new Set([published])),['raw'])
  assert.deepEqual(ids(item,new Set([published,output])),['raw'])
  assert.deepEqual(ids({...item,media:[original,{...clean,status:'PENDING'}]}),['raw'])
  assert.deepEqual(ids({...item,media:[original,clean,{...render,revisionId:'old'}]}),['raw'])
  assert.deepEqual(ids({...item,media:[original,clean,{...render,publication:{...render.publication,photoSha256:raw}}]}),['raw'])
})

test('retain original source maps, map figures, documentary images and unrelated viewpoints',()=>{
  const extra=[{...original,kind:'SOURCE_MAP',id:'page',source:{role:'PAGE'}},
    {...original,kind:'SOURCE_MAP',id:'figure',source:{role:'FIGURE'}},
    {...original,id:'caption',documentaryPhoto:{}},{...original,id:'other',sha256:'d'.repeat(64)}]
  const result=photos({...item,media:[...item.media,...extra]})
  assert.deepEqual(result.map(m=>m.id),['render','page','figure','caption','other'])
  assert.ok(result.slice(1,4).every(m=>!m.inspect))
})

test('prioritize a bound drawing over a bare sheet until individual topos replace it',()=>{
  const drawing={...original,id:'drawing',kind:'GUIDE_DRAWING'}
  const view={children:[{kind:'PROBLEM',id:'one'}],media:[clean,drawing].map(m=>({...m,problemIds:['one']}))}
  const separate={...render,preparation:{...clean.preparation,outcome:'ALREADY_CLEAN',originalSha256:'d'.repeat(64),outputSha256:'d'.repeat(64)},publication:{...render.publication,originalSha256:'d'.repeat(64),photoSha256:'d'.repeat(64)}}
  const holder={kind:'BOULDER',id:'rock',media:[clean,drawing,separate],view,details:{}}
  assert.deepEqual(photos(holder).map(m=>m.id),['render'])
  assert.deepEqual(photos({...holder,media:[clean,drawing]}).map(m=>m.id),['drawing'])
})

test('split photo rows from captions, select by verified route start, and retain the correct printed numbers',()=>{
  const width=400,height=400, pixels=new Uint8ClampedArray(width*height*4).fill(255)
  for(let y=5;y<395;y++) for(let x=5;x<395;x++){
    if(Math.abs(y-200)<4 || Math.abs(x-200)<4)continue
    const v=x<200?(x+y)%2*90:170
    pixels.fill(v,4*(width*y+x),4*(width*y+x)+3)
  }
  const panels=photoPanels(pixels,width,height)
  assert.equal(panels.length,2)
  // Route ink crosses both the lower border and the right edge.
  for(let i=193;i<=198;i++) for(const j of [40*width+i,i*width+40])pixels.set([255,0,227,255],j*4)
  const [ink]=photoPanels(pixels,width,height,['#ff00e3'])
  assert.ok(ink.x+ink.width>=199/400 && ink.y+ink.height>=199/400)
  const sheet={width,height,panels},image=photos(item)[0]
  const selected=splitPhoto(item,image,sheet)
  assert.equal(selected.length,1)
  assert.equal(selected[0].crop,panels[1])
  assert.deepEqual(selected[0].publication.routes.map(r=>r.number),[4])
  assert.equal(splitPhoto({...item,kind:'BOULDER'},image,sheet).length,2)
  assert.equal(splitPhoto({...item,details:{climb:{drawings:[{photoSha256:output,points:[{x:.22,y:.9}]}]}}},
    {...clean,inspect:true},sheet)[0].crop,panels[1])
  assert.deepEqual(photoPanels(pixels.fill(80),width,height),[])
})

test('a boulder can use a cleaned child panel while preserving separate climbs and maps',()=>{
  const older={...render,id:'older',publication:{...render.publication,routes:[{climbId:'other',number:20}]}}
  const panel={...render,cleaned:true,crop:{},publication:{...render.publication,routes:[render.publication.routes[1]]}}
  const map={...original,kind:'SOURCE_MAP'}
  const holder={kind:'BOULDER',media:[clean],view:{children:[{id:'other'}],media:[{...clean,problemIds:['other']}]}}
  assert.deepEqual(linkedSheet(holder,older),{id:'other',sha256:output})
  assert.equal(linkedSheet(holder,render),undefined)
  assert.equal(linkedSheet(holder,panel),undefined)
  assert.deepEqual(preferPanels([older,panel,render,map]),[older,render,map])
  assert.deepEqual(preferPanels([older,render,map]),[older,render,map])
})

test('sector uses only the authorized spread, individual climbs and distinct rock views',async()=>{
  const {guideAlbum}=await import('../src/album.ts')
  const pic=(id,c)=>({...original,id,sha256:c.repeat(64)})
  const map=(n,c,role='PAGE')=>({...pic(n+role,c),kind:'SOURCE_MAP',source:{role,page:n,mapId:String(n)}})
  const visuals=[{kind:'spread',maps:['1','2'],pages:[1,2],inputs:[map(1,'d').sha256,map(2,'e').sha256],sha:pic('spread','f').sha256},
    {kind:'panel',original:raw,inputs:[published],sha:pic('panel','1').sha256,index:1,
      duplicates:[pic('dup','2').sha256],links:[{id:'one',number:1,x:25,y:17}]}]
  const sector={id:'s',kind:'SECTOR',details:{guideVisuals:visuals},media:[original,render,map(1,'d'),map(2,'e'),map(1,'3','FIGURE'),
    map(3,'4'),map(3,'5','FIGURE'),pic('spread','f'),pic('panel','1')]}
  const rows=[{id:'one',parentId:'b',kind:'PROBLEM'},{id:'b',parentId:'s',kind:'BOULDER',details:{},
    media:[pic('dup','2'),pic('other-view','6'),original,render]}]
  const slides=guideAlbum(sector,rows)
  assert.deepEqual(slides.map(s=>s.id),['spread','3FIGURE','panel','other-view'])
  assert.deepEqual(slides[2].publication.routes,[{climbId:'one',number:1,start:[25,17]}])
  assert.equal(slides[2].rock,'b')
  assert.deepEqual(guideAlbum(sector,rows,new Set(['f'.repeat(64)])).filter(s=>s.kind==='SOURCE_MAP').map(s=>s.id),
    ['1FIGURE','2PAGE','3FIGURE'])
  const empty={...sector,media:[],details:{}}
  assert.deepEqual(guideAlbum(empty,[]),[])
  assert.deepEqual(guideAlbum(empty,rows).filter(s=>s.kind==='SOURCE_MAP'),[])
})

test('numbering follows the exact publication across a sheet, a climb and a sector',async()=>{
  const {guideAlbum}=await import('../src/album.ts')
  const ids=['bubble','trinca','puro']
  const routes=nums=>nums.map((number,i)=>({climbId:ids[i],number,start:[50+i*100,200]}))
  const localHash='4'.repeat(64), panelHash='5'.repeat(64)
  const local={...render,id:'local',sha256:localHash,preparation:{...clean.preparation,outcome:'ALREADY_CLEAN',originalSha256:'6'.repeat(64),outputSha256:'6'.repeat(64)},publication:{...render.publication,
    imageSha256:localHash,originalSha256:'6'.repeat(64),photoSha256:'6'.repeat(64),routes:routes([1,2,3])}}
  const page={...render,publication:{...render.publication,routes:routes([1,7,9])}}
  const panel={...page,cleaned:true,crop:{}}
  const sheet={...page,publication:{...page.publication,routes:[...page.publication.routes,{climbId:'elsewhere',number:2}]}}
  assert.equal(coversNumbering(local,sheet),false)
  assert.equal(coversNumbering(panel,sheet),true)
  assert.equal(sameNumbering(panel,sheet),false)
  assert.equal(sameNumbering(local,panel),false)
  assert.deepEqual(preferPanels([panel,local]),[local])
  assert.deepEqual(preferPanels([panel]),[panel])
  const swapped={...panel,publication:{...panel.publication,routes:routes([1,3,2])}}
  assert.equal(sameNumbering(local,swapped),false)
  const equal={...panel,publication:{...panel.publication,routes:routes([1,2,3]).reverse()}}
  assert.equal(sameNumbering(local,equal),true)
  assert.deepEqual(preferPanels([local,equal]),[equal])
  const visual={kind:'panel',original:raw,inputs:[published],sha:panelHash,index:1,duplicates:[localHash],
    links:page.publication.routes.map(r=>({id:r.climbId,number:r.number,x:r.start[0],y:r.start[1]}))}
  const sector={id:'s',kind:'SECTOR',details:{guideVisuals:[visual]},media:[page,{...original,id:'panel',sha256:panelHash}]}
  const rows=[...ids.map(id=>({id,parentId:'b',kind:'PROBLEM'})),
    {id:'b',parentId:'s',kind:'BOULDER',details:{},media:[local]}]
  const [slide,...rest]=guideAlbum(sector,rows)
  assert.equal(rest.length,0)
  assert.equal(slide.sha256,localHash)
  assert.deepEqual(slide.publication.routes,routes([1,2,3]))
  assert.equal(guideAlbum(sector,rows,new Set([localHash]))[0].sha256,panelHash)
  assert.equal(guideAlbum(sector,rows,new Set([panelHash]))[0].sha256,localHash)
  assert.equal(guideAlbum(sector,[])[0].sha256,panelHash)
  rows[0].parentId='another'
  assert.equal(guideAlbum(sector,rows)[0].sha256,panelHash)
})

test('printed panels retain local numbers and require a matching visible binding',()=>{
  const m={...original,id:'guide-photo:'+raw}
  const view={record:{printedLabel:'7′'},media:[{id:m.id,sha256:raw,problemIds:['c','d']}]}
  const row={...item,id:'c',parentId:'b',view,media:[m]}
  assert.equal(printedPhoto(m),true)
  assert.equal(photos(row)[0].inspect,false)
  assert.deepEqual(printedMembers(row,m),['c','d'])
  assert.equal(printedNumber(row,'b',m),'7′')
  const label=printedLabel=>printedNumber({...row,view:{...view,record:{printedLabel}}},'b',m)
  assert.equal(label('Ñ'),'Ñ')
  assert.equal(label('7″'),'7″')
  assert.equal(label('7″x'),undefined)
  assert.equal(printedNumber(row,'other',m),undefined)
  assert.equal(printedNumber({...row,id:'e'},'b',m),undefined)
  assert.equal(printedNumber({...row,view:undefined},'b',m),undefined)
  assert.equal(printedNumber({...row,details:{verification:{unverified:[{field:'printedLabel'}]}}},'b',m),undefined)
  assert.deepEqual(printedMembers(row,{...m,sha256:output}),[])
  assert.deepEqual(printedMembers(row,{...m,provider:'ROCKDEV'}),[])
  assert.deepEqual(printedMembers(row,{...m,documentaryPhoto:{}}),[])
  view.media[0].problemIds=['d','d']
  assert.deepEqual(printedMembers(row,m),[])
})

test('numbered views lead on a boulder and its problems, retaining the bare photos as fallback',()=>{
  const marked={...original,id:'guide-photo:'+output,sha256:output}
  const link={id:marked.id,sha256:output,problemIds:['other']}
  const rock={...item,id:'rock',kind:'BOULDER',media:[original,marked],view:{media:[link]}}
  const ids=(r,failed)=>photos(r,failed).map(m=>m.id)
  assert.deepEqual(ids(rock),[marked.id,'raw'])
  assert.deepEqual(ids({...rock,kind:'PROBLEM',id:'other'}),[marked.id,'raw'])
  assert.deepEqual(ids({...rock,kind:'PROBLEM',id:'unrelated'}),['raw',marked.id])
  assert.deepEqual(ids({...rock,view:{media:[]}}),['raw',marked.id])
  assert.deepEqual(ids(rock,new Set([output])),['raw'])
  // An alias of the cleaned bytes cannot reappear as a guide photo.
  assert.deepEqual(ids({...rock,media:[...rock.media,render]}),['render'])
  const sector={id:'s',kind:'SECTOR',media:[],details:{}}
  assert.deepEqual(guideAlbum(sector,[{...rock,parentId:'s'}]).map(m=>m.id),[marked.id,'raw'])
})

test('original preview covers bare and missing photos, never maps or a marked view',()=>{
  const ref={book:'guide',page:15,raster:'page'}
  const holder={id:'rock',kind:'BOULDER',details:{originals:[ref]},media:[original]}
  const preview=(row,failed)=>originalFallback(row,photos(row,failed))
  assert.equal(preview(holder),ref)
  assert.equal(preview({...holder,media:[]}),ref)
  assert.equal(preview({...holder,details:{}}),undefined)
  for(const kind of ['SECTOR','AREA','REGION']) assert.equal(preview({...holder,kind}),undefined)
  const marked={...holder,media:item.media}
  assert.equal(preview(marked),undefined)
  assert.equal(preview(marked,new Set([published])),undefined)
  assert.equal(preview({...marked,id:'other',kind:'ROUTE'}),undefined)
  assert.equal(preview({...marked,id:'unmarked',kind:'ROUTE'}),ref)
  const crop={...original,sha256:'f'.repeat(64),id:'guide-photo:'+'f'.repeat(64)}
  const row={...marked,kind:'PROBLEM',id:'unmarked',media:[...marked.media,crop],
    view:{media:[{...crop,problemIds:['unmarked']}]}}
  assert.equal(preview(row),undefined)
  assert.equal(photos(row)[0].id,crop.id)
  assert.equal(preview({...row,view:{media:[]}}),ref)
})

test('sector and holder restore each pre-cleanup photo without replacing a marked sibling',()=>{
  const marked={...original,sha256:'d'.repeat(64),id:'guide-photo:'+'d'.repeat(64)}
  const rock={kind:'BOULDER',id:'rock',parentId:'s',details:{originals:[{raster:'sector'}]},
    media:[clean,original,marked],view:{media:[{...marked,problemIds:['other']}]}}
  const sector={kind:'SECTOR',id:'s',details:{},media:[]}
  const slides=guideAlbum(sector,[rock])
  assert.deepEqual(slides.map(m=>m.sha256),[marked.sha256,raw])
  assert.equal(slides[1].beforeCleanup,true)
  assert.equal(slides[1].rock,rock.id)
  assert.equal(photos(rock)[1].sha256,raw)
  assert.equal(photos({...rock,media:[original,clean,{...render,publication:{...render.publication,routes:[]}}]})[0].sha256,raw)
  assert.equal(photos({...rock,media:[original,clean,render]})[0].sha256,published)
  assert.equal(originalFallback(rock,photos({...rock,media:[original,clean]})),undefined)
  assert.equal(originalFallback(rock,photos({...rock,media:[clean]})).raster,'sector')
})

test('only approved matching crops use the full source image, once, and never replace a publication',()=>{
  const frame={raster:'full',title:'Uncut'}
  const holder={details:{originals:[{frames:{[raw]:frame,[output]:frame,[published]:frame}}]}}
  const imgs=[{...original,inspect:true},clean,render]
  const views=fullFrames(holder,imgs,new Set())
  assert.equal(views.length,2)
  assert.equal(views[0].frame,frame)
  assert.equal(views[0].inspect,false)
  assert.equal(views[1],render)
  assert.deepEqual(fullFrames(holder,imgs,new Set(['full'])),imgs)
})

test('confirmed panels follow source order and suppress only proven duplicates while both load',()=>{
  const marked=sha=>({id:'guide-photo:'+sha,sha256:sha,provider:'CATALOG',kind:'PHOTO',status:'READY'})
  const pictures=[marked(output),marked(published)]
  const old={...original,provider:'ROCKDEV',imageView:{role:'ORIGINAL'}}
  const rock={id:'r',kind:'BOULDER',media:[old,...pictures],details:{originals:[{panels:[published,output],duplicates:[raw]}]},
    view:{media:pictures.map(p=>({...p,problemIds:['x']}))}}
  assert.deepEqual(photos(rock).map(s=>s.sha256),[published,output])
  assert(photos(rock,new Set([output])).some(s=>s.sha256===raw))
  assert(photos({...rock,details:{}}).some(s=>s.sha256===raw))
})

test('never expose a stripped background when original and redraw are unavailable',()=>{
  assert.deepEqual(photos(item,new Set([published,raw])),[])
  assert.deepEqual(photos({...item,media:[clean]}),[])
  const untouched={...clean,preparation:{...clean.preparation,outcome:'ALREADY_CLEAN'}}
  assert.deepEqual(photos({...item,media:[untouched]}).map(m=>m.id),['clean'])
})

test('verified photo swaps preserve owner, original printed numbering and complete membership',()=>{
  const source={...original,id:'guide-photo:'+raw}
  const ids=['one','other']
  const routes=render.publication.routes.map(r=>({...r,inkPixels:8,labelDrawn:true}))
  const show=(updates={},failed)=>photos({...item,kind:'BOULDER',id:'rock',
    view:{media:[{...source,problemIds:ids}]},media:[source,clean,
      {...render,publication:{...render.publication,expectedClimbIds:ids,routes,...updates}}]},failed)
  const [slide]=show()
  assert.equal(slide.id,'render')
  assert.deepEqual(pairedOriginal({...slide,rock:'rock'}),{...source,beforeCleanup:true,rock:'rock'})
  assert.equal(show({},new Set([published]))[0].id,source.id)
  for(const updates of [{routes:routes.slice(1),expectedClimbIds:['other']},{expectedClimbIds:['one','one']},
    {routes:routes.map(r=>({...r,inkPixels:0}))},{routes:routes.map(r=>({...r,labelDrawn:false}))}]){
    assert.equal(show(updates)[0].id,source.id)
  }
})

test('joined maps use one page numbering system and fall back to both originals',()=>{
  const map=(role,page,printedPage,c)=>({...original,id:c,kind:'SOURCE_MAP',sha256:c.repeat(64),
    source:{role,page,printedPage,mapId:'joined'}})
  const figure=map('FIGURE',4,422,'a')
  const left=map('PAGE',4,422,'b')
  const right=map('PAGE',5,423,'c')
  const place={kind:'SECTOR',media:[right,figure,left],details:{}}
  assert.deepEqual(photos(place).map(m=>m.pages),[[422,423]])
  assert.deepEqual(photos(place,new Set([figure.sha256])).map(m=>m.id),['b','c'])
  delete right.source.printedPage
  assert.deepEqual(photos(place).map(m=>m.pages),[[4,5]])
})

test('sector panoramas bind numbered routes and lettered problems across views',()=>{
  const image={...original,id:'guide-photo:'+raw}
  const itemFor=(id,kind,printedLabel,problemIds,parentId)=>({...item,id,kind,parentId,
    view:{record:{printedLabel},media:[{id:image.id,sha256:raw,problemIds}]},media:[image]})
  const ids=Array.from({length:48},(_,i)=>String(42+i))
  const sector=itemFor('sport','SECTOR',null,ids)
  const route=itemFor('89','ROUTE','89',ids,'sport')
  const trad=itemFor('66','ROUTE','66',ids,'trad')
  assert.equal(printedNumber(route,'sport',image),'89')
  assert.equal(printedNumber(trad,'sport',image),undefined)
  assert.equal(printedNumber(trad,'sport',image,sector),'66')
  assert.equal(printedNumber(trad,'sport',image,route),'66')
  assert.equal(printedNumber(trad,'sport',image,itemFor('sport','SECTOR',null,ids.slice(0,40))),undefined)
  assert.equal(printedNumber(itemFor('a','PROBLEM','A',['a'],'blocks'),'blocks',image),'A')
  assert.deepEqual(printedMembers(itemFor('a','SECTOR',null,Array.from({length:65},(_,i)=>String(i))),image),[])
})
test('map key only links unique reviewed numbers belonging to the displayed page and sector',()=>{
  const map={kind:'SOURCE_MAP',source:{printedPage:170}}
  const sector={id:'s',kind:'SECTOR',media:[map]}
  const rock=n=>({parentId:'s',kind:'BOULDER',name:'Boulder '+n,id:String(n),description:'Guide map p. 170 · '+n+'. Example'})
  const rows=[rock(10),rock(3),rock(2),{...rock(3),id:'copy'},{...rock(4),parentId:'different'},
    {...rock(5),name:'Boulder 6'},{...rock(7),description:''}]
  assert.deepEqual(guideKey(sector,map,rows).map(x=>x.number),[2,10])
  assert.deepEqual(guideKey(sector,{...map,source:{printedPage:103}},rows),[])
  assert.deepEqual(guideKey({...sector,media:[map,map]},map,rows),[])
  assert.deepEqual(guideKey(sector,{...map,pages:[170,171]},rows),[])
})

test('unverified native crops never win a slide, legend, line toggle or sector panel',()=>{
  const crop={...original,provider:'ROCKDEV',imageView:{role:'ORIGINAL',processing:'READY',originalSha256:raw}}
  const old={...render,preparation:undefined,publication:{...render.publication,originalSha256:raw,photoSha256:raw,preparationEvidenceId:null}}
  for(const m of [old,{...old,preparation:clean.preparation},{...render,preparation:undefined},
    {...render,preparation:{...clean.preparation,outcome:'ORIGINAL_PRESERVED'}},
    {...render,publication:{...render.publication,preparationEvidenceId:'stale'}},
    {...render,publication:{...render.publication,originalSha256:output}}]){
    const media=[crop,clean,m]
    const [slide,...rest]=photos({...item,media})
    assert.equal(rest.length,0)
    assert.equal(slide.sha256,raw)
    assert.ok(!slide.background && !slide.publication)
    const panel={...original,id:'panel',sha256:'9'.repeat(64)}
    const sector={kind:'SECTOR',media:[...media,panel],details:{guideVisuals:[{kind:'panel',index:0,original:raw,
      inputs:[published],sha:panel.sha256,links:[{id:'one',number:1,x:1,y:2}]}]}}
    assert.deepEqual(guideAlbum(sector,[]).map(m=>m.sha256),[raw])
  }
  assert.ok(!photos({...item,media:[crop,render]})[0].background)
  assert.equal(photos(item)[0].background.sha256,output)
})

test('guide overlays use exact per-panel identities with no clean-only slide or mismatched labels',()=>{
  const duplicate='e'.repeat(64),otherAngle='f'.repeat(64)
  const older={...original,provider:'ROCKDEV',id:'legacy',sha256:duplicate}
  const angle={...original,id:'side',sha256:otherAngle}
  const layer={revisionId:'r',imageSha256:published,photoSha256:output,cropSources:{old:duplicate},lines:[
    {climbId:'one',label:'7',points:[{x:.2,y:.25},{x:.3,y:.1}]},
    {climbId:'other',label:'7',points:[{x:.2,y:.75},{x:.3,y:.6}]}]}
  const panel={imageSha256:published,box:[0,200,200,400],imageSize:[400,400],links:[{id:'other',number:4}],duplicates:['old']}
  const input={...item,media:[...item.media,older,angle],details:{guidePanels:[panel],guideLayers:[layer]}}
  const [digital,side,...rest]=photos(input)
  assert.equal(rest.length,0)
  assert.equal(side.id,'side')
  assert.deepEqual(digital.layer,[layer.lines[1]])
  assert.equal(digital.publication.routes[0].number,4)
  assert.equal(pairedOriginal(digital).sha256,raw)
  assert.deepEqual(pairedOriginal(digital).crop,digital.crop)
  for(const missing of [raw,published,output]){
    const fallback=photos(input,new Set([missing]))
    assert.ok(!fallback.some(m=>m.sha256===output))
    assert.ok(fallback.some(m=>m.id==='side'))
  }
  for(const change of [{revisionId:'old'},{photoSha256:raw},{lines:[]},{lines:[layer.lines[0],layer.lines[0]]}]){
    const stale=photos({...input,details:{...input.details,guideLayers:[{...layer,...change}]}})
    assert.ok(stale.every(m=>!m.layer))
    assert.ok(stale.some(m=>m.id==='legacy'))
  }
})

test('a signed face replaces only its matching catalogue panel on a multi-face holder',()=>{
  const top={imageSha256:published,imageSize:[400,400],box:[0,0,200,200],links:[{id:'one',number:1}]}
  const bottom={...top,box:[0,200,200,400],links:[{id:'other',number:4}]}
  const layer={revisionId:'r',imageSha256:published,photoSha256:output,
    reviewed:[{...bottom,legacy:'unused',order:['other']}],lines:[
      {climbId:'one',label:'3',points:[{x:.2,y:.25},{x:.3,y:.1}]},
      {climbId:'other',label:'7',points:[{x:.2,y:.75},{x:.3,y:.6}]}]}
  const holder={...item,id:'holder',kind:'BOULDER',view:{children:[{id:'one'},{id:'other'}]},
    details:{guidePanels:[bottom,top],guideLayers:[layer]}}
  assert.deepEqual(photos(holder).map(s=>[s.crop?.y,s.layer?.[0].label,!!s.reviewed]),
    [[0,'3',false],[.5,'7',true]])
  holder.details.guidePanels=[bottom]
  assert.deepEqual(photos(holder).map(s=>s.id),['render'])
})

test('legacy sheets use guide labels only with all paths on the displayed panel',()=>{
  const geometry={revisionId:'r',imageSha256:published,photoSha256:output,lines:[
    {climbId:'one',label:'1a',points:[{x:.2,y:.25},{x:.3,y:.1}]},
    {climbId:'other',label:'2',points:[{x:.2,y:.75},{x:.3,y:.6}]}]}
  const input={...item,details:{guideLayers:[geometry]}}
  const [slide]=photos(input)
  const sheet={width:400,height:400,panels:[]}
  assert.deepEqual(splitPhoto(input,slide,sheet)[0].layer,geometry.lines)
  sheet.panels=[{x:0,y:.5,width:.5,height:.5}]
  assert.deepEqual(splitPhoto(input,slide,sheet)[0].layer,[geometry.lines[1]])
  geometry.lines.pop()
  assert.equal(splitPhoto(input,slide,sheet)[0].layer,undefined)
})

test('cliff illustrations preserve repeated routes and require the exact panel legend on both records',()=>{
  const images=[raw,output].map(sha256=>({...original,id:'guide-plate:'+sha256,sha256}))
  const links=images.map((m,i)=>({...m,problemIds:i?['r']:['n','r']}))
  const holder={...item,id:'cliff',kind:'CLIFF',media:images,view:{media:links}}
  const climb={...holder,id:'r',parentId:'cliff',kind:'ROUTE',view:{media:links,record:{printedLabel:'X10'}}}
  assert.deepEqual(photos(holder).map(m=>m.id),images.map(m=>m.id))
  for(const m of images)assert.equal(printedNumber(climb,'cliff',m,holder),'X10')
  const mismatch={...holder,view:{media:[{...links[0],problemIds:['r','n']}]}}
  assert.equal(printedNumber(climb,'cliff',images[0],mismatch),undefined)
  assert.equal(printedNumber({...climb,parentId:'elsewhere'},'cliff',images[0],holder),undefined)
})

test('one additional source panel keeps the lead view and independent ordered marks online and saved',()=>{
  const sha256='d'.repeat(64),revisionId='web-panel:'+'e'.repeat(64)
  const plate={...original,sha256,id:'guide-plate:'+sha256,revisionId,assetId:'indexed'}
  const link={id:plate.id,assetId:plate.assetId,kind:'PHOTO',status:'READY',sha256,problemIds:['other','one'],versionId:revisionId}
  const holder={...item,id:'face',parentId:'sector',kind:'CLIFF',media:[plate,...item.media],view:{media:[link]}}
  const route=(id,printedLabel)=>({...holder,kind:'ROUTE',id,parentId:holder.id,
    view:{media:[link],record:{printedLabel}}})
  const current=[holder,route('other','1'),route('one','9')]
  for(const [face,older,newer] of [current,JSON.parse(JSON.stringify(current))]){
    for(const entry of [face,older,newer]){
      const slides=photos(entry)
      assert.deepEqual(slides.map(m=>m.id),[render.id,plate.id])
      assert.equal(slides[0].publication.routes.find(r=>r.climbId==='other').number,4)
      assert.deepEqual(printedMembers(entry,slides[1]),['other','one'])
      assert.equal(photos(entry,new Set([plate.sha256]))[0].id,render.id)
      assert.equal(photos({...entry,media:[plate,original]})[0].id,original.id)
      assert.equal(photos({...entry,media:[plate]})[0].id,plate.id)
    }
    assert.equal(printedNumber(older,face.id,plate,face),'1')
    assert.equal(printedNumber(newer,face.id,plate,face),'9')
    assert.deepEqual(printedMembers(older,{...plate,revisionId:null}),[])
    for(const change of [{versionId:undefined},{versionId:'web-panel:'+raw},{assetId:'other'},
      {status:'ARCHIVED'},{kind:'TOPO'},{documentaryPhoto:{}},{problemIds:['one','other']}]){
      const stale={...older,view:{...older.view,media:[{...link,...change}]}}
      assert.equal(printedNumber(stale,face.id,plate,face),undefined)
    }
    const ref={book:'guide',page:5,raster:'preview'}
    const bare={...face,details:{originals:[ref]},media:[original,plate]}
    assert.equal(originalFallback(bare,photos(bare)),ref)
    const sector={id:'sector',kind:'SECTOR',media:[],details:{}}
    const inherited=guideAlbum(sector,[face]).find(m=>m.id===plate.id)
    assert.equal(inherited.rock,face.id)
    assert.equal(printedNumber(older,inherited.rock,inherited,face),'1')
    assert.equal(printedNumber(older,inherited.rock,inherited,sector),undefined)
  }
})

test('a verified developer photo remains whole alongside a guide scan, including on an individual climb',()=>{
  const photoSha256='7'.repeat(64),imageSha256='8'.repeat(64),photoId='camera',documentId='doc',revisionId='rev'
  const view={id:photoId,processing:'READY',originalSha256:photoSha256}
  const camera={...original,provider:'ROCKDEV',id:photoId,sha256:photoSha256,imageView:{...view,role:'ORIGINAL'}}
  const drawing={...camera,id:documentId,kind:'TOPO',revisionId,sha256:imageSha256,imageView:{...view,role:'PROCESSED'},
    publication:{viewId:photoId,revisionId,imageSha256,photoSha256,originalSha256:photoSha256,preparationEvidenceId:null,
      expectedClimbIds:['other'],routes:[{climbId:'other',number:1,inkPixels:15,labelDrawn:true}]}}
  const link={photoSha256,imageSha256,photoId,documentId,revisionId}
  const rock={...item,kind:'BOULDER',id:'boulder',media:[camera,original,drawing,clean,render],
    details:{originalPhotoTopos:[link]}}
  // The archival mark has the same number as a different digital route.
  const plate={...original,id:'guide-plate:'+raw,problemIds:['archive'],attribution:'https://example.test/guide · Gallery 1 · Entry 2 · Original'}
  const cliff={...rock,kind:'CLIFF',id:'face',media:[plate,drawing,camera],view:{media:[plate,drawing,camera]},
    details:{...rock.details,mediaOrder:[documentId,photoId,plate.id]}}
  const route={...item,kind:'ROUTE',parentId:'face',id:'archive',media:[plate],view:{media:[plate],record:{printedLabel:'1'}}}
  const slides=photos(cliff)
  assert.deepEqual(slides.map(s=>s.id).sort(),[plate.id,documentId].sort())
  assert.equal(pairedOriginal(slides.find(s=>s.id===documentId)).id,photoId)
  assert.equal(printedNumber(route,cliff.id,plate,cliff),'1')
  assert.equal(printedNumber({...route,id:'other'},cliff.id,plate,cliff),undefined)
  assert.equal(photos(route)[0].attribution,plate.attribution)
  for(const row of [rock,{...rock,kind:'PROBLEM',id:'other'}]){
    const slides=photos(row)
    assert.deepEqual(slides.map(s=>s.id).sort(),[documentId,'render'])
    const slide=slides.find(s=>s.id===documentId)
    assert.equal(slide.inspect,false)
    assert.equal(pairedOriginal(slide).id,photoId)
    assert.equal(linkedSheet(row,slide),undefined)
    assert.deepEqual(photos(row,new Set([imageSha256])).map(s=>s.id).sort(),[photoId,'render'])
  }
  for(const changed of [{revisionId:'stale'},{photoId:'other'},{imageSha256:published},{photoSha256:raw}])
    assert.deepEqual(photos({...rock,details:{originalPhotoTopos:[{...link,...changed}]}}).map(m=>m.id).sort(),[photoId,'render'])
  assert.deepEqual(photos({...rock,media:[camera,drawing,original,{...render,preparation:undefined}]}).map(m=>m.id).sort(),[documentId,'raw'])
})

test('only an attested upload may stand alone beside a guide topo, even with no drawing',()=>{
  const legacy={...original,provider:'ROCKDEV',id:'old',sha256:'d'.repeat(64),imageView:{role:'ORIGINAL'}}
  const camera={...legacy,id:'camera',sha256:'e'.repeat(64)}
  const input={...item,media:[...item.media,legacy,camera],
    details:{uploadedPhotos:[{id:camera.id,sha256:camera.sha256},{id:'old',sha256:raw}]}}
  const result=photos(input)
  assert.deepEqual(result.map(m=>m.id),['render','camera'])
  assert.equal(result[1].inspect,false)
  assert.deepEqual(photos({...input,media:[camera]}).map(m=>m.id),['camera'])
  assert.deepEqual(photos({...input,details:{uploadedPhotos:[]}}).map(m=>m.id),['render'])
})

test('one reviewed frame spans neighbouring routes, preserves order, and never leaks an unpaired asset',()=>{
  const [detail,marked]=['d','e'].map(c=>({...original,id:'guide-frame:'+c.repeat(64),sha256:c.repeat(64)}))
  const lines=['other','one'].map((climbId,i)=>({climbId,label:String(8-i),points:[{x:.2+i*.2,y:.6},{x:.3,y:.1}]}))
  const frame={clean:detail.sha256,original:marked.sha256,size:[1600,1200],lines}
  const layer={revisionId:'r',imageSha256:published,photoSha256:output,lines,frames:[frame]}
  const input={...item,media:[...item.media,detail,marked],details:{guideLayers:[layer]}}
  for(const entry of [input,{...input,kind:'BOULDER',id:'holder',view:{children:lines.map(l=>({id:l.climbId}))}}]){
    const result=photos(entry)
    assert.equal(result.length,1)
    assert.deepEqual(result[0].layer,lines)
    assert.equal(result[0].background.sha256,detail.sha256)
    assert.equal(pairedOriginal(result[0]).sha256,marked.sha256)
    assert.deepEqual(result[0].size,[1600,1200])
    for(const sha of [marked.sha256,detail.sha256]){
      const fallback=photos(entry,new Set([sha]))
      assert.deepEqual(fallback.map(m=>m.id),['render'])
      assert.equal(fallback[0].background.sha256,output)
    }
  }
  assert.deepEqual(photos({...input,details:{}}).map(m=>m.id),['render'])
})

test('sector gallery retains separate approved views of the same sheet',()=>{
  const assets=['d','e','f'].map(c=>({...original,id:'guide-frame:'+c.repeat(64),sha256:c.repeat(64)}))
  const lines=['other','one'].map((climbId,i)=>({climbId,label:String(i+1),points:[{x:.2,y:.6},{x:.3,y:.1}]}))
  const frames=lines.map((l,i)=>({clean:assets[i].sha256,original:assets[2].sha256,size:[1600,1200],lines:[l]}))
  const layer={revisionId:'r',imageSha256:published,photoSha256:output,lines,frames}
  const holder={...item,id:'holder',kind:'BOULDER',view:{children:lines.map(l=>({id:l.climbId}))},
    media:[...item.media,...assets],details:{guideLayers:[layer]}}
  assert.deepEqual(guideAlbum(holder,[],new Set()).map(m=>m.background.sha256),frames.map(f=>f.clean))
})

test('separate printed ink on one photograph is selectable on the holder and exact on the member',()=>{
  const assets=['d','e','f'].map(c=>({...original,id:'guide-frame:'+c.repeat(64),sha256:c.repeat(64)}))
  const lines=['one','other'].map((climbId,i)=>({climbId,label:String(i+1),points:[{x:.2,y:.6},{x:.3,y:.1}],originalSha256:assets[i+1].sha256}))
  const frame={clean:assets[0].sha256,original:assets[1].sha256,size:[1600,1200],lines}
  const layer={revisionId:'r',imageSha256:published,photoSha256:output,lines,frames:[frame]}
  const member={...item,media:[...item.media,...assets],details:{guideLayers:[layer]}}
  const holder={...member,id:'holder',kind:'BOULDER',view:{children:lines.map(l=>({id:l.climbId}))}}
  assert.equal(photos(holder).length,1)
  assert.deepEqual(photos(holder)[0].originals.map(v=>v.labels),[['1'],['2']])
  assert.equal(pairedOriginal(photos(member)[0]).sha256,assets[2].sha256)
  assert.equal(photos(member)[0].layer.length,2)
  assert.equal(photos({...holder,media:member.media.slice(0,-1)})[0].background.sha256,output)
})

test('three ink variants share one digital slide even when the default is the middle line',()=>{
  const assets=['d','e','f','9'].map(c=>({...original,id:'guide-frame:'+c.repeat(64),sha256:c.repeat(64)}))
  const lines=['third','one','other'].map((climbId,i)=>({climbId,label:String(i+5),points:[{x:.2,y:.6},{x:.3,y:.1}],originalSha256:assets[i+1].sha256}))
  const frame={clean:assets[0].sha256,original:assets[2].sha256,size:[900,600],lines}
  const layer={revisionId:'r',imageSha256:published,photoSha256:output,lines,frames:[frame]}
  const sheet={...render,publication:{...render.publication,routes:[...render.publication.routes,{climbId:'third',start:[40,400],number:3}]}}
  const entry={...item,media:[original,clean,sheet,...assets.toReversed()],details:{guideLayers:[layer]}}
  const holder={...entry,id:'holder',kind:'CLIFF',view:{children:lines.map(l=>({id:l.climbId}))}}
  const views=photos(holder)
  assert.equal(views.length,1)
  assert.equal(pairedOriginal(views[0]).sha256,frame.original)
  assert.deepEqual(views[0].originals.map(v=>[v.photo.sha256,v.climbIds,v.labels]),
    lines.map(l=>[l.originalSha256,[l.climbId],[l.label]]))
  for(const l of lines){
    const slides=photos({...entry,id:l.climbId})
    assert.equal(slides.length,1)
    assert.equal(slides[0].background.sha256,frame.clean)
    assert.equal(slides[0].layer.length,3)
    assert.equal(pairedOriginal(slides[0]).sha256,l.originalSha256)
    assert.deepEqual(slides[0].originals.map(v=>v.climbIds),[[l.climbId]])
  }
})

test('a legend landing can resume only its exact authorized route slide and original',()=>{
  const ids=['a','b','c']
  const plate={...original,id:'guide-plate:'+raw,problemIds:ids}
  const frame={...original,id:'guide-frame:'+output,sha256:output,revisionId:'trace'}
  const lines=ids.map((climbId,i)=>({climbId,label:String(i+1),points:[{x:0,y:0},{x:1,y:1}]}))
  const trace={contract:'rockexplorer.trace.v2',version:'trace',origin:plate.id,original:raw,clean:output,size:[400,300],lines}
  const cliff={kind:'CLIFF',id:'wall',media:[plate,frame],view:{media:[plate]},details:{ownerTraces:[trace]}}
  const key=topoKey(photos(cliff)[0])
  for(const id of ids){
    const route={...cliff,kind:'ROUTE',id,parentId:cliff.id}
    const [slide]=photos(route)
    const choice={key,target:id,original:raw}
    const resolve=(...slides)=>linkedTopo(route,slides,choice)
    assert.deepEqual(resolve(original,slide),{index:1,original:raw})
    assert.equal(linkedTopo(route,[slide],{key,target:id}).index,0)
    assert.equal(resolve(slide,slide),undefined)
    assert.equal(linkedTopo({...route,id:'elsewhere'},[slide],choice),undefined)
    assert.equal(linkedTopo({...route,kind:'PITCH'},[slide],choice),undefined)
    for(const delta of [{layer:lines.filter(l=>l.climbId!==id)},{documentaryPhoto:{}},{revisionId:'changed'},
      {crop:{...slide.crop,width:0.5}},{background:original},{originalPhoto:frame},{originalPhoto:undefined},
      {originals:[{photo:original,climbIds:['elsewhere']}]}])assert.equal(resolve({...slide,...delta}),undefined)
  }
})

test('owner trace pairs only its current frame and never shows the clean frame alone',()=>{
  const marked={...original,id:'guide-photo:'+raw,problemIds:['other']}
  const frame={...original,id:'guide-frame:'+output,sha256:output,revisionId:'trace'}
  const lines=[{climbId:'other',label:'25',points:[{x:0,y:0},{x:1,y:1}]}]
  const trace={contract:'rockexplorer.trace.v2',version:'trace',origin:marked.id,original:raw,clean:output,size:[400,300],lines}
  const page={...item,media:[marked,frame],view:{media:[marked]},details:{ownerTraces:[trace]}}
  assert.deepEqual(photos(page).map(m=>m.kind),['TOPO'])
  assert.deepEqual(photos(page)[0].layer,lines)
  const summary={...page,kind:'BOULDER',id:'wall',parentId:'sector',view:undefined,
    details:{ownerTraces:[{...trace,memberIds:['other']}]}}
  const sector={id:'sector',kind:'SECTOR',media:[],details:{}}
  assert.deepEqual(guideAlbum(sector,[summary])[0].layer,lines)
  assert.equal(pairedOriginal(photos(page)[0]).sha256,raw)
  assert.deepEqual(photos(page,new Set([output])).map(m=>m.kind),['PHOTO'])
  frame.revisionId='old'
  assert.deepEqual(photos(page).map(m=>m.kind),['PHOTO'])
  page.media=[frame]
  assert.deepEqual(photos(page),[])
})

test('two exports of the same guide view resolve to one topo only with an exact visual receipt',()=>{
  const marked={...original,sha256:'6'.repeat(64),id:'guide-photo:'+'6'.repeat(64),problemIds:['one','other']}
  const prior={...original,imageView:{role:'ORIGINAL',processing:'PENDING',originalSha256:raw}}
  const frame={...original,sha256:'7'.repeat(64),id:'guide-frame:'+'7'.repeat(64),revisionId:'current'}
  const lines=marked.problemIds.map((climbId,i)=>({climbId,label:String(i+1),points:[{x:0,y:0},{x:1,y:1}]}))
  const pair={photo:raw,asset:prior.id,background:output,render:published,revision:'r'}
  const trace={contract:'rockexplorer.trace.v2',version:'current',origin:marked.id,original:marked.sha256,clean:frame.sha256,
    size:[900,650],lines,equivalents:[pair]}
  const page={...item,kind:'BOULDER',id:'wall',media:[prior,clean,render,marked,frame],view:{media:[marked]},details:{ownerTraces:[trace]}}
  const ids=(failed=[])=>photos(page,new Set(failed)).map(m=>m.id)
  assert.deepEqual(ids(),[marked.id])
  assert.equal(pairedOriginal(photos(page)[0]).sha256,marked.sha256)
  assert.deepEqual(ids([frame.sha256]),[render.id])
  assert.deepEqual(ids([published]),[marked.id])
  // The legacy JPEG covers several formations. Its failed render used
  // to fall back to the full marked page before the gallery could split it.
  const sheet={...render,publication:{...render.publication,routes:[...render.publication.routes,{climbId:'elsewhere',number:3}]}}
  const detail={...page,media:[prior,clean,sheet,marked,frame],view:{media:[marked],children:[{id:'one'},{id:'other'}]}}
  const show=(it,failed=[])=>photos(it,new Set(failed)).map(m=>m.id)
  for(const entry of [detail,{...detail,kind:'PROBLEM',id:'other'}]){
    assert.deepEqual(show(entry),[marked.id])
    assert.deepEqual(show(entry,[published]),[marked.id])
    assert.ok(show(entry,[frame.sha256]).includes(render.id))
    assert.ok(show(entry,[frame.sha256,published]).includes(prior.id))
  }
  assert.ok(show({...detail,view:{...detail.view,children:[...detail.view.children,{id:'elsewhere'}]}}).includes(render.id))
  assert.ok(show({...detail,view:page.view}).includes(render.id))
  pair.revision='stale'
  assert.ok(show(detail).includes(render.id))
  assert.ok(show(detail,[published]).includes(prior.id))
  pair.revision='r'
  const current=photos(page)[0]
  const panel={...render,sourceRender:published,sha256:'2'.repeat(64),publication:{...render.publication,imageSha256:'2'.repeat(64)}}
  const sibling={...panel,publication:{...panel.publication,routes:[{climbId:'elsewhere',number:3}]}}
  assert.deepEqual(preferPanels([panel,current,sibling]),[current,sibling])
  const second={...marked,id:'guide-photo:'+'9'.repeat(64),sha256:'9'.repeat(64)}
  const other={...page,media:[marked,frame,second],view:{media:[marked,second]}}
  assert.equal(photos(other).length,2)
  trace.equivalents=[{origin:second.id,photo:second.sha256,asset:'other'}]
  assert.deepEqual(photos(other).map(m=>m.id),[marked.id])
  assert.deepEqual(photos(other,new Set([frame.sha256])).map(m=>m.id),[marked.id,second.id])
  trace.equivalents=[pair]
  pair.revision='different'
  assert.equal(ids().length,2)
  trace.equivalents=[]
  assert.equal(ids().length,2)
})

test('documentary images are independent of marked plates, guide fallback and sector overviews',()=>{
  const action={...original,id:'guide-photo:'+raw,documentaryPhoto:{evidenceId:'proof'}}
  const plate={...original,id:'guide-plate:'+output,sha256:output,problemIds:['other']}
  const route={...item,kind:'ROUTE',view:{media:[action,plate]},media:[action,plate]}
  const slides=photos(route)
  assert.deepEqual(slides.map(m=>m.id),[plate.id,action.id])
  assert.deepEqual(photos({...route,media:[action,clean,render]}).map(m=>m.id),[action.id])
  assert.equal(markedView(route,slides[0]),true)
  assert.equal(markedView(route,slides[1]),false)
  assert.deepEqual(printedMembers(route,slides[1]),[])
  assert.equal(pairedOriginal({...action,originalPhoto:plate}),undefined)
  const alone={...route,media:[{...action,documentaryPhoto:undefined}]}
  assert.deepEqual(photos(alone)[0].documentaryPhoto,action.documentaryPhoto)
  assert.equal(photos(alone)[0].inspect,undefined)
  assert.equal(originalFallback(alone,photos(alone)),undefined)
  const sector={...alone,id:'s',kind:'SECTOR'}
  assert.deepEqual(guideAlbum(sector,[]).map(m=>m.id),[action.id])
  assert.deepEqual(guideAlbum({...sector,media:[]},[{...alone,parentId:'s',kind:'CLIFF'}]),[])
  assert.equal(photos({...alone,view:undefined})[0].documentaryPhoto,undefined)
  const list={...alone,view:undefined,details:{documentaryPhotos:[action]}}
  assert.deepEqual(photos(list)[0].documentaryPhoto,action.documentaryPhoto)
})

for(const kind of ['ROUTE','PROBLEM']){
  test(kind+' keeps marked originals first and adds only explicitly cited documentary photos',()=>{
    const guide=(sha256,prefix='guide-photo:')=>({...original,sha256,id:prefix+sha256,
      attribution:'Identical guide credit',problemIds:[]})
    const candidate=guide(raw)
    const ambiguous=guide('d'.repeat(64))
    const prefix=kind==='ROUTE'?'guide-plate:':'guide-photo:'
    const plates=[output,published].map(sha=>({...guide(sha,prefix),problemIds:['one',item.id]}))
    const media=[candidate,ambiguous,...plates]
    const row={...item,kind,media,details:{mediaOrder:media.map(m=>m.id)},view:{media}}
    // The attribution, position and lack of members are identical before review.
    const before=photos(row)
    assert.deepEqual(before.slice(0,2).map(m=>m.id),plates.map(m=>m.id))
    assert(!before.some(m=>m.documentaryPhoto))
    assert(!markedView(row,candidate))
    const citation={originalSha256:raw,evidenceId:'review'}
    const cited={...candidate,documentaryPhoto:citation}
    const after={...row,view:{media:[cited,ambiguous,...plates]}}
    const slides=photos(after)
    assert.deepEqual(slides.filter(m=>m.documentaryPhoto),[cited])
    assert.deepEqual(slides.filter(m=>markedView(after,m)).map(m=>m.id),plates.map(m=>m.id))
    assert.deepEqual(depicted(after,slides[0]),['one',item.id])
    assert.deepEqual(depicted(after,cited),[])
    assert.equal(toneQuery(cited),'')
    assert.deepEqual(photos(after,new Set([raw])).map(m=>m.id),[...plates,ambiguous].map(m=>m.id))
    assert.deepEqual(photos(after,new Set([output,published])).filter(m=>m.documentaryPhoto),[cited])
    assert.deepEqual(photos(row),before)
    for(const stale of [{...cited,sha256:ambiguous.sha256},{...cited,id:ambiguous.id}]){
      assert(!photos({...row,view:{media:[stale,...plates]}}).some(m=>m.documentaryPhoto))
    }
  })
}

test('a digital topo keeps its own original and background alongside a cited photograph',()=>{
  const sha256='d'.repeat(64)
  const photo={...original,sha256,id:'guide-photo:'+sha256,problemIds:[]}
  const cited={...photo,documentaryPhoto:{originalSha256:sha256,evidenceId:'review'}}
  const row={...item,media:[photo,...item.media],view:{media:[cited,...item.media]}}
  const slides=photos(row)
  assert.deepEqual(slides.map(m=>m.id),[render.id,photo.id])
  assert.equal(slides[0].background.sha256,output)
  assert.equal(slides[0].originalPhoto.sha256,raw)
  assert.deepEqual(slides[1],cited)
  assert.equal(pairedOriginal(slides[1]),undefined)
  assert.deepEqual(photos(row,new Set([published])).filter(m=>m.documentaryPhoto),[cited])
})

test('place reader retains signed full pages alongside figures, spreads and byte-identical references',()=>{
  const map=(id,role,page,c)=>({...original,id,kind:'SOURCE_MAP',sha256:c.repeat(64),
    source:{role,page,printedPage:page+10,mapId:'pair',order:2}})
  const figure=map('figure','FIGURE',4,'4')
  const left=map('left','PAGE',4,'4'),right=map('right','PAGE',5,'5')
  const excluded={...left,id:'pending',status:'PENDING'}
  for(const kind of ['REGION','AREA','SECTOR']){
    const item={kind,details:{originals:[{book:'unrelated',page:91}]},media:[original,right,left,figure,excluded]}
    assert.deepEqual(placeMapViews(item).map(m=>m.id),['figure','left','right'])
    assert.deepEqual(placeMapViews({...item,media:[original]}),[])
    const spread={...original,id:'spread',sha256:'6'.repeat(64)}
    const guideVisuals=[{sha:spread.sha256,kind:'spread',inputs:[left.sha256,right.sha256],maps:['pair'],pages:[4,5]}]
    const joined={...item,media:[...item.media,spread],details:{guideVisuals}}
    assert.deepEqual(placeMapViews(joined).map(m=>m.id),['spread','left','figure','right'])
    assert.deepEqual(placeMapViews({...joined,kind:'ROUTE'}),[])
  }
})

test('replacement spread has one card and each original keeps its public media link online and offline',()=>{
  const sheet=(page,role,c)=>({...original,id:c,kind:'SOURCE_MAP',sha256:c.repeat(64),
    source:{mapId:'current',role,page,order:1,crop:null,sourceDocumentId:'chapter',sourceId:'guide',
      ...(role==='PAGE'?{printedPage:page+7}:{joinedPages:[8,9]})}})
  const media=[sheet(9,'PAGE','c'),sheet(8,'FIGURE','b'),sheet(8,'PAGE','a')]
  for(const kind of ['AREA','REGION','SECTOR']){
    const entry={kind,details:{},media}
    for(const item of [entry,JSON.parse(JSON.stringify(entry))]){
      const [figure,...extra]=guideAlbum(item,[])
      assert.deepEqual(extra,[])
      assert.deepEqual(figure.pages,[15,16])
      const views=placeMapViews(item)
      assert.deepEqual(views.map(m=>[m.source.role,m.source.page,m.sha256]),
        [['FIGURE',8,output],['PAGE',8,raw],['PAGE',9,published]])
      assert.deepEqual(guideAlbum(item,[],new Set([output])).map(m=>m.sha256),[raw,published])
    }
  }
})

test('a direct owner selection precedes a shared fallback without borrowing its rendering or hiding alternatives',()=>{
  const [bg,ink]=['d','e'].map(c=>({...original,id:'guide-frame:'+c.repeat(64),sha256:c.repeat(64)}))
  const lines=[{climbId:item.id,label:'5',points:[{x:.3,y:.1},{x:.7,y:.9}]}]
  const selection={holderId:'holder',sheetId:'old',basis:'7'.repeat(64),members:[{id:item.id,pinned:2,head:4}]}
  const layer={direct:true,selection,lines,imageSha256:'8'.repeat(64),photoSha256:'9'.repeat(64),revisionId:'native',
    frames:[{clean:bg.sha256,original:ink.sha256,lines,size:[800,620]}]}
  const input={...item,parentId:'holder',media:[...item.media,bg,ink],details:{guideLayers:[layer]}}
  for(const page of [input,{...input,id:'holder',kind:'BOULDER'},JSON.parse(JSON.stringify(input))]){
    const [selected,other]=photos(page)
    assert.equal(selected.background.sha256,bg.sha256)
    assert.equal(pairedOriginal(selected).sha256,ink.sha256)
    assert.deepEqual(selected.layer,lines)
    assert.equal(selected.publication,undefined)
    assert.equal(other.id,'render')
    for(const missing of [bg,ink])assert.deepEqual(photos(page,new Set([missing.sha256])).map(m=>m.id),['render'])
  }
  assert(!photos({...input,id:'one'}).some(m=>m.reviewed))
  assert(!photos({...input,parentId:'other'}).some(m=>m.reviewed))
  selection.ordered=true
  assert.equal(photos(input)[0].id,'render')
  selection.members[0].head=1
  assert(!photos(input).some(m=>m.reviewed))
})

test('authored spread survives stale recipes, inset aliases and competing catalogue crops',()=>{
  const map=(id,role,page,sha256,mapId='new')=>({...original,id,kind:'SOURCE_MAP',sha256,
    source:{role,page,mapId,order:1}})
  const page=map('guide-leaf:inset:new','PAGE',7,raw)
  const right=map('page','PAGE',8,output)
  const figure=map('joined','FIGURE',7,published)
  figure.source.joinedPages=[7,8]
  const inset=map('crop','FIGURE',7,'8'.repeat(64),'inset')
  const legacy=map('old','PAGE',7,raw,'inset')
  const generated={...original,id:'derived',sha256:'9'.repeat(64)}
  const crop=map('auto','FIGURE',7,'7'.repeat(64))
  for(const maps of [['new','old'],['new'],['inset']]){
    const guideVisuals=[{kind:'spread',inputs:[raw,output],sha:generated.sha256,pages:[7,8],maps}]
    const item={kind:'AREA',details:{guideVisuals},media:[legacy,inset,right,figure,crop,page,generated]}
    for(const entry of [item,JSON.parse(JSON.stringify({...item,media:[...item.media].reverse()}))]){
      assert.deepEqual(guideAlbum(entry,[]).map(v=>v.id),['joined'])
      assert.deepEqual(guideAlbum(entry,[],new Set([published])).map(v=>v.sha256),[raw,output])
      const views=placeMapViews(entry)
      assert.equal(views[0].id,'joined')
      assert.ok(views.some(m=>m.id==='crop'))
      assert.equal(views.filter(m=>m.source.role==='PAGE').length,3)
    }
  }
  const entry={kind:'SECTOR',details:{},view:{media:[inset,legacy]},media:[inset,legacy,{...crop,source:inset.source}]}
  assert.deepEqual(guideAlbum(entry,[]).map(v=>v.id),['crop'])
})

test('only the catalogue rendition of a verified one-page figure shares its chooser entry',()=>{
  const base={mapId:'map',sourceId:'guide',sourceDocumentId:'chapter',page:12,order:0}
  const scan=(id,c,source)=>({...original,id,assetId:id,kind:'SOURCE_MAP',sha256:c.repeat(64),revisionId:null,source})
  const page=scan('page','1',{...base,role:'PAGE',crop:null})
  const figure=scan('figure','2',{...base,role:'FIGURE',printedPage:24,crop:[0,.51,1,.49]})
  const auto=scan('derived','3',{...base,role:'FIGURE',crop:[0,.515,1,.485]})
  const inset=scan('inset','4',{...figure.source,mapId:'inset',order:2})
  const sheet=scan('sheet','8',{...page.source,mapId:'inset',order:2})
  const joined=scan('overview','5',{...base,mapId:'other',order:1,page:13,role:'FIGURE',crop:null,joinedPages:[13,14]})
  const left=scan('left','6',{...page.source,mapId:'other',order:1,page:13})
  const right=scan('right','7',{...left.source,page:14})
  const native=[figure,joined,left,right,page,inset,sheet]
  for(const kind of ['REGION','AREA','SECTOR']){
    const entry={kind,details:{},media:[...native,auto],view:{media:native}}
    const saved=JSON.stringify(entry)
    for(const input of [entry,JSON.parse(saved),{...entry,media:[...entry.media].reverse()}]){
      const choices=placeMapViews(input)
      assert.deepEqual(choices.map(m=>m.id),['figure','overview','inset','page','left','right','sheet'])
      assert.deepEqual(choices[0].catalogueCrop,auto)
      assert.deepEqual(choices.filter(m=>m.catalogueCrop).map(m=>m.id),['figure'])
      assert.equal(guideAlbum(input,[])[0].sha256,figure.sha256)
    }
    assert.equal(JSON.stringify(entry),saved)
  }
  const item={kind:'AREA',details:{},view:{media:[page,figure]},media:[page,figure,auto]}
  const signed=[figure,joined,left,right,page]
  const book=placeMapViews({...item,view:{media:signed},media:[...signed,auto]})
  assert.deepEqual(book.map(m=>m.id),['figure','overview','page','left','right'])
  assert.equal(book[0].catalogueCrop.sha256,auto.sha256)
  const exact={...auto,source:{...auto.source,crop:figure.source.crop}}
  assert.equal(placeMapViews({...item,media:[page,figure,exact]})[0].catalogueCrop,exact)
  const kept=entry=>{
    const views=placeMapViews(entry)
    assert.ok(views.some(m=>m.id==='derived'))
    assert.ok(!views.some(m=>m.catalogueCrop))
  }
  const shared={...sheet,sha256:page.sha256}
  kept({...item,media:[...item.media,shared],view:{media:[page,figure,shared]}})
  kept({...item,view:{media:[page,{...figure,assetId:'stale'}]}})
  kept({...item,view:undefined})
  kept({...item,view:{media:[page,figure,auto]}})
  kept({...item,view:{media:[page,{...figure,sha256:raw}]}})
  kept({...item,view:{media:[page,{...figure,status:'PENDING'}]}})
  kept({...item,view:{media:[page,{...figure,source:{...figure.source,order:1}}]}})
  kept({...item,view:{media:[figure]}})
  kept({...item,media:[figure,auto]})
  kept({...item,media:[page,auto],view:{media:[page]}})
  kept({...item,media:[page,figure,auto,{...auto,id:'another'}]})
  for(const source of [{mapId:'alt'},{page:13},{sourceId:'other'},{sourceDocumentId:'another'},
    {sourceId:undefined},{joinedPages:[12,13]},{crop:null},{crop:[0,0,0,1]},{crop:[0,.9,1,.2]},
    {crop:'nope'},{order:2},{printedPage:1},{purpose:'HISTORICAL'},{web:{gallery:1,entry:1,variant:'original'}}])
    kept({...item,media:[page,figure,{...auto,source:{...auto.source,...source}}]})
  for(const change of [{provider:'ROCKDEV'},{assetId:'other'},{revisionId:'native'},{attribution:'Independent credit'}])
    kept({...item,media:[page,figure,{...auto,...change}]})
})

test('mixed-card repair keeps the approach and signed leaves despite an older catalogue spread',()=>{
  const sheet=(id,mapId,role,page,sha256,order)=>({...original,id,kind:'SOURCE_MAP',sha256,
    source:{sourceId:'guide',sourceDocumentId:'chapter',mapId,role,page,order}})
  const approach=sheet('approach','walk','PAGE',2,'1'.repeat(64),0)
  const figure=sheet('joined','current','FIGURE',8,published,1)
  figure.source.joinedPages=[8,9]
  const generated={...original,id:'cached',sha256:'2'.repeat(64)}
  const guideVisuals=[{kind:'spread',inputs:[raw,output],sha:generated.sha256,pages:[8,9],maps:['left','right']}]
  for(const reuse of [false,true]){
    const left=sheet('left-page','current','PAGE',8,reuse?'3'.repeat(64):raw,1)
    const right=sheet('right-page','current','PAGE',9,reuse?'4'.repeat(64):output,1)
    const media=[right,figure,left,approach]
    const item={kind:'SECTOR',details:{guideVisuals},media:[...media,generated]}
    for(const entry of [{...item,view:{media}},JSON.parse(JSON.stringify(item))]){
      assert.deepEqual(guideAlbum(entry,[]).map(m=>m.id),['approach','joined'])
      assert.deepEqual(placeMapViews(entry).map(m=>m.sha256),[approach,figure,left,right].map(m=>m.sha256))
      assert.deepEqual(guideAlbum(entry,[],new Set([published])).map(m=>m.id),['approach','left-page','right-page'])
    }
  }
})

test('a direct listing plate requires its exact owner link and preserves pixels without a rock or drawing',()=>{
  const image={...original,id:'climb-plate:'+raw,assetId:'asset',attribution:'Fixture'}
  const route={id:'direct',kind:'ROUTE',parentId:'sector',media:[image],
    details:{originals:[{book:'book',page:2,raster:'page',frames:{[raw]:{raster:'other'}}}]},
    view:{media:[{...image,problemIds:['direct']}]}}
  for(const entry of [route,structuredClone({...route,details:{}})]){
    assert.deepEqual(fullFrames(entry,photos(entry),new Set()),[image])
    assert.equal(toneQuery(image),'')
    assert(markedView(entry,image))
    assert.deepEqual(printedMembers(entry,image),['direct'])
    assert.equal(printedNumber(entry,'sector',image,entry),undefined)
    assert.deepEqual(photos(entry,new Set([raw])),[])
  }
  for(const ids of [[],['other'],['direct','other']])
    assert.deepEqual(photos({...route,view:{media:[{...image,problemIds:ids}]}}),[])
  assert.deepEqual(photos({...route,view:undefined}),[])
  for(const delta of [{assetId:'other'},{status:'ARCHIVED'},{kind:'TOPO'},{versionId:'web-panel:'+output},
    {versionId:'stale'},{documentaryPhoto:{}},{source:{page:1}}])
    assert.deepEqual(photos({...route,view:{media:[{...route.view.media[0],...delta}]}}),[])
  assert.deepEqual(photos({...route,media:[{...image,revisionId:'stale'}]}),[])
  assert.deepEqual(photos({...route,view:{media:[...route.view.media,...route.view.media]}}),[])
  assert.deepEqual(photos({...route,id:'sibling'}),[])
  assert.deepEqual(photos({...route,media:[]}),[])
  assert.deepEqual(photos({...route,media:[{...image,publication:render.publication}]}),[])
})

test('signed map preference and supplied PAGE folio survive short lists and saved detail without rewriting originals',()=>{
  const base={mapId:'map',sourceId:'guide',sourceDocumentId:'chapter',page:12,order:3}
  const scan=(id,c,source)=>({...original,id,assetId:id,revision:1,kind:'SOURCE_MAP',sha256:c.repeat(64),revisionId:null,source})
  const page={...scan('page','1',{...base,role:'PAGE',crop:null}),attribution:'Original credit'}
  const figure={...scan('figure','2',{...base,role:'FIGURE',printedPage:24,crop:[0,.51,1,.49]}),attribution:'Figure credit'}
  const crop={...scan('crop','3',{...base,role:'FIGURE',crop:[0,.52,1,.48]}),attribution:page.attribution}
  const other=scan('other','4',{...page.source,mapId:'other',order:0})
  const references=[figure,page].map(({id,assetId,revision,sha256:hash,source})=>({id,assetId,revision,hash,source}))
  const rendition={pageId:page.id,assetId:crop.id,hash:crop.sha256,crop:crop.source.crop}
  const decision={recordId:'place',revision:4,mapId:'map',finding:raw,references,
    display:{preferredFigure:figure.id,rendition,folios:[{pageId:page.id,printedPage:24}]}}
  const entry={id:'place',revision:5,kind:'AREA',view:{media:[other,figure,page]},media:[other,page,figure,crop],
    details:{mapPresentations:[decision]}}
  const snapshot=JSON.stringify(entry)
  for(const input of [entry,JSON.parse(snapshot)]){
    for(const list of [input,{...input,view:undefined}]){
      assert.equal(guideAlbum(list,[])[0].id,'figure')
      assert.equal(placeMapViews(list)[0].catalogueCrop.mapDisplay.verifiedRendition,true)
    }
    const choices=placeMapViews(input)
    assert.deepEqual(choices.map(m=>m.id),['figure','other','page'])
    assert.equal(choices[0].mapDisplay.preferred,true)
    assert.equal(choices[0].catalogueCrop.mapDisplay.verifiedRendition,true)
    assert.equal(choices[0].catalogueCrop.mapDisplay.folio,24)
    assert.equal(choices[0].catalogueCrop.attribution,page.attribution)
    assert.equal(choices[0].attribution,figure.attribution)
    assert.equal(choices[1].mapDisplay,undefined)
    assert.equal(choices[2].mapDisplay.folio,24)
    assert.equal(choices[2].source.printedPage,undefined)
  }
  assert.equal(JSON.stringify(entry),snapshot)
  const separate=JSON.parse(snapshot)
  const classified=JSON.parse(snapshot)
  classified.details.artworkPurposes=references.map(({id,hash})=>({id,hash,mapId:'map',purpose:'ROUTE_DIAGRAM'}))
  for(const list of [classified,{...classified,view:undefined}]){
    const [main,unrelated,full]=placeMapViews(list)
    assert.equal(main.artworkPurpose,'ROUTE_DIAGRAM')
    assert.equal(main.catalogueCrop.artworkPurpose,'ROUTE_DIAGRAM')
    assert.equal(unrelated.artworkPurpose,undefined)
    assert.equal(full.artworkPurpose,'ROUTE_DIAGRAM')
    assert.equal(full.mapDisplay.folio,24)
    assert.equal(guideAlbum(list,[])[0].mapDisplay.preferred,true)
  }
  separate.details.mapPresentations[0].display.rendition=null
  assert.deepEqual(placeMapViews(separate).map(m=>m.id),['figure','other','page','crop'])
  separate.details.mapPresentations[0].display.preferredFigure=null
  for(const list of [separate,{...separate,view:undefined}]){
    const views=placeMapViews(list)
    assert.equal(views.length,4)
    assert.equal(views.find(m=>m.id==='page').mapDisplay.folio,24)
    assert(!views.some(m=>m.catalogueCrop||m.mapDisplay?.preferred))
  }
  for(const change of [{sha256:output},{id:'different',assetId:'different'},{source:{...crop.source,crop:[0,.49,1,.51]}}]){
    const independent=placeMapViews({...entry,media:[other,figure,page,{...crop,...change}]})
    assert.equal(independent.length,4)
    assert(!independent.some(m=>m.catalogueCrop))
  }
  for(const change of [i=>i.id='new',i=>i.revision=3,i=>delete i.revision,i=>i.view.media[1].revision++,
    i=>i.media[1].source.sourceDocumentId='new',i=>i.media[2].sha256=output]){
    const i=JSON.parse(snapshot)
    change(i)
    assert.equal(guideAlbum(i,[])[0].id,'other')
    assert(!placeMapViews(i).some(m=>m.mapDisplay))
  }
})

test('segment layers stay on the exact exposure in compact, pitch and saved views',()=>{
  const media=[raw,output].map(sha256=>({...original,id:'guide-photo:'+sha256,assetId:sha256,sha256}))
  const segmentFrames=media.map(({id:origin,sha256:source,assetId})=>({
    origin,source,assetId,version:'signed-'+source,size:[800,600],routes:['route'],
    segments:[{id:'one',mark:'K',bindings:[{routeId:'route',id:'pitch'}]},
      {id:'two',mark:'K',bindings:[]},{id:'three',mark:'K.2',bindings:[]}]
  }))
  const wall={id:'wall',kind:'CLIFF',parentId:'s',details:{segmentFrames},media}
  const pitch={...wall,id:'pitch',kind:'PITCH',parentId:'wall'}
  const sector={id:'s',kind:'SECTOR',details:{},media:[]}
  for(const list of [photos(wall),photos(pitch),guideAlbum(sector,[wall]),photos(JSON.parse(JSON.stringify(pitch)))]){
    assert.equal(list.length,2)
    for(const slide of list){
      assert.equal(slide.segmentFrame.version,'signed-'+slide.sha256)
      assert.deepEqual(slide.segmentFrame.segments.map(s=>s.mark),['K','K','K.2'])
      assert.equal(pairedOriginal(slide).sha256,slide.sha256)
      assert.equal(pairedOriginal(slide).segmentFrame,undefined)
      assert(markedView(pitch,slide))
      assert(!markedView({...pitch,id:'else'},slide))
    }
  }
  const other={...wall,id:'other-wall',media:[media[0]],details:{segmentFrames:[{...segmentFrames[0],version:'other-head'}]}}
  assert.deepEqual(guideAlbum(sector,[wall,other]).map(m=>m.segmentFrame.version),['signed-'+raw,'signed-'+output,'other-head'])
  assert.equal(photos({...pitch,media:[{...media[0],assetId:'changed'}]})[0].segmentFrame,undefined)
  const choice={key:topoKey(guideAlbum(sector,[wall])[1]),target:'pitch',segment:'one',original:output}
  const saved=photos(JSON.parse(JSON.stringify(pitch)))
  assert.deepEqual(linkedTopo(pitch,saved,choice),{index:1,original:output})
  for(const delta of [{segment:'two'},{segment:undefined},{original:raw}]){
    assert.equal(linkedTopo(pitch,saved,{...choice,...delta}),undefined)
  }
  assert.equal(linkedTopo({...pitch,kind:'ROUTE'},saved,choice),undefined)
  saved[1].segmentFrame.version='changed'
  assert.equal(linkedTopo(pitch,saved,choice),undefined)
})

test('artwork belongs to exact owner references, across saved views, failed crops and repeated bytes',()=>{
  const ref=(id,mapId,sha256,role)=>({id,sha256,kind:'SOURCE_MAP',status:'READY',source:{role,mapId,page:1,printedPage:9}})
  const page=ref('original','wall',raw,'PAGE'),figure=ref('drawing','wall',published,'FIGURE')
  const other=ref('other','area',raw,'PAGE')
  const media=[page,figure,other]
  const artworkPurposes=[page,figure].map(m=>({id:m.id,mapId:'wall',hash:m.sha256,purpose:'ROUTE_DIAGRAM'}))
  const place={id:'place',kind:'SECTOR',media,view:{media},details:{artworkPurposes}}
  const roles=slides=>slides.map(m=>[m.id,m.artworkPurpose])
  assert.deepEqual(roles(guideAlbum(place,[])),[['drawing','ROUTE_DIAGRAM'],['other',undefined]])
  assert.deepEqual(roles(placeMapViews(JSON.parse(JSON.stringify(place)))),
    [['drawing','ROUTE_DIAGRAM'],['other',undefined],['original','ROUTE_DIAGRAM']])
  assert.deepEqual(roles(guideAlbum(place,[],new Set([published]))),[['original','ROUTE_DIAGRAM'],['other',undefined]])
  assert.equal(guideAlbum({...place,details:{}},[])[0].artworkPurpose,undefined)
  assert.equal(guideAlbum({...place,media:[{...figure,sha256:output}]},[])[0].artworkPurpose,undefined)
  const stale=placeMapViews({...place,media:[page,{...figure,sha256:output},other]})
  assert(stale.every(m=>!m.artworkPurpose))
  // A classified standalone page prevents a legacy assembly taking its place.
  place.details.artworkPurposes=artworkPurposes.slice(0,1)
  const derived={...original,sha256:output}
  place.details.guideVisuals=[{kind:'spread',maps:['wall','area'],sha:output,pages:[1,2],inputs:[raw]}]
  assert.equal(guideAlbum({...place,media:[page,other,derived]},[])[0].id,'original')
  const row={parentId:'place',kind:'BOULDER',description:'Guide map p. 9 · 1. X',name:'Boulder 1',id:'child'}
  const single={...place,media:[page]}
  assert.deepEqual(guideKey(single,guideAlbum(single,[])[0],[row]),[])
  assert.deepEqual(depicted(place,figure),[])
})
