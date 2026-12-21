import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ClimbingRecordSchema} from '../../dist/climbing/model.js';
import {ClimbingExplorerIndex} from '../../dist/climbing/explorer.js';
import {convertRouteGrade} from '../../dist/climbing/route-grades.js';
import {resolveRatings,emptyRatingAuthority} from '../../dist/climbing/ratings.js';
import {emptyRopedClimb,emptyRouteStructure} from '../../dist/climbing/roped-model.js';
import {ClimbingEditorPlacesIndex} from '../../dist/climbing/editor-places.js';
import {ClimbingEditorBrowseIndex} from '../../dist/climbing/editor-browse.js';
import {findMountedAccessMap} from './mounted-access-map.mjs';
import {pendingMapControl} from './pending-map-control.mjs';
import {gradeFormItemXPath,gradeEditorScope,validGradeEditorScope} from './grade-editor-scope.mjs';
import {guideSection} from '../../dist/climbing/guide-access.js';
import {paintRoute,routeLabelsSvg} from '../../dist/climbing/topo-renderer.js';

const host='30000000-0000-4000-8000-000000000099';
const id=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
const hash=buffer=>createHash('sha256').update(buffer).digest('hex');

export async function ownerFixture(sharp,marked=false,pendingAssessments=false,gradeMarks=false,documentary=false){
  const width=240,height=150,raw={width,height,channels:4};
  const pixels=await sharp({create:{...raw,background:'#58646e'}}).raw().toBuffer();
  const original=await sharp(pixels,{raw}).png().toBuffer();
  const lines=[{kind:'PROBLEM',id:id(5),name:'Fixture traverse',grade:'6B',x:55,color:[255,0,227]},
    {kind:'ROUTE',id:id(6),name:'Fixture crack',grade:'6a+',x:163,color:[187,0,0]}];
  const labels=[],routes=[];
  for(const [i,line] of lines.entries()){
    const mask=new Uint8Array(width*height),anchor=[line.x,112];
    for(let y=25;y<=anchor[1];y++)mask[y*width+line.x]=255;
    paintRoute(pixels,mask,width,height,line.color);labels.push({number:i+1,anchor,color:line.color});
    routes.push({climbId:line.id,kind:line.kind,number:i+1,start:anchor,color:'#'+Buffer.from(line.color).toString('hex'),inkPixels:88,labelDrawn:true});
  }
  const processed=await sharp(pixels,{raw}).composite([{input:routeLabelsSvg(labels,width,height)}]).png().toBuffer();
  const images=new Map([[hash(original),original],[hash(processed),processed]]);
  const record=(id,kind,name,parentId,extra={})=>ClimbingRecordSchema.parse({id,kind,name,parentId,revision:1,description:'Reviewed fixture',visibility:'PUBLIC',
    stage:'DEVELOPMENT_ADVANCED',generated:false,spatial:{point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]},
    grade:null,characteristics:[],sources:[{sourceId:'fixture-guide',subjectId:id,title:'Fixture guide'}],media:[],establishment:[],
    sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
  const records=[record(id(1),'REGION','Fixture region',null),record(id(2),'AREA','Fixture area',id(1)),record(id(3),'SECTOR','Fixture sector',id(2))];
  const sourceMedia=[];
  const sheet=async(n,role,mapId,order,page,extra={})=>{
    const png=await sharp({create:{width:48,height:32,channels:3,background:{r:20*n,g:36,b:66}}}).png().toBuffer();
    const sha256=hash(png);images.set(sha256,png);
    sourceMedia.push({id:id(100+n),assetId:id(100+n),kind:'SOURCE_MAP',provider:'CATALOG',revision:1,problemIds:[],
      status:'READY',mimeType:'image/png',byteSize:png.length,sha256,attribution:'Fixture guide map '+(order+1),
      source:{sourceId:id(70),sourceDocumentId:id(71),role,mapId,page,order,crop:null,...extra}});
  };
  for(let n=1;n<=3;n++)await sheet(n,'PAGE',id(80),0,n,{printedPage:n+20});
  await sheet(4,'FIGURE',id(80),0,1,{joinedPages:[1,2,3],
    joins:[[1,2],[2,3]].map(pages=>({pages,evidence:'Matching trail and contour cross the gutter.',reason:'verified'}))});
  for(let n=5;n<=7;n++)await sheet(n,'PAGE',id(80+n),n-4,n);
  records[2]=record(id(3),'SECTOR','Fixture sector',id(2),{media:sourceMedia});
  const start=[-9.093,38.44],entry=[-9.09,38.44];
  records.push(record(id(21),'PARKING','Guide parking',id(2),{sectorIds:[id(3)],
    spatial:{point:{type:'Point',coordinates:start},footprint:null,horizontalUncertaintyMetres:15,precision:'APPROXIMATE',evidenceIds:[id(23)]},
    parkingEstimate:{basis:'GUIDE_TRACE_START',evidenceIds:[id(23)]}}));
  const section=guideSection([start,entry],id(24),{sourceId:id(70),edition:id(71),evidenceId:id(23),recordedAt:'2025-01-01T00:00:00Z'},true);
  records.push(record(id(24),'PATH_SEGMENT','Unmapped section',null,{pathSections:[section],line:{type:'LineString',coordinates:section.coordinates}}));
  records.push(record(id(22),'APPROACH','Guide approach',id(2),{sectorId:id(3),parkingId:id(21),segmentIds:[id(24)],description:'Walk from the gate to the sector.'}));
  const common={provider:'ROCKDEV',status:'READY',mimeType:'image/png',revision:1,problemIds:lines.map(l=>l.id)};
  const photo={...common,id:id(7),assetId:id(7),kind:'PHOTO',sha256:hash(original),byteSize:original.length};
  const topo={...common,id:id(8),assetId:id(8),versionId:id(9),kind:'TOPO',sha256:hash(processed),byteSize:processed.length,publication:{
    contract:'rocksuite.topo-publication.v2',renderer:'rocksuite.topo-renderer.v2',viewId:photo.id,revisionId:id(9),imageSha256:hash(processed),
    photoSha256:hash(original),originalSha256:hash(original),preparationEvidenceId:null,verificationEvidenceId:id(10),expectedClimbIds:lines.map(l=>l.id),routes}};
  records.push(record(host,'BOULDER','Fixture boulder',id(3),{media:[photo,{...photo,id:id(11),assetId:id(11)},topo],
    spatial:{point:{type:'Point',coordinates:[-9.09,38.44]},precision:'PRECISE',horizontalUncertaintyMetres:2,evidenceIds:[],footprint:null}}));
  for(const line of lines)records.push(record(line.id,line.kind,line.name,host,{grade:{system:line.kind==='PROBLEM'?'Font':'French',value:line.grade},
    climb:{schemaVersion:1,ownership:'ROCK',rockId:host,sectorId:id(3),areaId:id(2),regionId:id(1),routeId:null,omissions:[],drawings:[]}}));
  let documentaryControls,staleDigest;
  if(marked){
    const cliffId=id(60),routeId=id(61),heldId=id(62),holdingPhoto=id(63),verifiedPhoto=id(64);
    const raw=await sharp({create:{width,height,channels:3,background:'#788977'}}).png().toBuffer(),rawSha=hash(raw);
    const stale=await sharp({create:{width,height,channels:3,background:'#544877'}}).png().toBuffer(),staleSha=hash(stale);
    images.set(rawSha,raw);images.set(staleSha,stale);staleDigest=staleSha;
    const originalA={...photo,id:holdingPhoto,assetId:holdingPhoto,sha256:rawSha,byteSize:raw.length,problemIds:[routeId]};
    const originalB={...photo,id:verifiedPhoto,assetId:verifiedPhoto,problemIds:[routeId]};
    const renderedA={...topo,id:id(65),assetId:id(65),sha256:staleSha,problemIds:[routeId],
      publication:{...topo.publication,imageSha256:staleSha,viewId:holdingPhoto,photoSha256:rawSha,originalSha256:rawSha,
        expectedClimbIds:[routeId],routes:[{...routes[0],climbId:routeId,kind:'ROUTE',number:1}]}};
    const renderedB={...topo,id:id(66),assetId:id(66),problemIds:[routeId],
      publication:{...topo.publication,viewId:verifiedPhoto,expectedClimbIds:[routeId],
        routes:[{...routes[1],climbId:routeId,number:1}]}};
    const media=[originalA,originalB,renderedA,renderedB];
    const publishedCliff=record(cliffId,'CLIFF','Independently positioned cliff',id(3),{media,
      spatial:{point:{type:'Point',coordinates:[-9.08891,38.43977]},precision:'PRECISE',horizontalUncertaintyMetres:2,evidenceIds:[id(23)],footprint:null}});
    const clue={reason:'DOUBTFUL',sourceIds:[id(70)],since:'2026-11-01T00:00:00Z',note:'The source sheet association awaits human review'};
    const climb={schemaVersion:1,ownership:'ROCK',rockId:cliffId,sectorId:id(3),areaId:id(2),regionId:id(1),routeId:null,omissions:[],drawings:[],
      processing:[{key:'pending-original-a',element:'line',status:'PENDING',reason:'The original drawing for the first photo is pending',
        source:{sourceDocumentId:id(71),sourceSha256:'c'.repeat(64),evidenceIds:[id(23)],originalPhotoSha256:rawSha,projectedPhotoSha256:rawSha}}]};
    const route=record(routeId,'ROUTE','Fixture marked route',cliffId,{review:'MARKED_PENDING',climb,media,grade:{system:'French',value:'6a+'},
      verification:{unverified:[{...clue,field:'name'},{...clue,field:'climb',key:'rockId',evidenceIds:[id(23)]}]}});
    const held=record(heldId,'ROUTE','Legacy private pending route',cliffId,{review:'PENDING'});
    if(documentary){
      const jpg=await sharp({create:{width:120,height:90,channels:3,background:'#42566c'}}).jpeg().toBuffer();
      const jpegSha=hash(jpg),credit='Fixture authored documentary caption credit',scope=id(73),legacyId=id(76);
      const oldBytes=await sharp({create:{width:128,height:92,channels:3,background:'#8f7745'}}).jpeg().toBuffer(),oldSha=hash(oldBytes);
      images.set(jpegSha,jpg);images.set(oldSha,oldBytes);
      const documentaryPhoto={id:id(74),assetId:id(74),kind:'PHOTO',provider:'CATALOG',status:'READY',revision:1,problemIds:[],
        mimeType:'image/jpeg',byteSize:jpg.length,sha256:jpegSha,attribution:credit,documentaryPhoto:{
          sourceId:scope,sourceDocumentId:id(71),sourceSubjectId:routeId,evidenceId:id(23),evidenceSha256:hash('fixture caption evidence'),originalSha256:jpegSha}};
      route.sources.push({sourceId:scope,subjectId:routeId,title:'Fixture guide documentary source'});
      route.media.push(documentaryPhoto);ClimbingRecordSchema.parse(route);
      // Legacy no-flag control, never made a documentary citation merely by attribution.
      const legacy={...documentaryPhoto,id:id(77),assetId:id(77),sha256:oldSha,byteSize:oldBytes.length,attribution:'Fixture ordinary caption credit'};
      delete legacy.documentaryPhoto;
      records.push(record(legacyId,'ROUTE','Fixture ordinary photo control',cliffId,{climb:{...climb,processing:[]},media:[legacy]}));
      documentaryControls={photo:documentaryPhoto,legacyId,legacySha:oldSha,legacyCredit:legacy.attribution};
    }

    if(gradeMarks){
      const gradeClue={reason:'DOUBTFUL',sourceIds:[id(70)],since:'2026-11-01T00:00:00Z',field:'grade',note:'Independent historical grade reading differs'};
      const conversion=convertRouteGrade({system:'YDS',value:'5.11b'});
      assert.equal(conversion.status,'CONVERTED');assert.ok(conversion.french?.value);
      const grade={system:'French',value:conversion.french.value};
      const rawRatings=resolveRatings({kind:'ROUTE',createdByHuman:false,baseline:grade,sourceQuality:null});
      route.grade=grade;route.gradeConversion=conversion;route.ratings=rawRatings;
      route.verification={unverified:[...route.verification.unverified,gradeClue]};
      route.roped=emptyRopedClimb();route.route={...emptyRouteStructure(),pitchIds:[id(69),id(75)],pitchSequenceComplete:true,statedPitchCount:2};
      const pitch=(pitchId,pitchName,grade,mark)=>record(pitchId,'PITCH',pitchName,routeId,{grade:{system:'French',value:grade},
        roped:emptyRopedClimb(),climb:{...climb,routeId,processing:[]},...(mark?{review:'MARKED_PENDING',verification:{unverified:[gradeClue]}}:{})});
      records.push(pitch(id(69),'Fixture marked pitch','6c',true),pitch(id(75),'Fixture verified pitch','6a',false));
      const consensus=resolveRatings({kind:'ROUTE',createdByHuman:false,baseline:grade,sourceQuality:null,
        authority:{...emptyRatingAuthority(),gradeEverEstablished:true,grade:{lower:'7a',upper:'7a',voters:5}}});
      records.push(record(id(67),'ROUTE','Fixture community route',cliffId,{grade:{system:'French',value:'7a'},gradeConversion:conversion,ratings:consensus,
        review:'MARKED_PENDING',verification:{unverified:[gradeClue]},climb:{...climb,processing:[]},roped:emptyRopedClimb()}),
        record(id(68),'ROUTE','Fixture verified route',cliffId,{grade:{system:'French',value:'6a'},climb:{...climb,processing:[]},roped:emptyRopedClimb()}));
      // These are ordinary read DTO controls, not owner-admission or source delivery claims.
      for(const r of [route,...records.slice(-4)])ClimbingRecordSchema.parse(r);
    }
    records.push(publishedCliff,route,held);
  }
  if(pendingAssessments){
    const cliffId=id(160),routeId=id(161),adjacentId=id(162),sourceId=id(72),sourceDocumentId=id(73);
    const base={sourceDocumentId,sourceSha256:'c'.repeat(64),scopeSha256:'d'.repeat(64),originalsSha256:'e'.repeat(64),
      evidenceIds:[id(23)],sectorId:id(3)};
    const locationScope={...base,questionKey:'a'.repeat(64)},mapScope={...base,questionKey:'b'.repeat(64)};
    const guideMaps={status:'PENDING',reason:'Current sector originals await map review',source:mapScope};
    // Existing independently retained map media, parking, trail and boulder
    // are still in the real projection; these are read fixtures, not new
    // conflicting same-contribution assertions.
    records[2]=record(id(3),'SECTOR','Fixture sector',id(2),{media:sourceMedia,
      container:{schemaVersion:1,neighbourEvidenceIds:[id(23)],boundary:{basis:'UNKNOWN',evidenceIds:[]},guideMaps}});
    const originalPhoto={...photo,id:id(164),assetId:id(164),problemIds:[routeId]};
    const verifiedTopo={...topo,id:id(166),assetId:id(166),problemIds:[routeId],
      publication:{...topo.publication,viewId:originalPhoto.id,expectedClimbIds:[routeId],
        routes:[{...routes[1],climbId:routeId,number:1}]}};
    const media=[originalPhoto,verifiedTopo];
    const cliff=record(cliffId,'CLIFF','Verified named unlocated cliff',id(3),{media});
    const climb={schemaVersion:1,ownership:'ROCK',rockId:cliffId,sectorId:id(3),areaId:id(2),regionId:id(1),routeId:null,omissions:[],drawings:[],
      processing:[{key:'position-assessment',element:'location',status:'PENDING',reason:'Current cliff position needs review',sourceAssessment:locationScope},
        {key:'guide-map-assessment',element:'container_maps',status:'PENDING',reason:guideMaps.reason,sourceAssessment:mapScope}]};
    const route=record(routeId,'ROUTE','Fixture pending source route',cliffId,{climb,media,grade:{system:'French',value:'6a+'}});
    const adjacent=record(adjacentId,'ROUTE','Fixture adjacent route',cliffId,{climb:{...climb,processing:[]}});
    records.push(cliff,route,adjacent);
  }
  const index=new ClimbingExplorerIndex(records.filter(record=>record.review!=='PENDING').map(record=>({record,updatedAt:'2026-11-01T00:00:00Z'})),new Map(),'fixture-v2');
  if(documentary){
    const selected=index.item(id(61)),short=selected.media.find(m=>m.id===documentaryControls.photo.id);
    assert.deepEqual(short.documentaryPhoto,documentaryControls.photo.documentaryPhoto);
    assert.ok(!index.item(id(60)).media.some(m=>m.documentaryPhoto));
    assert.ok(!index.item(documentaryControls.legacyId).media.some(m=>m.documentaryPhoto));
  }
  return {index,images,processed:hash(processed),original:hash(original),stale:staleDigest,lines,documentaryControls};
}

export async function exerciseRecordContract({page,app,base,sharp}){
  const fixture=await ownerFixture(sharp);
  const db=app==='rockdb';
  const detail=db?'/api/v1/explorer/detail':'/api/v1/rockdev/climbing/explorer/detail';
  await page.route('**'+detail+'?**',r=>r.fulfill({json:fixture.index.item(new URL(r.request().url()).searchParams.get('id'))}));
  if(db)for(const path of ['items','map'])await page.route('**/api/v1/explorer/'+path+'?**',r=>{
    const params=Object.fromEntries(new URL(r.request().url()).searchParams);
    const result=fixture.index.page(params);
    return r.fulfill({json:{...result,contract:'rockdb.explorer-page.v1'}});
  });
  await page.route(db?'**/api/v1/explorer/media/*':'**/api/v1/rockdev/climbing/media/*',r=>{
    const body=fixture.images.get(new URL(r.request().url()).pathname.split('/').at(-1));assert.ok(body);
    return r.fulfill({body,contentType:'image/png'});
  });
  const url=db?'/?view=map&selected='+host+'&tab=climbing&lng=-9.09&lat=38.44&zoom=17':
    '/?view=map&place='+host+'&tab=climbing&map=-9.09%2C38.44%2C17%2C0';
  await page.goto(base+url,{waitUntil:'domcontentloaded'});
  const panel=page.locator('.explorer-panel-host:visible'),details=panel.locator('[data-record-id="'+host+'"]');
  await details.waitFor();await panel.getByText('Fixture guide',{exact:true}).first().waitFor();
  const card=details.locator('.rockexplorer-topo-card');await card.waitFor();
  assert.equal(await card.count(),1);
  const original=card.locator('.rockexplorer-topo-original');assert.equal(await original.getAttribute('open'),null);
  const actual=await card.locator('img.boulder-photo').evaluateAll(async images=>Promise.all(images.map(async img=>{
    await img.decode();const bytes=await (await fetch(img.currentSrc)).arrayBuffer();
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  })));
  assert.deepEqual(actual,[fixture.processed,fixture.original]);
  const labels=await card.locator('li').allInnerTexts();
  for(const [i,line] of fixture.lines.entries()){
    assert.ok(labels[i].includes(line.name)&&labels[i].includes(line.grade));
    assert.equal(await card.locator('li').nth(i).getAttribute('value'),String(i+1));
  }
  // The rock's climbs are listed with its topo; a climb opens on its own topo (2.7.0).
  await card.getByRole('button',{name:'Fixture crack',exact:true}).first().click();
  const selected=panel.locator('[data-record-id="'+id(6)+'"]');await selected.waitFor();
  assert.equal(await selected.getAttribute('data-section'),'climbing');
  const summary=panel.locator('.rockexplorer-record-summary');
  assert.match(await summary.innerText(),/Route/);assert.match(await summary.innerText(),/6a\+/);
  const route=await summary.innerText();
  await panel.getByRole('navigation',{name:'Place hierarchy'}).getByRole('button',{name:'Fixture sector',exact:true}).click();
  await panel.locator('[data-record-id="'+id(3)+'"]').waitFor();
  await panel.getByRole('button',{name:'Parking and Approach',exact:true}).click();
  const access=panel.locator('[data-record-id="'+id(3)+'"]');await access.waitFor();
  const maps=access.locator('.rockexplorer-source-map');await maps.nth(3).waitFor();
  assert.equal(await maps.count(),4);
  for(const n of [21,22,23])await maps.first().getByRole('button',{name:'Page '+n,exact:true}).waitFor();
  const estimate=access.getByText('Estimated parking',{exact:true});await estimate.waitFor();
  await access.getByText('Walking directions',{exact:true}).click();
  await page.context().setOffline(true);
  try{
    await access.getByRole('button',{name:'Start walking directions'}).click();
    assert.equal(await access.locator('p[aria-live]').innerText(),'Estimated connector');
    await access.getByRole('button',{name:'Next step'}).click();
    assert.equal(await access.locator('p[aria-live]').innerText(),'End of recorded walk');
  }finally{await page.context().setOffline(false);}
  return {processed:actual[0],original:actual[1],cards:1,legend:labels,route,directMaps:4,originalPages:[21,22,23],offlineEstimatedLeg:true};
}


export async function exerciseMarkedRecordContract({page,app,base,sharp,pendingAssessments=false,gradeMarks=false,documentary=false}){
  const fixture=await ownerFixture(sharp,!pendingAssessments,pendingAssessments,gradeMarks,documentary),db=app==='rockdb',
    cliff=id(pendingAssessments?160:60),route=id(pendingAssessments?161:61),held=id(62);
  const items=[...Array.from({length:3},(_,n)=>fixture.index.item(id(n+1))),fixture.index.item(cliff),fixture.index.item(route)].filter(Boolean);
  assert.ok(!fixture.index.item(held));
  let fixtureWriteAttempts=0;
  const detail=db?'/api/v1/explorer/detail':'/api/v1/rockdev/climbing/explorer/detail';
  await page.route('**'+detail+'?**',r=>{
    const item=fixture.index.item(new URL(r.request().url()).searchParams.get('id'));
    return r.fulfill(item?{json:item}:{status:404,json:{error:'climbing_unavailable'}});
  });
  if(db)for(const path of ['items','map'])await page.route('**/api/v1/explorer/'+path+'?**',r=>{
    const params=Object.fromEntries(new URL(r.request().url()).searchParams),result=fixture.index.page(params);
    return r.fulfill({json:{...result,contract:'rockdb.explorer-page.v1'}});
  });
  else {
    const places=new ClimbingEditorPlacesIndex(fixture.index),browse=new ClimbingEditorBrowseIndex(fixture.index);
    if(gradeMarks){
      await page.route('**/api/v1/rockdev/climbing/explorer?**',r=>r.fulfill({json:fixture.index.page(Object.fromEntries(new URL(r.request().url()).searchParams))}));
      await page.route('**/api/v1/rockdev/climbing/records/*',r=>{
        const item=fixture.index.item(new URL(r.request().url()).pathname.split('/').at(-1));
        return item?.view?.record?r.fulfill({json:item.view.record}):r.fulfill({status:404,json:{error:'climbing_unavailable'}});
      });
      await page.route('**/api/v1/rockdev/climbing/commands',r=>{fixtureWriteAttempts++;return r.fulfill({status:409,json:{error:'fixture_read_only'}});});
    }
    await page.route(/\/api\/v5\/rockdev\/places\/[^/?]+\?detailContract=6$/u,r=>{
      const requested=new URL(r.request().url()).pathname.split('/').at(-1),detail=places.detail(requested);
      const capabilities=Object.fromEntries(['rename','lifecycle','position','geometry'].map(key=>[key,{transport:'DIRECT'}]));
      return r.fulfill(detail?{json:{...detail,capabilities}}:{status:404,json:{error:'climbing_unavailable'}});
    });
    for(const suffix of ['/v7/rockdev/places/viewport','/v1/rockdev/map-nodes/viewport'])await page.route('**/api'+suffix+'?**',r=>{
      const query=new URL(r.request().url()).searchParams,zoom=Number(query.get('zoom')??17);
      return r.fulfill({json:places.page({view:'VIEWPORT',west:-10,south:38,east:-8,north:39,zoom,limit:100},()=> 'marked-fixture')});
    });
    for(const mode of ['browse','search'])await page.route('**/api/v7/rockdev/'+mode+'?**',r=>{
      const query=new URL(r.request().url()).searchParams,mode=query.get('mode')==='TREE'?'TREE':'FLAT';
      const result=browse.page({mode,q:query.get('q')??''},()=> 'marked-fixture');
      return r.fulfill({json:{schemaVersion:2,contract:'topomare.rockdev.browse-page.v2',mode,nodes:result.nodes,nextCursor:result.nextCursor,filterCatalogVersion:1}});
    });
  }
  await page.route(db?'**/api/v1/explorer/media/*':'**/api/v1/rockdev/climbing/media/*',r=>{
    const body=fixture.images.get(new URL(r.request().url()).pathname.split('/').at(-1));
    return body?r.fulfill({body,contentType:body[0]===0xff&&body[1]===0xd8?'image/jpeg':'image/png'}):r.fulfill({status:404});
  });
  const url=db?'/?view=map&selected='+cliff+'&tab=climbing&lng=-9.09&lat=38.44&zoom=17':
    '/?view=map&place='+cliff+'&tab=climbing&map=-9.09%2C38.44%2C17%2C0';
  await page.goto(base+url,{waitUntil:'domcontentloaded'});
  const panel=page.locator('.explorer-panel-host:visible');
  const cliffDetail=panel.locator('[data-record-id="'+cliff+'"]');
  await cliffDetail.waitFor();
  if(documentary){
    const {photo,legacyId,legacySha,legacyCredit}=fixture.documentaryControls;
    const docLabel='Documentary photo',pendingLabel='Drawn line pending';
    assert.equal(await cliffDetail.getByText(docLabel,{exact:true}).count(),0,'source documentary photo is not inherited by the cliff');
    await cliffDetail.getByRole('button',{name:/Fixture marked route/}).first().click();
    const routeDetail=panel.locator('[data-record-id="'+route+'"]');await routeDetail.waitFor();
    const doc=routeDetail.locator('.rockexplorer-topo-card').filter({has:page.getByText(docLabel,{exact:true})});
    await doc.waitFor();assert.equal(await doc.count(),1);
    await doc.getByText(photo.attribution,{exact:true}).waitFor();
    const img=doc.locator('img.boulder-photo');await img.waitFor();
    const alt=await img.getAttribute('alt');assert.ok(alt.startsWith('Fixture marked route')&&alt.endsWith(docLabel),'documentary accessible identity');
    const digest=await img.evaluate(async image=>{await image.decode();const bytes=await (await fetch(image.currentSrc)).arrayBuffer();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');});
    assert.equal(digest,photo.sha256);
    assert.equal(await doc.locator('.rockexplorer-topo-routes').count(),0,'documentary image has no drawn routes or legend');
    assert.equal(await doc.locator('.rockexplorer-topo-actions').count(),0,'no native topo action on documentary image');
    assert.equal(await doc.getByText(/processing incomplete|Drawn line pending/u).count(),0,'no manufactured documentary processing status');
    await routeDetail.getByText(pendingLabel,{exact:true}).first().waitFor();
    const shown=await routeDetail.locator('img.boulder-photo').evaluateAll(imgs=>imgs.map(img=>img.getAttribute('src')));
    assert.ok(shown.some(url=>url.includes('/'+fixture.processed)),'different verified source line stays visible');
    assert.ok(shown.every(url=>!url.includes('/'+fixture.stale)),'stale scoped ink stays withheld');
    await panel.getByRole('navigation',{name:'Place hierarchy'}).getByRole('button',{name:/Independently positioned cliff/}).click();
    await cliffDetail.waitFor();
    await cliffDetail.getByRole('button',{name:'Fixture ordinary photo control',exact:true}).first().click();
    const old=panel.locator('[data-record-id="'+legacyId+'"]');await old.waitFor();
    const legacy=old.locator('.rockexplorer-topo-card').filter({has:page.getByText(legacyCredit,{exact:true})});
    await legacy.waitFor();assert.equal(await legacy.getByText(docLabel,{exact:true}).count(),0);
    await legacy.getByText('Original topo · processing incomplete',{exact:true}).waitFor();
    assert.ok((await legacy.locator('img.boulder-photo').getAttribute('src')).includes('/'+legacySha));
    return {route,cliff,documentaryPhoto:photo.id,documentarySha256:digest,documentaryLabel:true,credit:true,accessible:true,
      noTopoLegend:true,noTopoAction:true,noDocumentaryPending:true,climbLinePending:true,verifiedOtherView:true,withholdsStale:true,
      noCliffInheritance:true,legacyWithoutFlag:true,legacyPendingUnchanged:true};
  }
  if(gradeMarks){
    const marked=fixture.index.item(route).view.record,expectedGrade=marked.grade.value,gradeMarker='[data-unverified-field="grade"]',
      note='Independent historical grade reading differs';
    const checkMark=async section=>{const tag=section.locator(gradeMarker).first();await tag.waitFor();assert.match(await tag.getAttribute('aria-label'),new RegExp(note));};
    // Compact grade rows are the actual cliff's topology list, not a direct component render.
    const compact=cliffDetail.locator('[data-problem-id="'+route+'"]').first();
    await compact.waitFor();assert.ok((await compact.innerText()).includes(expectedGrade));await checkMark(compact);
    const sibling=cliffDetail.locator('[data-problem-id="'+id(68)+'"]').first();await sibling.waitFor();assert.ok((await sibling.innerText()).includes('6a'));
    assert.equal(await sibling.locator(gradeMarker).count(),0);
    await cliffDetail.getByRole('button',{name:/Fixture marked route/}).first().click();
    const routeDetail=panel.locator('[data-record-id="'+route+'"]');await routeDetail.waitFor();
    const conversion=routeDetail.locator('p').filter({hasText:/Source grade/}).first();
    await conversion.waitFor();const conversionText=await conversion.innerText();
    assert.ok(conversionText.includes(marked.gradeConversion.source.value)&&conversionText.includes(marked.gradeConversion.french.value));
    await checkMark(conversion);
    const pitch=routeDetail.locator('li').filter({hasText:'Fixture marked pitch'}).first();
    await pitch.waitFor();assert.ok((await pitch.innerText()).includes('6c'));await checkMark(pitch);
    const verifiedPitch=routeDetail.locator('li').filter({hasText:'Fixture verified pitch'}).first();await verifiedPitch.waitFor();
    assert.ok((await verifiedPitch.innerText()).includes('6a'));assert.equal(await verifiedPitch.locator(gradeMarker).count(),0);
    // A separate independent community value must not inherit the source-baseline mark.
    await panel.getByRole('navigation',{name:'Place hierarchy'}).getByRole('button',{name:/Independently positioned cliff/}).click();
    await cliffDetail.waitFor();
    await cliffDetail.getByRole('button',{name:'Fixture community route',exact:true}).first().click();
    const community=panel.locator('[data-record-id="'+id(67)+'"]');await community.waitFor();
    const ratings=community.getByRole('region',{name:'Grade and quality'});await ratings.waitFor();
    const consensus=ratings.locator('div').filter({hasText:'Community consensus'}).first();await consensus.waitFor();
    assert.ok((await consensus.innerText()).includes('7a'));assert.equal(await consensus.locator(gradeMarker).count(),0);
    assert.ok((await ratings.innerText()).includes('Starting/source grade'));await checkMark(ratings);
    await panel.getByRole('navigation',{name:'Place hierarchy'}).getByRole('button',{name:/Independently positioned cliff/}).click();await cliffDetail.waitFor();
    const map=await page.evaluateHandle(findMountedAccessMap,'rockdev-places');let pin;
    for(let attempt=0;attempt<24&&!pin;attempt++){
      pin=await map.evaluate(async (mounted,{cliff,route})=>{const data=await mounted.getSource('rockdev-places')?.getData(),features=data?.features??[];
        return features.find(f=>f.properties?.id===cliff&&f.geometry.type==='Point')&&!features.some(f=>f.properties?.id===route);},{cliff,route});
      if(!pin)await new Promise(r=>setTimeout(r,500));
    }
    await map.dispose();assert.ok(pin,'independent cliff pin and no invented route position');
    let editor='not_applicable';
    if(!db){
      // Actual optimized RockDev authoring drawer on the canonical cliff, using owner read responses.
      const author=cliffDetail.locator('details.rockdev-record-authoring').first();
      await author.locator('summary').click();
      const open=author.getByRole('button',{name:/Fixture marked route/}).first();await open.waitFor();await open.click();
      const modal=page.getByRole('dialog',{name:'Edit route'});await modal.waitFor();
      await modal.locator('button[data-section="climbing"]').click();
      const editorGrade=modal.getByRole('textbox',{name:'Source grade',exact:true}).first();await editorGrade.waitFor();
      assert.equal(await editorGrade.inputValue(),expectedGrade);
      const wrapper=editorGrade.locator(gradeFormItemXPath);
      await checkMark(wrapper.locator('[data-ui=form-item-label]'));
      const converted=wrapper.locator('xpath=following-sibling::*[1]');
      await converted.waitFor();
      const conversionTag=converted.locator('xpath=following-sibling::*[1]');
      await conversionTag.waitFor();
      assert.equal(await conversionTag.getAttribute('data-unverified-field'),'grade');
      assert.match(await conversionTag.getAttribute('aria-label'),new RegExp(note));
      const editorWitness=await editorGrade.evaluate(gradeEditorScope);
      assert.ok(validGradeEditorScope(editorWitness,expectedGrade,note),
        'exact grade input, local visible uncertainty and independently marked adjacent French conversion: '+JSON.stringify(editorWitness));
      editor=true;
      await modal.getByRole('button',{name:'Cancel',exact:true}).click();
    }
    assert.equal(fixtureWriteAttempts,0,'grade renderer and edit fixture must not write anything');
    return {route,cliff,gradeRead:true,gradeReason:true,sourceConversion:true,markedPitch:true,verifiedSibling:true,
      independentCommunity:true,markedSourceBaseline:true,cliffPin:true,routePin:false,editor};
  }
  if(pendingAssessments){
    const adjacent=id(162),sector=id(3);
    await cliffDetail.getByRole('button',{name:'Fixture pending source route'}).first().click();
    const routeDetail=panel.locator('[data-record-id="'+route+'"]');
    await routeDetail.waitFor();
    const status=page.getByRole('status').filter({hasText:'Cliff position under review'}).filter({hasText:'Sector guide map under review'});
    await status.waitFor();
    await panel.getByText('Cliff position under review',{exact:true}).first().waitFor();
    await panel.getByText('Sector guide map under review',{exact:true}).first().waitFor();
    const shown=await routeDetail.locator('img.boulder-photo').evaluateAll(imgs=>imgs.map(img=>img.getAttribute('src')));
    assert.ok(shown.some(url=>url.includes('/'+fixture.processed)),'independently verified drawing remains visible');
    assert.equal(fixture.index.item(cliff).geometry,null);
    assert.equal(fixture.index.item(route).geometry,null);
    const map=await page.evaluateHandle(findMountedAccessMap,'rockdev-places');
    const known=fixture.index.item(host).geometry;
    assert.equal(known.type,'Point','independent positive map control requires an actual owner point');
    const controls={cliff,route,host,point:known.coordinates};
    let before,observed,observations=0,centeredToIndependentPoint=false;
    try{
      before=await map.evaluate(pendingMapControl,controls);
      assert.deepEqual(before.forbidden,[],'no invented cliff/route pin in the initial selected viewport');
      // Opening an unlocated route may legitimately leave the camera near its
      // independently known access/parking, rather than inventing a location.
      // The positive boulder can then be outside a narrow mobile map. Navigate
      // the real map to this *existing independently known* point at the same
      // zoom; no source, feature, or selected climb is changed by the driver.
      if(!before.pointInViewport){
        await map.evaluate((mounted,point)=>mounted.jumpTo({center:point}),known.coordinates);
        centeredToIndependentPoint=true;
      }
      for(let attempt=0;attempt<24;attempt++){
        observed=await map.evaluate(pendingMapControl,controls);observations++;
        assert.deepEqual(observed.forbidden,[],'no invented cliff/route pin while observing actual map data');
        if(observed.verified)break;
        await new Promise(resolve=>setTimeout(resolve,500));
      }
      assert.ok(observed?.verified,'no invented cliff or route pin; exact existing rock point must be mapped inside the actual viewport');
    }finally{await map.dispose();}
    await routeDetail.waitFor();await status.waitFor();
    const mapControl={initialPointInViewport:before.pointInViewport,initialProjected:before.projected,
      centeredToIndependentPoint,finalPointInViewport:observed.pointInViewport,exactKnownPoint:observed.exactKnownPoint,
      viewport:observed.viewport,observations};
    await panel.getByRole('navigation',{name:'Place hierarchy'}).getByRole('button',{name:/Verified named unlocated cliff/}).click();
    await cliffDetail.waitFor();
    await cliffDetail.getByRole('button',{name:'Fixture adjacent route'}).first().click();
    const adjacentDetail=panel.locator('[data-record-id="'+adjacent+'"]');await adjacentDetail.waitFor();
    await panel.getByText('Sector guide map under review',{exact:true}).first().waitFor();
    assert.equal(await panel.getByText('Cliff position under review',{exact:true}).count(),0,'adjacent route does not inherit another climb position');
    await panel.getByRole('navigation',{name:'Place hierarchy'}).getByRole('button',{name:'Fixture sector'}).click();
    const sectorDetail=panel.locator('[data-record-id="'+sector+'"]');await sectorDetail.waitFor();
    await sectorDetail.getByText('Sector guide map under review',{exact:true}).first().waitFor();
    await sectorDetail.getByText('Original guide maps',{exact:true}).first().waitFor();
    await sectorDetail.getByText('Guide parking',{exact:true}).first().waitFor();
    return {route,cliff,adjacent,cliffPin:false,routePin:false,verifiedPhoto:true,guideMapsPending:true,
      adjacentLocationPending:false,independentGuideMaps:true,parking:true,mapControl};
  }
  await cliffDetail.getByRole('button',{name:/Fixture marked route.*Unverified.*awaits human review/i}).first().click();
  const routeDetail=panel.locator('[data-record-id="'+route+'"]');
  await routeDetail.waitFor();
  await panel.getByText('Awaiting human review',{exact:true}).first().waitFor();
  const placement=page.getByRole('status').filter({hasText:'Physical cliff placement'}).filter({hasText:'Independently positioned cliff'});
  await placement.waitFor();
  await placement.getByLabel(/Unverified.*awaits human review/i).focus();
  await page.locator('[data-ui=popover]').filter({hasText:'The source sheet association awaits human review'}).waitFor();
  await routeDetail.getByText('Drawn line pending',{exact:true}).first().waitFor();
  const shown=await routeDetail.locator('img.boulder-photo').evaluateAll(imgs=>imgs.map(img=>img.getAttribute('src')));
  assert.ok(shown.some(url=>url.includes('/'+fixture.processed)),'the verified photo remains available');
  assert.ok(shown.every(url=>!url.includes('/'+fixture.stale)),'matching stale ink is withheld');
  assert.equal(await panel.getByText('Legacy private pending route',{exact:true}).count(),0);
  assert.equal(items.find(item=>item.id===cliff).geometry.type,'Point');
  assert.equal(items.find(item=>item.id===route).geometry,null);
  await panel.getByRole('navigation',{name:'Place hierarchy'}).getByRole('button',{name:/Independently positioned cliff/}).click();
  await cliffDetail.waitFor();
  assert.equal(await placement.count(),0);
  const map=await page.evaluateHandle(findMountedAccessMap,'rockdev-places');
  let coordinates;
  for(let attempt=0;attempt<24&&!coordinates;attempt++){
    coordinates=await map.evaluate(async (mounted,{cliff,route})=>{
      const data=await mounted.getSource('rockdev-places')?.getData(),features=data?.features??[];
      const pin=features.find(feature=>feature.properties?.id===cliff&&feature.geometry.type==='Point');
      return pin&&!features.some(feature=>feature.properties?.id===route)?pin.geometry.coordinates:undefined;
    },{cliff,route});
    if(!coordinates)await new Promise(resolve=>setTimeout(resolve,500));
  }
  assert.deepEqual(coordinates,[-9.08891,38.43977]);
  await map.dispose();
  return {route,cliff,cliffPin:true,routePin:false,markedPlacement:true,hiddenLegacy:true,verifiedPhoto:true};
}
