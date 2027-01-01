const {test}=process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {geographicPins,groupPlaces,readRoots} from '../src/geography.ts'

const place=(id,matches)=>({id,kind:'REGION',name:'Centro',details:{matches}})
const located=(country,region)=>({
  country:{id:'country:'+country,name:country},
  region:region ? {id:'region:'+region,name:'Centro'} : null
})

test('country and subdivision totals include every root page, without merging homonyms or inventing parents',async()=>{
  const items=[place('region:1',3),place('two',2),place('three',4),place('four',1),place('five',0),place('six',7)]
  const locations=new Map([['region:1',located('Portugal',1)],['two',located('Spain',2)],
    ['three',located('Portugal',1)],['four',located('Portugal',3)],['five',located('Portugal',null)]])
  const calls=[]
  const page=await readRoots('/items?quality=2&offset=0&limit=2',async url=>{
    const params=new URL(url,'https://example.test').searchParams
    assert.equal(params.get('quality'),'2')
    const offset=Number(params.get('offset'))
    calls.push(offset)
    return {offset,total:items.length,items:items.slice(offset,offset+2),revision:'a',matches:17}
  })
  assert.deepEqual(calls,[0,2,4])
  assert.equal(page.matches,17)
  const countries=groupPlaces(page.items,locations,'en')
  assert.deepEqual(countries.map(c=>[c.name,c.matches]),[['Portugal',8],['Spain',2],[null,7]])
  assert.deepEqual(countries[0].children.map(c=>[c.name,c.matches,c.items.map(i=>i.id)]),
    [['Centro',7,['region:1','three']],['Centro',1,['four']],[null,0,['five']]])
  assert.equal(countries[2].items[0],items[5])
  assert.deepEqual(items[0],place('region:1',3))
})

test('a changing root snapshot or empty continuation never yields misleading counts',async()=>{
  for(const partial of [{items:[]},{revision:'b'},{offset:0},{total:3}]){
    let next=false
    await assert.rejects(readRoots('/items?offset=0',async()=>{
      const page={items:[place('one',1)],revision:'a',offset:0,total:2}
      if(next)return {...page,offset:1,...partial}
      next=true
      return page
    }),/changed during paging/)
  }
})

import {guideRegions} from '../src/guide-regions.ts'
import {countryFlag} from '../src/geography.ts'

test('guide coverage follows the region identity, never an ambiguous name or a replacement for a real point',()=>{
  const region={...place('32916c30-6f8d-57f5-be92-28aed476c16c',25),geometry:null}
  const other={...region,id:'other'}
  const before=structuredClone(region)
  const resolved=guideRegions([region,other])
  assert.deepEqual([...resolved],[[region.id,{country:'country:PT',region:'region:nuts:PT19'}]])
  assert.deepEqual(region,before)
  assert.equal(guideRegions([{...region,kind:'AREA'}]).size,0)
  assert.equal(guideRegions([{...region,geometry:{type:'Point',coordinates:[-9,38]}}]).size,0)
})

test('only two-letter country identifiers get national flags',()=>{
  assert.equal(countryFlag('country:PT'),'🇵🇹')
  assert.equal(countryFlag('country:ES'),'🇪🇸')
  assert.equal(countryFlag('country:JP'),'🇯🇵')
  for(const id of ['unknown','region:nuts:PT15','country:PT/unknown','country:123'])assert.equal(countryFlag(id),null)
})

test('mixed parents count top-level records once and preserve the separate climb total',()=>{
  const pt=located('PT','Lisbon'),es=located('ES','Madrid')
  const locations=new Map([['region',pt],['gym',pt],['area:field',pt],['leads:0',pt],['leads:1',es]])
  const places=[place('region',91),{...place('gym',0),kind:'CLIMBING_FACILITY'}]
  const groups=groupPlaces(places,locations,'en',[{id:'field'},{id:'field'},{id:'ocean'}],[{count:507},{count:2}])
  const parent=groups.find(g=>g.id==='country:PT')
  const leaf=parent.children[0]
  assert.deepEqual([parent.total,parent.matches,leaf.total,leaf.matches],[510,91,510,91])
  assert.deepEqual([leaf.places,leaf.gyms,leaf.searches,leaf.leads],[1,1,1,507])
  assert.deepEqual(leaf.items,places)
  assert.equal(leaf.areas.length,1)
  assert.equal(groups.find(g=>g.id==='unknown').areas[0].id,'ocean')
  assert.equal(groups.find(g=>g.id==='country:ES').total,2)
})

test('neighbouring subdivisions open and close together even when their extents differ',()=>{
  const locations=new Map([['lisbon',located('PT','Lisbon')],['south',located('PT','Alentejo')],
    ['area:shared',located('PT','Setubal')],['shared',located('PT','Setubal')],['leads:0',located('PT','Setubal')]])
  const groups=groupPlaces([place('lisbon',16),place('south',3),{...place('shared',0),kind:'SEARCH_AREA'}],
    locations,'en',[{id:'shared'}],[{count:28}])
  for(const fit of [5,6.25,10]){
    const pins=zoom=>geographicPins(groups,zoom,()=>fit)
    const [country]=pins(3)
    assert.equal(country.branch.total,31)
    assert.equal(country.zoom,Math.min(fit,7))
    for(const z of [country.zoom,7.5,7.999,8,10,7.5]){
      const current=pins(z)
      if(z>=8)assert.equal(current.length,0)
      else{
        assert.deepEqual(current.map(p=>p.branch.id).sort(),['region:Alentejo','region:Lisbon','region:Setubal'])
        assert.ok(current.every(pin=>pin.zoom===8))
        assert.equal(current.reduce((n,p)=>n+p.branch.total,0),31)
      }
    }
  }
})

import {layoutLabels,placeLabel} from '../src/geographic-layout.ts'

test('outdoor counts come from distinct root mixes, including unlocated content but excluding gym capabilities',()=>{
  const pt=located('PT','Lisbon'),region={...place('coast',7),geometry:null}
  const gym={...place('gym',0),kind:'CLIMBING_FACILITY'}
  const mix={BOULDERING:4,SPORT:2,TRAD:1,UNKNOWN:1}
  const [country]=groupPlaces([region,region,gym],new Map([['coast',pt],['gym',pt]]),'en',[],[],
    new Map([['coast',mix],['gym',mix]]))
  for(const branch of [country,country.children[0]]){
    assert.deepEqual(branch.outdoor,mix)
    assert.equal(branch.matches,7)
    assert.equal(branch.places,1)
    assert.equal(branch.gyms,1)
  }
})

test('measured labels use the compact variant before displacement and stay in the viewport',()=>{
  const screen={width:320,height:480},sizes=[{width:181,height:72},{width:102,height:48}]
  const used=[{x:0,y:0,width:100,height:140}]
  const point={x:160,y:120}
  const first=placeLabel(point,screen,sizes,used)
  assert.equal(first.index,1)
  used.push(first.box)
  for(const anchor of [point,{x:318,y:3},{x:0,y:480},{x:318,y:476}]){
    const {box}=placeLabel(anchor,screen,sizes,used)
    assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=320&&box.y+box.height<=480)
    for(const b of used)assert.ok(box.x>=b.x+b.width||b.x>=box.x+box.width||box.y>=b.y+b.height||b.y>=box.y+box.height)
    used.push(box)
  }
  assert.equal(placeLabel({x:-10,y:15},screen,sizes,used),undefined)
})

function checkPins(screen,rows,location){
  const anchors=rows.map(([x,y])=>({x,y}))
  const used=[]
  for(const [i,[,,...widths]] of rows.entries()){
    const slot=placeLabel(anchors[i],screen,widths.map(width=>({width,height:44})),used,anchors,location)
    assert.ok(slot,'missing pin '+i)
    const {box,line,dot}=slot
    for(const a of [box,line,dot])for(const b of used){
      assert.ok(a.x+a.width<b.x||a.x>b.x+b.width||a.y+a.height<b.y||a.y>b.y+b.height)
    }
    if(location)assert.equal(slot.showLine,Math.hypot(anchors[i].x-location.x,anchors[i].y-location.y)>16)
    for(const {x,y,radius=4} of location?[...anchors,location]:anchors){
      assert.ok(x+radius<box.x||x-radius>box.x+box.width||y+radius<box.y||y-radius>box.y+box.height)
    }
    used.push(box,line,dot)
  }
}

test('three nearby subdivisions fit on a phone without overlapping their tap targets',()=>{
  checkPins({width:320,height:340},[[160,160,149,134],[162,172,181,133],[183,170,155,134]])
})

test('country fit exposes each mainland target before a pan and on return with placement memory',()=>{
  const screen={width:400,height:680}
  const legend={x:180,y:60,width:206,height:48}
  // The first pair needs a stacked name and count. The second leaves no
  // connector to the third label if we accept the first greedy layout.
  for(const pair of [[[126,420],[100,400]],[[70,340],[80,400]]]){
    const anchors=[...pair,[146,364],[208,240],[196,472],[204,558],[218,130],
      [-200,200],[600,300]].map(([x,y])=>({x,y}))
    const sizes=[[176,88],[148,88],[182,88],[102],[108],[111],[102],[170],[120]]
      .map(row=>row.map(width=>({width,height:44})))
    let memory
    for(const points of [anchors,anchors.map(({x,y})=>({x:x+100,y:y-80})),anchors]){
      const slots=layoutLabels(points,screen,sizes,[legend],undefined,memory)
      assert.deepEqual(slots.slice(7),[undefined,undefined])
      const occupied=[legend]
      for(const [i,slot] of slots.slice(0,7).entries()){
        assert.ok(slot,'missing subdivision '+i)
        const {box,line,dot}=slot
        assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=screen.width&&box.y+box.height<=screen.height)
        assert.ok(box.width>=44&&box.height>=44)
        for(const a of [box,line,dot])for(const b of occupied){
          assert.ok(a.x+a.width<b.x||a.x>b.x+b.width||a.y+a.height<b.y||a.y>b.y+b.height)
        }
        occupied.push(box,line,dot)
      }
      memory=slots.map(slot=>slot?.preference)
    }
  }
})

test('Lisbon and Setúbal leave room for nearby labels, connectors and the location dot',()=>{
  checkPins({width:1748,height:1038},[
    [740,667,152,143],[882,334,99],[874,480,104],[773,691,188,136],
    [872,864,110],[798,619,183,133],[861,756,107],
  ],{x:775,y:701,radius:10})
})

test('coincident anchors keep the higher priority pin until their positions separate',()=>{
  const screen={width:320,height:400},sizes=[{width:128,height:44}]
  const a={x:156,y:160},b={x:158,y:162}
  const {box,line,dot}=placeLabel(a,screen,sizes,[],[a,b])
  assert.equal(placeLabel(b,screen,sizes,[box,line,dot],[a,b]),undefined)
})

test('Lisbon labels follow their anchors through fractional zoom steps and the return trip',()=>{
  const rows=[
    [740,667,152,143],[882,334,99],[874,480,104],[773,691,188,136],
    [872,864,110],[798,619,183,133],[861,756,107],
  ]
  const previous=[],offsets=[]
  for(let step=0;step<=120;step++){
    const scale=2**(0.5-Math.abs(60-step)/60)
    const project=([x,y])=>({x:800+(x-800)*scale,y:610+(y-610)*scale})
    const anchors=rows.map(project),location=project([775,701]),used=[]
    for(const [i,point] of anchors.entries()){
      const sizes=rows[i].slice(2).map(width=>({width,height:44}))
      const slot=placeLabel(point,{width:1748,height:1038},sizes,used,anchors,location,previous[i])
      // At the smallest scale Alentejo has no free position.
      if(!slot){assert.equal(i,6);assert.ok(scale<0.76);continue}
      const {box,line,dot,preference}=slot
      const offset=[box.x-point.x,box.y-point.y]
      if(offsets[i])assert.ok(Math.hypot(offset[0]-offsets[i][0],offset[1]-offsets[i][1])<0.001,
        'anchor offset changed for pin '+i+' at step '+step)
      offsets[i]=offset
      previous[i]=preference
      used.push(box,line,dot)
    }
  }
})

test('a real obstruction forces a safe new side and clearing it does not flip the label back',()=>{
  const screen={width:400,height:400},sizes=[{width:128,height:44}],p={x:200,y:200}
  const first=placeLabel(p,screen,sizes,[])
  const second=placeLabel(p,screen,sizes,[first.box],[p],undefined,first.preference)
  assert.ok(second.box.y>p.y)
  const third=placeLabel(p,screen,sizes,[],[p],undefined,second.preference)
  assert.deepEqual(third.box,second.box)
})

test('a shortened label keeps its side and width as nearby space opens up',()=>{
  const screen={width:400,height:400},sizes=[{width:180,height:44},{width:100,height:44}]
  const p={x:200,y:200},control={x:265,y:215,width:40,height:44}
  const first=placeLabel(p,screen,sizes,[],[p,{x:200,y:180}])
  assert.ok(first.box.y>p.y)
  const narrow=placeLabel(p,screen,sizes,[control],[p],undefined,first.preference)
  assert.equal(narrow.index,1)
  assert.equal(narrow.box.y,first.box.y)
  const next=placeLabel(p,screen,sizes,[],[p],undefined,narrow.preference)
  assert.deepEqual(next.box,narrow.box)
})

test('Lisbon and Setúbal keep full labels on opposite sides across the four Firefox views',()=>{
  // Projected dots in the map with the Serra da Estrela drawer open, including
  // neighbours that leave the frame. Interpolate the zoom in both directions.
  const rows=[
    ['Grande Lisboa',155,[397,626],[469,620],[339,619],[274,600]],
    ['Norte',105,[608,134],[636,230],[678,-167],[697,-382]],
    ['Centro',110,[596,350],[626,401],[656,179],[668,47]],
    ['Península de Setúbal',189,[448,662],[509,649],[419,676],[374,672]],
    ['Algarve',116,[593,921],[623,854],[650,1090],[660,1189]],
    ['Oeste e Vale do Tejo',185,[483,557],[537,566],[476,509],[445,461]],
    ['Alentejo',113,[575,759],[610,726],[622,830],[629,865]],
  ]
  const fix=[[449,680],[510,663],[421,705],[377,707]]
  const screen={width:1285,height:930}
  for(const restart of [false,true]){
    const previous=[],offsets=[]
    for(let step=0;step<=120;step++){
      const frame=3-Math.abs(60-step)/20,from=Math.min(2,Math.floor(frame))
      const project=points=>{
        const [x,y]=points[from],[nextX,nextY]=points[from+1]
        return {x:x+(nextX-x)*(frame-from),y:y+(nextY-y)*(frame-from)-108}
      }
      const anchors=rows.map(row=>project(row.slice(2))),location=project(fix),used=[]
      for(const [i,[name,width]] of rows.entries()){
        const point=anchors[i]
        if(point.y<0||point.y>screen.height)continue
        const sizes=[{width,height:44}]
        if(name.length>10)sizes.push({width:147,height:44})
        const slot=placeLabel(point,screen,sizes,used,anchors,location,restart?undefined:previous[i])
        assert.ok(slot,name+' missing at '+step)
        assert.equal(slot.index,0,name+' shortened at '+step)
        const {box,line,dot,preference}=slot
        const offset=box.x-point.x
        if(step===0)offsets[i]=offset
        assert.ok(Math.abs(offset-offsets[i])<0.01,name+' shifted at '+step)
        if(i===0)assert.ok(box.x+box.width<point.x)
        if(i===3)assert.ok(box.x>point.x)
        previous[i]=preference
        used.push(box,line,dot)
      }
    }
  }
})

test('review supersedes unlocated fallback and coordinates, with mixed branches counted once per country',async()=>{
  const {matchLocation,locationOptions}=await import('../src/location-filter.ts')
  const members=[{country:'country:ES',region:'region:nuts:ES24'},{country:'country:ES',region:'region:nuts:ES23'},
    {country:'country:FR',region:null}]
  const row={...place('ridge',4),geometry:{type:'Point',coordinates:[-9,38]},details:{matches:4,administrative:{status:'MIXED',members}}}
  const unknown={...place('32916c30-6f8d-57f5-be92-28aed476c16c',1),details:{administrative:{status:'UNKNOWN',members:[]}}}
  const ids=guideRegions([row,unknown])
  assert.deepEqual([...ids.values()],members)
  const locations=new Map([...ids].map(([key,v])=>[key,{country:{id:v.country,name:v.country},region:v.region?{id:v.region,name:v.region}:null}]))
  const groups=groupPlaces([row,row,unknown],locations,'en')
  assert.deepEqual(groups.map(g=>[g.name,g.total,g.children.length]),[['country:ES',1,2],['country:FR',1,1],[null,1,0]])
  assert.equal(locationOptions([row],locations,'en','countries').length,2)
  assert(matchLocation(row,new Set(['country:FR']),locations))
  assert(!matchLocation({...unknown,path:[row]},new Set(['country:ES']),locations))
})

import {branchTarget,landingBounds} from '../src/geography.ts'
const frameGroup=items=>({area:{id:'subdivision',level:1,openBounds:[-8,20,8,50]},country:'country',
  items,children:[],areas:[],leads:0,searches:0,total:items.length})
const framed=(id,bounds)=>({...place(id,1),geometry:null,details:{openingBounds:bounds}})
test('an unlocated root frames the visible descendants without acquiring a position',()=>{
  const root=framed('root',[[5,24],[6,25]])
  const target=branchTarget(frameGroup([root,place('empty',1)]))
  assert.deepEqual(landingBounds(target,()=>true),[5,24,6,25])
  assert.equal(root.geometry,null)
  assert.equal(branchTarget(frameGroup([place('empty',1)])).listOnly,true)
})
test('preserves country drill-down and avoids the gap between distant clusters',()=>{
  const group=frameGroup([framed('south',[[2,23],[3,24]]),framed('north',[[5,46],[6,47]])])
  const target=branchTarget(group)
  assert.deepEqual(landingBounds(target,()=>true),[2,23,6,47])
  assert.deepEqual(landingBounds(target,box=>box[3]-box[1]<2),[2,23,3,24])
  const country=branchTarget({...frameGroup([]),children:[group]})
  assert.deepEqual(landingBounds(country,()=>false),country.area.openBounds)
})
test('does not send a mixed branch to a different subdivision or use hidden records',()=>{
  const remote=framed('shared',[[30,28],[31,29]])
  remote.details.administrative={status:'MIXED'}
  const hidden={...framed('closed',[[4,24],[5,26]]),lifecycle:'ARCHIVED'}
  assert.equal(branchTarget(frameGroup([remote,hidden])).listOnly,true)
  const gym={...place('gym',0),geometry:{type:'Point',coordinates:[4,23]}}
  assert.deepEqual(landingBounds(branchTarget(frameGroup([remote,hidden,gym])),()=>true),[4,23,4,23])
})

import {branchRow} from '../src/guide-regions.ts'
import {geographicTotal,selectedBranch} from '../src/geography.ts'
test('a folded branch exposes narrower signed countries without reclassifying the parent or siblings',async()=>{
  const {matchLocation,locationOptions}=await import('../src/location-filter.ts')
  const a={country:'country:AT',region:'region:nuts:AT11'}
  const b={country:'country:DE',region:null}
  const scope=(recordId,members,matches,bounds=null)=>({recordId,request:'decision-'+recordId,members,matches,bounds,
    descendants:true,mix:{BOULDERING:matches,TRAD:0,SPORT:0,UNKNOWN:0}})
  const parts=[scope('ridge',[],1),scope('west',[a,b],3,[15,46,16,47]),scope('east',[a],4)]
  const row={...place('ridge',8),geometry:null,details:{matches:8,administrative:{status:'UNKNOWN',...parts[0]},administrativeScopes:parts}}
  const before=structuredClone(row)
  const ids=guideRegions([row])
  const locations=new Map([...ids].map(([key,v])=>[key,{country:{id:v.country,name:v.country,openBounds:[5,47,15,55]},
    region:v.region?{id:v.region,name:v.region,openBounds:[14,45,17,48]}:null}]))
  const groups=groupPlaces([row],locations,'en')
  assert.deepEqual(groups.map(g=>[g.name,g.total,g.matches,g.outdoor.BOULDERING]),[
    ['country:AT',1,7,7],['country:DE',1,3,3],[null,1,1,1]])
  assert.equal(geographicTotal(groups),1)
  assert.equal(selectedBranch(groups,['ridge']).id,'unknown')
  assert.equal(selectedBranch(groups,['ridge','east']).id,a.region)
  assert.equal(geographicPins(groups,2,()=>5).length,2)
  assert.deepEqual(branchTarget(groups[0].children[0]).frames,[[15,46,16,47]])
  assert.deepEqual(locationOptions([row],locations,'en','countries').map(x=>x.id),[a.country,b.country])
  assert.deepEqual(locationOptions([row],locations,'en','subdivisions').map(x=>x.id),[a.region])
  assert.equal(matchLocation(row,new Set([a.country]),locations),false)
  const west={...place('west',3),details:{administrative:parts[1]}}
  const east={...place('east',4),details:{administrative:parts[2]}}
  const inherited={...west,id:'sector'}
  const allowed=groups[1].children[0].scopes.get('ridge')
  assert.equal(branchRow(row,allowed).details.matches,3)
  assert.equal(branchRow(east,allowed),undefined)
  assert.equal(branchRow(inherited,allowed),inherited)
  assert.equal(branchRow({...west,details:{administrative:{...parts[1],request:'changed'}}},allowed),undefined)
  assert.equal(matchLocation(inherited,new Set([b.country]),locations),true)
  assert.match(locationOptions([inherited],locations,'en','sectors')[0].context,/AT.*DE/)
  assert.deepEqual(row,before)
})

test('child-only coverage has no camera target when only the parent has coordinates',()=>{
  const child={country:'country:FR',region:null}
  const row={...place('root',1),geometry:{type:'Point',coordinates:[3,45]},
    details:{administrativeScopes:[{recordId:'child',request:'one',members:[child],bounds:null,matches:1}]}}
  const groups=groupPlaces([row],new Map([['root',located('ES',null)],['child',located('FR',null)]]),'en')
  assert.deepEqual(groups.map(g=>g.id),['country:FR'])
  assert.equal(branchTarget(groups[0]).listOnly,true)
})
