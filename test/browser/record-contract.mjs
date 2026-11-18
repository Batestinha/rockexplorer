import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ClimbingRecordSchema} from '../../dist/climbing/model.js';
import {ClimbingExplorerIndex} from '../../dist/climbing/explorer.js';
import {paintRoute,routeLabelsSvg} from '../../dist/climbing/topo-renderer.js';

const host='30000000-0000-4000-8000-000000000099';
const id=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
const hash=buffer=>createHash('sha256').update(buffer).digest('hex');

async function ownerFixture(sharp){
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
  const common={provider:'ROCKDEV',status:'READY',mimeType:'image/png',revision:1,problemIds:lines.map(l=>l.id)};
  const photo={...common,id:id(7),assetId:id(7),kind:'PHOTO',sha256:hash(original),byteSize:original.length};
  const topo={...common,id:id(8),assetId:id(8),versionId:id(9),kind:'TOPO',sha256:hash(processed),byteSize:processed.length,publication:{
    contract:'rocksuite.topo-publication.v2',renderer:'rocksuite.topo-renderer.v2',viewId:photo.id,revisionId:id(9),imageSha256:hash(processed),
    photoSha256:hash(original),originalSha256:hash(original),preparationEvidenceId:null,verificationEvidenceId:id(10),expectedClimbIds:lines.map(l=>l.id),routes}};
  records.push(record(host,'BOULDER','Fixture boulder',id(3),{media:[photo,{...photo,id:id(11)},topo],
    spatial:{point:{type:'Point',coordinates:[-9.09,38.44]},precision:'PRECISE',horizontalUncertaintyMetres:2,evidenceIds:[],footprint:null}}));
  for(const line of lines)records.push(record(line.id,line.kind,line.name,host,{grade:{system:line.kind==='PROBLEM'?'Font':'French',value:line.grade},
    climb:{schemaVersion:1,ownership:'ROCK',rockId:host,sectorId:id(3),areaId:id(2),regionId:id(1),routeId:null,omissions:[],drawings:[]}}));
  const index=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-01T00:00:00Z'})),new Map(),'fixture-v2');
  return {index,images,processed:hash(processed),original:hash(original),lines};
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
  await details.locator('.rockexplorer-record-children').getByRole('button',{name:'Fixture crack'}).click();
  const selected=panel.locator('[data-record-id="'+id(6)+'"]');await selected.waitFor();
  assert.equal(await selected.getAttribute('data-section'),'overview');
  const summary=panel.locator('.rockexplorer-record-summary');
  assert.match(await summary.innerText(),/Route/);assert.match(await summary.innerText(),/6a\+/);
  return {processed:actual[0],original:actual[1],cards:1,legend:labels,route:await summary.innerText()};
}
