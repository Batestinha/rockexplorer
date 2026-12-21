import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile,stat,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium,firefox} from 'playwright-core';
import {findMountedAccessMap} from './mounted-access-map.mjs';
import {cameraJourneys} from './camera-journeys.mjs';
import {choosePlaceSection} from './place-section-controls.mjs';
const rd=resolve(process.env.ROCKDEV_CHECKOUT??'../rockdev'),db=resolve(process.env.ROCKDB_CHECKOUT??'../rockdb'),proof=resolve(process.env.PARITY_EVIDENCE??'../evidence/browser');
await mkdir(proof,{recursive:true});
process.chdir(rd);
const {productionFixture}=await import(pathToFileURL(rd+'/scripts/ui-qualification/production-fixture.mjs'));
const report={fixtureErrors:[],cases:[]},dev=await productionFixture({build:rd+'/apps/rockdev-web/dist',report});
const markedSource=process.env.PARITY_MARKED_RECORD_ONLY==='yes'&&process.env.PARITY_ROCKDEV_WEB_ORIGIN?new URL(process.env.PARITY_ROCKDEV_WEB_ORIGIN):undefined;
if(markedSource&&!['127.0.0.1','localhost'].includes(markedSource.hostname))throw Error('The RockDev source fixture requires loopback');
const reference=process.env.ROCKDEV_REFERENCE_BUILD?await productionFixture({build:resolve(process.env.ROCKDEV_REFERENCE_BUILD),report}):undefined;
const {workspaceDrawpileBoundary,isolatedBrowserHeaders}=await import(pathToFileURL(rd+'/scripts/tests/workspace-drawpile-boundary.mjs'));
const drawpile=workspaceDrawpileBoundary(dev.base);
const {navigationPortugalFixture}=await import(pathToFileURL(rd+'/scripts/tests/navigation-portugal-fixture.mjs'));
const routeFixture=await navigationPortugalFixture();
const tile=await readFile(rd+'/scripts/tests/workspace-grid-background.png');
const uuid=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sourceId='10000000-0000-4000-8000-000000000001',dbId=i=>'rockdev:'+sourceId+':'+uuid(300+i);
const items=['REGION','AREA','SECTOR','BOULDER'].map((kind,i)=>({id:dbId(i),source:'ROCKDEV',sourceId,subjectId:uuid(300+i),parentId:i?dbId(i-1):null,kind,name:['Fixture region','Fixture area','Fixture sector','Fixture boulder'][i],description:'Approved fixture place',context:false,geometry:{type:'Point',coordinates:[-9.09066+i*.0001,38.44043]},extent:null,revision:1,updatedAt:'2026-10-22T12:00:00Z',details:{},rootIds:[dbId(0)],media:[],lifecycle:'DEVELOPMENT_ADVANCED',provenance:{}}));
const problemId=uuid(1),docId=uuid(2),revisionId=uuid(3),mediaSha='b'.repeat(64);
const characteristics=[{key:'LANDING',valueSchemaVersion:1,resolution:'DIRECT',value:{stars:2}},{key:'HIGHBALL',valueSchemaVersion:1,resolution:'DIRECT',value:{heightMetres:6}}];
items[3].media=[{id:docId,kind:'TOPO',status:'READY',sha256:mediaSha,revisionId,attribution:'Synthetic annotated topo',mimeType:'image/png',byteSize:tile.length}];
items[3].details={topoPresentations:{[docId]:{schemaVersion:1,photoId:uuid(4),documentId:docId,revisionId,sha256:mediaSha,routes:[{problemId,number:1,color:'#ff00e3',labelDrawn:true,name:'Fixture problem',grade:'6A'}]}}};
items.push({...items[3],id:'rockdev:'+items[3].sourceId+':'+problemId,subjectId:problemId,parentId:items[3].id,kind:'PROBLEM',name:'Fixture problem',description:'Start on the low rail. Finish on the rounded lip.',geometry:null,details:{gradeValue:'6A',characteristics},media:[]});
items.push({...items[0],id:'rockdev:'+sourceId+':'+uuid(5),subjectId:uuid(5),parentId:null,kind:'APPROACH',name:'Fixture approach',description:'Follow the stone steps.',details:{sectors:[items[2].subjectId],parkingId:uuid(6),preferred:true},geometry:{type:'LineString',coordinates:[[-9.092,38.44],[-9.09,38.44043]]}});
items.push({...items[0],id:'rockdev:'+sourceId+':'+uuid(6),subjectId:uuid(6),parentId:null,kind:'PARKING',name:'Fixture parking',description:'Park clear of the gate.',details:{places:[items[2].subjectId]},geometry:{type:'Point',coordinates:[-9.092,38.44]}});
const {RockdevPlaceMediaResponseV5Schema,RockdevPreviewAuthorizationV2Schema}=await import(pathToFileURL(rd+'/packages/contracts/dist/index.js'));
const sharp=createRequire(rd+'/package.json')('sharp');
const {phoneSector,phoneAccess}=await import(pathToFileURL(rd+'/scripts/tests/workspace-phone-fixtures.mjs'));
const accessArea={...phoneSector,placeId:phoneSector.parentPlaceId,parentPlaceId:null,kind:'AREA',depth:0,name:'Fixture access area'};
const areaParking={id:uuid(10),name:'Imported area parking',notes:'Park beside the village square',sources:[],placeIds:[accessArea.placeId]};
const areaAccess={...phoneAccess,placeId:accessArea.placeId,placeKind:'AREA',preferenceRevision:null,parkings:[],approaches:[],ownerContext:[],unmapped:{parkings:[areaParking],approaches:[]}};
phoneAccess.unmapped={parkings:[{id:uuid(8),name:'Unlocated imported parking',notes:'Park by the gate',sources:[],placeIds:[phoneSector.placeId]}],
  approaches:[{id:uuid(9),name:'Imported directions',notes:'Follow the wall to the sector',sources:[],sectorId:phoneSector.placeId,parkingId:uuid(8),estimate:{minutes:5,metres:300,lineOrigin:null}}]};
items.push({...items[0],id:'rockdev:'+sourceId+':'+uuid(8),subjectId:uuid(8),kind:'PARKING',name:'Unlocated imported parking',description:'Park by the gate',geometry:null,details:{places:[items[2].subjectId]}});
items.push({...items[0],id:'rockdev:'+sourceId+':'+uuid(9),subjectId:uuid(9),kind:'APPROACH',name:'Imported directions',description:'Follow the wall to the sector',geometry:null,details:{sectors:[items[2].subjectId],parkingId:uuid(8),sourceAccess:{minutes:5,metres:300,lineOrigin:null}}});
items.push({...items[0],id:'rockdev:'+sourceId+':'+uuid(10),subjectId:uuid(10),parentId:items[1].id,kind:'PARKING',name:areaParking.name,description:areaParking.notes,geometry:null,details:{places:[items[1].subjectId]}});
const {mediaFixture}=await import('./media-fixture.mjs');
items[2].extent={type:'MultiPolygon',coordinates:[phoneSector.footprint.coordinates]};
const richMedia=mediaFixture({schema:RockdevPlaceMediaResponseV5Schema,boulderId:'30000000-0000-4000-8000-000000000099',uuid,presentation:items[3].details.topoPresentations[docId],characteristics,time:'2026-10-22T12:00:00Z'});
items[3].media=richMedia.presentations.map(p=>({id:p.documentId,kind:'TOPO',status:'READY',sha256:mediaSha,revisionId,attribution:'Synthetic annotated topo',mimeType:'image/png',byteSize:tile.length}));
items[3].details.topoPresentations=Object.fromEntries(richMedia.presentations.map(p=>[p.documentId,p]));
items.splice(4,1);
for(const presentation of richMedia.presentations)for(const [i,route] of presentation.routes.entries())items.push({...items[3],id:'rockdev:'+sourceId+':'+route.problemId,subjectId:route.problemId,parentId:items[3].id,kind:'PROBLEM',name:route.name,description:richMedia.descriptions[i],geometry:null,details:{gradeValue:route.grade,characteristics,topoId:presentation.documentId},media:[]});
for(const item of items){const path=[],seen=new Set();let current=item;while(current&&!seen.has(current.id)){seen.add(current.id);path.unshift({id:current.id,name:current.name,kind:current.kind});current=items.find(i=>i.id===current.parentId);}item.path=path;item.hasChildren=items.some(i=>i.parentId===item.id);}
const parkings=[{id:uuid(6),name:'Fixture parking',notes:'Park clear of the farm gate.',capacity:8,revision:1,geometry:{type:'Point',coordinates:[-9.092,38.44]}}];
const trails=[{id:uuid(7),name:'Fixture Rockdev trail',notes:'Rock steps above the beach.',revision:1,parts:[{coordinates:[[-9.093,38.439],[-9.091,38.440],[-9.089,38.441]],difficulty:'T2'}]}];
const overlays=[['geology.rock-types','Rock types'],['land.classification','Land classification'],['land.ownership','Land ownership'],['icnf.composite','Protected areas'],['icnf.rnap','RNAP']].map(([key,title],index)=>({id:uuid(20+index),key,title,color:'#558bd0',status:'READY',snapshotId:uuid(40+index),featureCount:1,sourceUrl:'https://fixture.invalid/source',metadataUrl:null,license:'Synthetic fixture',acquiredAt:'2026-10-22T12:00:00Z',sourceDate:null,displayReleaseId:uuid(60+index),attribution:'Synthetic fixture',tiles:'/v2/rockdev/overlays/'+uuid(20+index)+'/'+uuid(60+index)+'/{z}/{x}/{y}.mvt',group:'CUSTOM',selectable:false,failure:null,sourceBindings:[],geologyRevision:null}));
const mapSources=overlays.map(l=>({id:l.id,title:l.title,revision:l.displayReleaseId,kind:'vector',role:'THEMATIC_OVERLAY',minzoom:0,maxzoom:18,tileSize:256,sourceLayer:'objects',attribution:l.attribution,coverage:null,offlineAllowed:false,overlay:Object.fromEntries(['key','color','status','snapshotId','featureCount','sourceUrl','metadataUrl','license','acquiredAt','sourceDate'].map(k=>[k,l[k]]))}));
const geo={origin:'GEOGRAPHIC',featureId:'beach',name:'Fixture beach',aliases:[],category:'beach',locality:'Sesimbra',localityRelation:'WITHIN',territory:'MAINLAND',location:{type:'Point',coordinates:[-9.09,38.44]},bounds:null,sourceSnapshotId:'fixture',importance:.5};
const snapshot={snapshotId:'fixture',sourceUrl:'https://fixture.invalid/geography',sourceSha256:'a'.repeat(64),snapshotAt:'2026-10-22T12:00:00Z',license:'Synthetic test data',attribution:'Synthetic fixture',territories:['MAINLAND']};
const sharedAppearance={schemaVersion:1,revision:7,containerColors:{REGION:'#7C3AED',AREA:'#06B6D4',SECTOR:'#E11D48'},updatedAt:'2026-10-24T12:00:00Z',updatedBy:null};
const geographic={state:'READY',entries:[geo],nextCursor:null,message:null,snapshot,coverage:'PORTUGAL'};
const geographyProfile={schemaVersion:1,id:'fixture',revision:'1',title:'Fixture geography',workingArea:'WORLD',initialCamera:{center:[-9.09,38.44],zoom:12,bearing:0,pitch:0},regions:[{id:'MAINLAND',label:'Portugal',countryCode:'PT'}],search:{provider:'LOCAL',coverage:'WORLD'},regional:{coverage:'WORLD',maps:true,searchDownloads:true,routing:true,inspection:true,access:true}};
const {aliases:_aliases,importance:_importance,sourceSnapshotId:_sourceSnapshotId,...globalGeo}=geo;
const globalGeographic={...geographic,schemaVersion:2,contract:'topomare.geographic-search.v2',coverage:'WORLD',snapshot:{attribution:snapshot.attribution,snapshotAt:snapshot.snapshotAt},provider:{id:'fixture',attribution:'Synthetic fixture',observedAt:snapshot.snapshotAt,kind:'SNAPSHOT'},entries:[{...globalGeo,regionLabel:'Portugal'}]};
const dbPolicies=[...(await readFile(db+'/ops/images/nginx.conf','utf8')).matchAll(/Content-Security-Policy "([^"]+)"/g)].map(m=>m[1]);
const dbCsp=dbPolicies.at(-1),workerCsp=dbPolicies.find(p=>p.includes("'unsafe-eval'"));
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.wasm':'application/wasm','.json':'application/json','.pbf':'application/x-protobuf'};
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://fixture.local'),p=url.pathname,json=(v,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(v));};
 if(p==='/platform-api/v1/auth/session')return json({authenticated:true,user:{id:'10000000-0000-4000-8000-000000000099',displayName:'Fixture reader'}});
 if(['/api/v1/explorer/maps','/api/v2/explorer/maps'].includes(p))return json({schemaVersion:1,contract:'topomare.maps-2d-provider.v1',revision:'fixture',sources:[{id:'ortofotos',revision:'fixture',title:'Fixture imagery',kind:'raster',role:'IMAGERY_BASEMAP',minzoom:0,maxzoom:22,tileSize:256,attribution:'Synthetic fixture',offlineAllowed:true},...mapSources]});
 if(p==='/api/v1/explorer/trails')return json({schemaVersion:1,contract:'topomare.explorer-trails.v1',records:trails,nextCursor:null});
 if(p==='/api/v1/explorer/parkings')return json({schemaVersion:1,contract:'topomare.explorer-parkings.v1',records:parkings,nextCursor:null});
 if(p.startsWith('/api/v1/explorer/media/')){res.writeHead(200,{'content-type':'image/png'});return res.end(tile);}
 if(p.startsWith('/api/v1/explorer/tiles/')&&!p.includes('/ortofotos/')){res.writeHead(204);return res.end();}
 if(p.startsWith('/api/v1/explorer/tiles/')){res.writeHead(200,{'content-type':'image/png'});return res.end(tile);}
 if(p==='/api/v1/explorer/map-appearance')return json(sharedAppearance);
 if(['/api/v1/explorer/tools','/api/v2/explorer/tools'].includes(p))return json({schemaVersion:1,contract:'topomare.explorer-tools.v1',search:true,route:true,inspect:true});
 if(p==='/api/v1/explorer/search')return json(geographic);
 if(p==='/api/v2/explorer/search')return json(globalGeographic);
 if(p==='/api/v1/explorer/route')return json(routeFixture);
 if(p==='/api/v1/explorer/detail')return json(items.find(i=>i.id===url.searchParams.get('id')));
 if(['/api/v1/explorer/items','/api/v1/explorer/map'].includes(p)){
  const related=items.find(i=>i.id===url.searchParams.get('related'));
  const matches=related?items.filter(i=>i.parentId===related.id||i.kind==='PARKING'&&i.details.places?.includes(related.subjectId)||i.kind==='APPROACH'&&i.details.sectors?.includes(related.subjectId)):p.endsWith('/map')?items:items.filter(i=>(url.searchParams.get('mode')!=='TREE'||i.parentId===(url.searchParams.get('parent')||null))&&(!url.searchParams.get('q')||i.name.toLowerCase().includes(url.searchParams.get('q').toLowerCase())));
  return json({schemaVersion:1,contract:'rockdb.explorer-page.v1',items:matches,total:matches.length,offset:0,limit:50,revision:'fixture',unlocated:0});
 }
 if(p.startsWith('/api/'))return json({error:'Fixture request unavailable'},503);
 const build=db+'/apps/catalog-web/dist',file=resolve(build,'.'+(p==='/'?'/index.html':p));
 if(!file.startsWith(build+sep)||!(await stat(file).catch(()=>null))?.isFile()){res.writeHead(404);return res.end();}
 res.writeHead(200,{'content-type':mime[extname(file)]??'application/octet-stream','content-security-policy':/\/navigation-worker-[\w-]+\.js$/.test(file)?workerCsp:dbCsp});res.end(await readFile(file));
}catch(e){report.fixtureErrors.push(String(e));if(!res.headersSent)res.writeHead(500);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const dbBase='http://127.0.0.1:'+server.address().port;
let browser;
try{
 const engines=process.env.PARITY_ENGINES==='both'?['chromium','firefox']:[process.env.PARITY_ENGINES??'chromium'];
 for(const engine of engines){
  browser=await (engine==='firefox'?firefox:chromium).launch({headless:process.env.PARITY_HEADED!=='yes',...(engine==='chromium'?{...(process.env.PARITY_BUNDLED_BROWSER==='yes'?{}:{executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium-browser'}),args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']}:{firefoxUserPrefs:{'webgl.force-enabled':true,'gfx.webrender.software':process.env.PARITY_HEADED!=='yes'}} )});
  {const probe=await browser.newPage();assert(await probe.evaluate(()=>Boolean(document.createElement('canvas').getContext('webgl2'))),engine+' fixture requires WebGL2');await probe.close();}
  for(const mobile of (process.env.PARITY_MOBILE==='no'?[false]:[false,true]))for(const app of (process.env.PARITY_APPS?.split(',')??['rockdev','rockdb',...(reference?['reference']:[])])){
   const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},serviceWorkers:'block',hasTouch:mobile}),page=await context.newPage(),errors=[];
   if(process.env.PARITY_MARKED_RECORD_ONLY==='yes'||process.env.PARITY_PENDING_ASSESSMENTS_ONLY==='yes'||process.env.PARITY_MARKED_GRADES_ONLY==='yes'||process.env.PARITY_DOCUMENTARY_ONLY==='yes')await context.route('**/*',route=>{
     const url=new URL(route.request().url());
     const handled=url.hostname==='127.0.0.1'||url.hostname==='localhost'?route.continue():route.abort();
     return handled.catch(error=>{
       if(!/Route is already handled|Target page, context or browser has been closed/u.test(error.message))throw error;
     });
   });
   const fetchFixture=route=>{
     const url=new URL(route.request().url());
     return url.origin===markedSource?.origin&&app==='rockdev'?
       route.fetch({url:new URL(url.pathname+url.search,dev.base).href}):route.fetch();
   };
   if(markedSource&&app==='rockdev')await page.route(url=>url.origin===markedSource.origin&&/^\/(api|platform-api|tiles)\//u.test(url.pathname),
     async route=>{
       try{await route.fulfill({response:await fetchFixture(route)});}
       catch(error){
         if(!/Route is already handled|Request context disposed|Fetch response has been disposed|Target page, context or browser has been closed/u.test(error.message))throw error;
       }
     });
   if(markedSource&&app==='rockdev')await page.route(/\/api\/v11\/rockdev\/places\/[^/]+\/events(?:\?|$)/u,r=>r.fulfill({status:204}));
   // Loopback HTTP is reachable in a network-isolated fixture even when Chromium reports offline.
   await context.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>true}));
   await context.addInitScript(theme=>{if(window===window.top)localStorage.setItem('topomare-ui-preferences-v1',JSON.stringify({version:1,theme,language:'en'}));},process.env.PARITY_THEME??'dark');
   page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400&&r.url().includes('/api/'))console.log(name+' HTTP '+r.status()+' '+new URL(r.url()).pathname);});page.on('console',m=>{if(['error'].includes(m.type()))console.log(app+' console: '+m.text());});
   await page.route('https://rockdevdraw.topomare.de/**',r=>{const response=drawpile.respond(r.request().url());return r.fulfill({body:response.body,contentType:response.type,headers:isolatedBrowserHeaders});});
   await page.route('https://browser-fixture.invalid/tiles/**',r=>r.fulfill({contentType:'image/png',body:tile}));
   for(const path of ['/api/v7/rockdev/places/viewport','/api/v1/rockdev/map-nodes/viewport'])await page.route('**'+path+'?**',async route=>{
     const response=await fetchFixture(route),body=await response.json();
     body.places=[...body.places.filter(p=>p.placeId!==phoneSector.placeId),phoneSector];
     if(body.nodes){const {buildMapNodesV1,contractMapNodeV1}=await import(pathToFileURL(rd+'/packages/contracts/dist/index.js'));body.nodes=buildMapNodesV1(body.places,Number(new URL(route.request().url()).searchParams.get('zoom')??17)).map(contractMapNodeV1);}
     await route.fulfill({json:body});
   });
   await page.route('**/api/v6/rockdev/map-catalog',async r=>{const response=await fetchFixture(r),body=await response.json();body.navigationEnabled=true;await r.fulfill({json:body});});
   const name=engine+'-'+app+'-'+(mobile?'mobile':'desktop');
   await page.route('**/api/v1/rockdev/geography',r=>r.fulfill({json:geographyProfile}));
   // Production builds report background work to the platform (presence, since 2026-11-10); the fixture answers it so the page settles.
   await page.route('**/platform-api/v1/background-work?**',r=>r.fulfill({status:204}));
   await page.route('**/api/v5/rockdev/places/'+accessArea.placeId+'?**',r=>r.fulfill({json:{schemaVersion:6,contract:'topomare.rockdev.place-detail.v6',place:accessArea,ancestorChain:[],capabilities:Object.fromEntries(['rename','lifecycle','position','geometry'].map(key=>[key,{transport:'DIRECT'}]))}}));
   await page.route('**/api/v5/rockdev/places/'+accessArea.placeId+'/access**',r=>r.fulfill({json:areaAccess}));
   await page.route('**/api/v11/rockdev/places/*/collaboration',r=>r.fulfill({json:{sequence:0,leases:[],presence:[{actor_user_id:'5035850e-c1d8-475e-a7af-e31f15989cdd'}],activity:[]}}));
   await page.route('**/api/v1/rockdev/map-appearance',r=>r.fulfill({json:sharedAppearance}));
   await page.route('**/api/v4/rockdev/actors/labels',r=>r.fulfill({json:{labels:[]}}));
   await page.route('**/api/v1/rockdev/work-feed',r=>r.fulfill({json:{contract:'rockdev.work-feed.v1',generatedAt:'2026-10-22T12:00:00Z',items:[],limited:false}}));
   await page.route('**/api/v1/rockdev/discovery/sources',r=>r.fulfill({json:{schemaVersion:1,sources:[]}}));
   await page.route('**/api/v1/rockdev/records/*/source',r=>r.fulfill({json:{source:null}}));
   await page.route('**/api/v1/rockdev/problems/without-drawing?**',r=>r.fulfill({json:{problems:[]}}));
   await page.route('**/api/v7/rockdev/places/30000000-0000-4000-8000-000000000099/media**',r=>r.fulfill({json:richMedia.media}));
   await page.route('**/api/v7/rockdev/photos/*/preview-authorization',r=>{const id=new URL(r.request().url()).pathname.split('/').at(-2),presentation=richMedia.presentations.find(p=>p.photoId===id);
     return r.fulfill({json:RockdevPreviewAuthorizationV2Schema.parse({photoId:id,previewKind:'COMPOSITE',revisionId,sha256:mediaSha,url:dev.base+'/tiles/topo.png',expiresAt:'2099-10-22T12:00:00Z',presentation})});});
   await page.route('**/api/v2/rockdev/overlays',r=>r.fulfill({json:{schemaVersion:2,layers:overlays}}));
   await page.route('**/api/v2/rockdev/overlays/**',r=>r.fulfill({status:204}));
   await page.route('**/api/v4/rockdev/navigation/route',r=>r.fulfill({json:routeFixture}));
   await page.route('**/api/v6/rockdev/search?**',async r=>{const response=await fetchFixture(r),body=await response.json();body.geographic=geographic;await r.fulfill({json:body});});
   await page.route('**/api/v2/rockdev/geographic-search?**',r=>r.fulfill({json:globalGeographic}));
   await page.route('**/api/v1/explorer/inspect/geology',r=>r.fulfill({json:{schemaVersion:5,contract:'topomare.rockdev.geology-context.v5',observedAt:'2026-10-22T12:00:00Z',source:'LNEG OGC API',samples:[{coordinate:[-9.1,38.4],status:'MISSING',selectedScale:null,units:[],maps:[]}]}}));
   const icnf={schemaVersion:1,releaseId:null,status:'READY',sources:[],expectedSources:0,items:[],nextCursor:null};
   const land={schemaVersion:1,classification:{status:'NO_MATCH',records:[],estimate:'UNCERTAIN',ruleVersion:1,message:null},ownership:{status:'NO_MATCH',category:'UNKNOWN',evidence:[],message:null}};
   const parcels={schemaVersion:1,status:'NO_MATCH',observedAt:'2026-10-22T12:00:00Z',sourceUrl:'https://snic.dgterritorio.gov.pt/',viewerUrl:'https://snic.dgterritorio.gov.pt/',message:null,parcels:[]};
   for(const [pattern,value] of [['**/api/v1/explorer/inspect/icnf',icnf],['**/api/v1/rockdev/icnf-overlay/identify',icnf],['**/api/v1/explorer/inspect/classification',land],['**/api/v1/explorer/inspect/ownership',land],['**/api/v1/rockdev/land-context',land],['**/api/v1/explorer/inspect/cadastral',parcels],['**/api/v1/rockdev/cadastral-context',parcels]])await page.route(pattern,r=>r.fulfill({json:value}));
   try{
    if(process.env.PARITY_DOCUMENTARY_ONLY==='yes'){
      const {exerciseMarkedRecordContract}=await import('./record-contract.mjs');
      const documentary=await exerciseMarkedRecordContract({page,app,base:app==='rockdev'?dev.base:dbBase,sharp,documentary:true});
      assert.deepEqual(errors,[]);report.cases.push({name,passed:true,documentary});await page.unrouteAll({behavior:'ignoreErrors'});await context.close();continue;
    }
    if(process.env.PARITY_MARKED_GRADES_ONLY==='yes'){
      const {exerciseMarkedRecordContract}=await import('./record-contract.mjs');
      const markedGrades=await exerciseMarkedRecordContract({page,app,base:app==='rockdev'?dev.base:dbBase,sharp,gradeMarks:true});
      assert.deepEqual(errors,[]);report.cases.push({name,passed:true,markedGrades});await page.unrouteAll({behavior:'ignoreErrors'});await context.close();continue;
    }
    if(process.env.PARITY_PENDING_ASSESSMENTS_ONLY==='yes'){
      const {exerciseMarkedRecordContract}=await import('./record-contract.mjs');
      const pendingAssessments=await exerciseMarkedRecordContract({page,app,base:app==='rockdev'?(markedSource?.origin??dev.base):dbBase,sharp,pendingAssessments:true});
      assert.deepEqual(errors,[]);report.cases.push({name,passed:true,pendingAssessments});await page.unrouteAll({behavior:'ignoreErrors'});await context.close();continue;
    }
    if(process.env.PARITY_MARKED_RECORD_ONLY==='yes'){
      const {exerciseMarkedRecordContract}=await import('./record-contract.mjs');
      const markedRecord=await exerciseMarkedRecordContract({page,app,base:app==='rockdev'?(markedSource?.origin??dev.base):dbBase,sharp});
      assert.deepEqual(errors,[]);report.cases.push({name,passed:true,markedRecord});await page.unrouteAll({behavior:'ignoreErrors'});await context.close();continue;
    }
    if(process.env.PARITY_RECORD_V2_ONLY==='yes'){
      const {exerciseRecordContract}=await import('./record-contract.mjs');
      const recordContract=await exerciseRecordContract({page,app,base:app==='rockdev'?dev.base:dbBase,sharp});
      assert.deepEqual(errors,[]);report.cases.push({name,passed:true,recordContract});await context.close();continue;
    }
    if(process.env.PARITY_ATTRIBUTION_ONLY==='yes'){
      const original=items[3].provenance,guide={sourceId:uuid(700),subjectId:uuid(701),title:'Cabo da Roca',kind:'file'};
      let provenance={};
      await page.route('**/api/v1/rockdev/climbing/explorer/detail?**',route=>route.fulfill({json:{...items[3],
        id:new URL(route.request().url()).searchParams.get('id'),hasProblems:true,provenance}}));
      for(const scenario of [
        {name:'guidebook',provenance:{sources:[guide],humanEdited:false},expected:['Cabo da Roca']},
        {name:'rockdev',provenance:{sources:[],createdByHuman:true},expected:['RockDev']},
        {name:'hybrid',provenance:{sources:[guide],humanEdited:true},expected:['Cabo da Roca','RockDev']},
      ]){
        provenance=scenario.provenance;items[3].provenance=provenance;
        await page.goto(app==='rockdev'?dev.base+'/?view=map&place=30000000-0000-4000-8000-000000000099&tab=overview&map=-9.09%2C38.44%2C17%2C0':
          dbBase+'/?view=map&selected='+dbId(3)+'&tab=overview&lng=-9.09&lat=38.44&zoom=17',{waitUntil:'networkidle'});
        const host=page.locator('.explorer-panel-host:visible');await host.waitFor();
        for(const label of scenario.expected)await host.getByText(label,{exact:true}).first().waitFor();
        for(const label of ['RockIngest','Rockingest','Rockexplorer',...(['Cabo da Roca','RockDev'].filter(label=>!scenario.expected.includes(label)))])
          assert.equal(await host.getByText(label,{exact:true}).count(),0,name+' '+scenario.name+' must not credit '+label);
        await page.screenshot({path:proof+'/'+name+'-attribution-'+scenario.name+'.png'});
      }
      items[3].provenance=original;
      assert.deepEqual(errors,[]);report.cases.push({name,passed:true,attributionCases:['guidebook','rockdev','hybrid']});
      await context.close();continue;
    }
    if(process.env.PARITY_CAMERA_ONLY==='yes'){
      const journeys=await cameraJourneys({page,app,mobile,accessPoints:[...phoneSector.footprint.coordinates.flat(),...(app==='rockdev'?phoneAccess.parkings.map(parking=>parking.location.coordinates):[[-9.092,38.44]])],base:app==='rockdev'?dev.base:dbBase,sectorId:app==='rockdev'?phoneSector.placeId:dbId(2),areaId:app==='rockdev'?accessArea.placeId:dbId(1),boulderId:app==='rockdev'?'30000000-0000-4000-8000-000000000099':dbId(3),areaDetail:app==='rockdev'?{schemaVersion:6,contract:'topomare.rockdev.place-detail.v6',place:accessArea,ancestorChain:[],capabilities:Object.fromEntries(['rename','lifecycle','position','geometry'].map(key=>[key,{transport:'DIRECT'}]))}:undefined});
      assert.deepEqual(errors,[]);report.cases.push({name,passed:true,journeys});await context.close();continue;
    }
    if(process.env.PARITY_MEDIA_ONLY==='yes'){
      await page.goto(app==='rockdev'?dev.base+'/?view=map&place=30000000-0000-4000-8000-000000000099&tab=media&map=-9.09%2C38.44%2C17%2C0':dbBase+'/?view=map&selected='+dbId(3)+'&tab=media&lng=-9.09&lat=38.44&zoom=17',{waitUntil:'networkidle'});
      const host=page.locator('.explorer-panel-host:visible');await page.locator('.rockexplorer-topo-card').nth(1).waitFor();
      const sections=host.locator('.rockexplorer-place-sections').first();
      assert.deepEqual(await sections.locator('.rockexplorer-place-section-buttons button').allTextContents(),['Topos','Details','Sources'],'A rock shows its topos, details and sources (2.7.0)');
      assert.equal(await sections.getByRole('button',{name:'Topos',exact:true}).getAttribute('aria-current'),'page','Old media links open the Topos section');
      assert.equal(await sections.locator('select').count(),0);
      assert.equal(await host.getByRole('button',{name:'View topo',exact:true}).count(),0);
      const chooseSection=key=>choosePlaceSection(host,key);
      for(const section of ['details','sources']){
       await chooseSection(section);
       assert.equal(await sections.locator(`.rockexplorer-place-section-buttons button[data-section="${section}"]`).getAttribute('aria-current'),'page');
      }
      await chooseSection('climbing');await page.locator('.rockexplorer-topo-card').nth(1).waitFor();
      await page.waitForFunction(()=>[...document.querySelectorAll('.rockexplorer-topo img')].length===2&&[...document.querySelectorAll('.rockexplorer-topo img')].every(i=>i.complete&&i.naturalWidth));
      const savedScroll=await page.locator('#workspace-context').evaluate(panel=>{panel.scrollTop=Math.min(240,panel.scrollHeight-panel.clientHeight);return panel.scrollTop;});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const stickyTabs=await sections.evaluate(element=>{
        const tabs=element.getBoundingClientRect(),header=element.closest('.explorer-detail-panel').querySelector('.explorer-panel-heading').getBoundingClientRect();
        return {tabsTop:tabs.top,headerBottom:header.bottom,reachable:[...element.querySelectorAll('button')].every(button=>{
          const r=button.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===button;
        })};
      });
      assert(stickyTabs.tabsTop>=stickyTabs.headerBottom-2&&stickyTabs.reachable,'Sticky section buttons must remain clear of the heading and clickable: '+JSON.stringify(stickyTabs));
      await chooseSection('sources');await chooseSection('climbing');
      await page.locator('.rockexplorer-topo-card').nth(1).waitFor();
      await page.waitForFunction(saved=>Math.abs(document.querySelector('#workspace-context').scrollTop-saved)<2,savedScroll,{timeout:4000});
      if(mobile){await host.locator('.explorer-panel-resize-handle').focus();await host.locator('.explorer-panel-resize-handle').press('ArrowUp');}
      const rows=host.locator('.rockexplorer-topo-routes .rockexplorer-problem');assert.equal(await rows.count(),4);assert.equal(await host.locator('.rockexplorer-problem').count(),4);
      for(const row of await rows.all()){assert.equal(await row.locator('.rockexplorer-route-number').count(),1);assert.equal(await row.locator('.rockexplorer-problem-description').count(),1);assert(await row.locator('.rockexplorer-problem-body').innerText());}
      const link=rows.first().locator('.rockexplorer-problem-reference');await link.click();
      const target=page.locator('[data-problem-id="'+uuid(101)+'"]');assert.equal(await target.evaluate(e=>document.activeElement===e),true);assert(await target.evaluate(e=>e.getAnimations().length>0));assert(!await link.innerText().then(t=>t.startsWith('@')));
      if(app==='rockdev'){
        const photo=host.locator('.rockexplorer-topo-card').first(),actions=photo.getByRole('group',{name:'Photo actions',exact:true});
        // Reference navigation scrolls smoothly: measure ordering in one frame.
        const {controls,actionsBottom,firstProblemTop}=await photo.evaluate(photo=>{
          const actions=photo.querySelector('.rockexplorer-topo-actions');
          return {controls:['Add problem','Open topo editor','Replace photo'].map(name=>actions.querySelector(`[aria-label="${name}"]`).getBoundingClientRect().toJSON()),
            actionsBottom:actions.getBoundingClientRect().bottom,firstProblemTop:photo.querySelector('.rockexplorer-problem').getBoundingClientRect().top};
        });
        assert(controls.every(b=>b&&Math.abs(b.y-controls[0].y)<2),'Photo actions must fit on one compact row');
        assert(actionsBottom<=firstProblemTop,'Photo actions precede the problem list');
        if(mobile)assert(controls.every(b=>b.width>=44&&b.height>=44),'Compact actions keep usable touch targets');
        await actions.getByRole('button',{name:'Replace photo',exact:true}).click();await page.getByRole('dialog',{name:'Replace photo',exact:true}).waitFor();
        await page.getByRole('dialog',{name:'Replace photo',exact:true}).getByRole('button',{name:'Close',exact:true}).click();
        await rows.first().getByRole('button',{name:'Actions for Fixture problem',exact:true}).click();
        await page.getByRole('menuitem',{name:'Edit problem',exact:true}).waitFor();await page.getByRole('menuitem',{name:'Archive problem',exact:true}).waitFor();
        await page.screenshot({path:proof+'/'+name+'-problem-menu.png'});await page.keyboard.press('Escape');
      }else assert.equal(await host.locator('.rockexplorer-problem-menu').count(),0);
      const overflow=await host.evaluate(e=>[...e.querySelectorAll('.rockexplorer-topo-card,.rockexplorer-problem,.rockexplorer-topo-card [data-ui=button]')].filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>({text:n.textContent?.slice(0,50),width:n.clientWidth,scroll:n.scrollWidth})));
      assert.deepEqual(overflow,[]);await rows.first().scrollIntoViewIfNeeded();await page.screenshot({path:proof+'/'+name+'-problem-rows.png'});
      const sectorUrl=app==='rockdev'?dev.base+'/?view=map&place='+phoneSector.placeId+'&map=-9.091%2C38.439%2C16%2C0':dbBase+'/?view=map&selected='+dbId(2)+'&lng=-9.09&lat=38.44&zoom=17';
      await page.goto(sectorUrl,{waitUntil:'networkidle'});await page.locator('.rockexplorer-parking-marker').first().waitFor();
      if(mobile){const sheet=host.locator('.explorer-panel-resize-handle');await sheet.focus();await sheet.press('ArrowDown');}
      await page.locator('.rockexplorer-parking-marker').first().click();
      if(mobile){
        // Wait for the selected parking's panel before resizing; its mount can
        // otherwise restore the old detent after the keyboard action.
        if(app==='rockdb')await host.getByText('Park clear of the gate.',{exact:true}).waitFor({state:'attached'});
        else await host.locator('.shared-approach-panel .rockexplorer-access-card--approach').first().waitFor({state:'attached'});
        const sheet=host.locator('.explorer-panel-resize-handle');await sheet.focus();await sheet.press('End');
        await page.waitForFunction(()=>document.querySelector('#workspace-context').dataset.sheetDetent==='near-full');
      }
      assert.equal(await page.locator('.explorer-panel-host:visible').getByRole('button',{name:'Open details',exact:true}).count(),0,'Owned parking must open its real details directly');
      if(app==='rockdev'){
        const approach=page.locator('.shared-approach-panel .rockexplorer-access-card--approach').first();await approach.waitFor();
        // The existing Paths workflow lists routes, with parking attached to
        // each route; selecting the map pin opens that same native workflow.
        await approach.scrollIntoViewIfNeeded();const parking=approach.locator('.approach-route-parking');
        assert.equal(await parking.count(),1,'The walking route retains its attached parking');
        assert.equal(await parking.getByRole('button',{name:'Edit',exact:true}).count(),0);await parking.getByRole('button',{name:'Route to parking',exact:true}).waitFor();
        await approach.locator('.approach-metrics__details > summary').click();
        assert.equal(await approach.locator('.rockexplorer-access-ratings [data-ui=tag]').count(),3);
        await approach.getByRole('button',{name:'Ratings',exact:true}).click();await page.getByRole('dialog',{name:'Approach ratings',exact:true}).waitFor();
        assert.equal(await page.getByRole('dialog').getByRole('combobox').count(),3);await page.screenshot({path:proof+'/'+name+'-ratings.png'});await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();
        const overflow=await approach.evaluate(e=>e.scrollWidth>e.clientWidth+2);assert.equal(overflow,false);await approach.scrollIntoViewIfNeeded();
      }else await page.locator('.explorer-panel-host:visible').getByText('Park clear of the gate.',{exact:true}).waitFor();
      await page.screenshot({path:proof+'/'+name+'-parking-details.png',animations:'disabled'});
      report.cases.push({name,mediaRows:4,referenceJump:true,directParking:true,passed:true});await context.close();continue;
    }
    if(app==='reference'){
      await page.goto(reference.base+'/?view=map&map=-9.09%2C38.44%2C14%2C0',{waitUntil:'networkidle'});
      await page.locator('canvas.maplibregl-canvas').waitFor();
      await page.screenshot({path:proof+'/'+name+'-map.png'});
      const nav=page.locator(mobile?'.workspace-mobile-view-switch':'.workspace-view-tabs');
      await nav.getByText('List',{exact:true}).click();
      await page.locator('.place-inventory:not([hidden])').waitFor();
      await page.screenshot({path:proof+'/'+name+'-list.png'});
      report.cases.push({name,reference:'eebd40cdc7ca9e326c49b50f2b524d06b494b64a',passed:true});
      await page.unrouteAll({behavior:'ignoreErrors'});await context.close();continue;
    }
    if(process.env.PARITY_OVERLAYS_ONLY!=='yes'&&process.env.PARITY_ACCESS_ONLY!=='yes'){
    await page.goto((app==='rockdev'?dev.base+'/?view=map&map=-9.09%2C38.44%2C14%2C0':dbBase+'/?lng=-9.09&lat=38.44&zoom=14'),{waitUntil:'networkidle'});
    await page.locator('.rockexplorer-toolbar').waitFor({state:'attached'});
    await page.locator('canvas.maplibregl-canvas').waitFor();
    await page.waitForFunction(()=>performance.getEntriesByName('rockexplorer:first-useful-map').length>0);
    assert.equal(await page.evaluate(()=>performance.getEntriesByName('rockexplorer:renderer-created').length),1,'Startup must create one native map after its catalog is ready');
    await page.screenshot({path:proof+'/'+name+'-map.png'});
    await writeFile(proof+'/'+name+'-layout.json',JSON.stringify(await page.locator('.rockexplorer-workspace').evaluate(e=>{const a=[];for(let n=e;n;n=n.parentElement){const s=getComputedStyle(n),b=n.getBoundingClientRect();a.push({class:n.className,box:{x:b.x,y:b.y,width:b.width,height:b.height},position:s.position,z:s.zIndex,display:s.display,pointer:s.pointerEvents,transform:s.transform});}return a;}),null,2));
    const toolbar=await page.locator(mobile?'[data-explorer-mobile-header]':'.rockexplorer-toolbar').boundingBox(),canvas=await page.locator('canvas.maplibregl-canvas').boundingBox();
    assert.ok(toolbar.width>300&&canvas.width>(mobile?350:1300)&&canvas.height>600);
    if(mobile){
      for(const viewport of [{width:390,height:844},{width:844,height:390}]){
        await page.setViewportSize(viewport);
        await page.waitForFunction(()=>{const canvas=document.querySelector('canvas.maplibregl-canvas')?.getBoundingClientRect();return canvas?.top===0&&canvas?.height===innerHeight;});
        const floating=await page.evaluate(()=>{
          const canvas=document.querySelector('canvas.maplibregl-canvas'),header=document.querySelector('[data-explorer-mobile-header]');
          const map=canvas.getBoundingClientRect(),bar=header.getBoundingClientRect();
          return {map:{x:map.x,y:map.y,width:map.width,height:map.height},header:{x:bar.x,y:bar.y,bottom:bar.bottom},
            topGap:document.elementFromPoint(innerWidth/2,2)===canvas,
            sideGap:document.elementFromPoint(2,bar.y+bar.height/2)===canvas,
            controlsTop:document.querySelector('.rockexplorer-map-controls').getBoundingClientRect().top};
        });
        assert.deepEqual(floating.map,{x:0,y:0,...viewport},'Map must fill the viewport behind the floating header');
        assert(floating.topGap&&floating.sideGap,'The map must receive input in the gaps around the header');
        assert(floating.controlsTop>=floating.header.bottom+8,'Map tools must clear the floating header');
        await page.getByRole('button',{name:'Open search',exact:true}).click();
        await page.waitForFunction(()=>{const bar=document.querySelector('[data-explorer-toolbar]').getBoundingClientRect(),tools=document.querySelector('.rockexplorer-map-controls').getBoundingClientRect();return tools.top>=bar.bottom+8;});
        const search=await page.locator('[data-explorer-toolbar]').boundingBox();
        assert(search.y>=floating.header.bottom+8,'Search must open below the header');
        await page.screenshot({path:proof+'/'+name+'-floating-'+viewport.width+'-search.png'});
        await page.getByRole('button',{name:'Close search',exact:true}).click();
      }
      await page.setViewportSize({width:390,height:844});
    }
    if(process.env.PARITY_LAYOUT_ONLY==='yes'){
      if(mobile)assert.equal(await page.locator('.rockexplorer-toolbar').isVisible(),false);
      await page.locator('.rockexplorer-views-nav:visible').getByRole('button',{name:'List',exact:true}).click();
      const list=page.getByRole('region',{name:'List places, photos, problems and candidates',exact:true}).first();await list.waitFor();
      await list.getByText('Tree',{exact:true}).click();
      await list.locator('[data-node-id]').first().waitFor();
      const overflow=await list.evaluate(e=>[...e.querySelectorAll('.explorer-row-actions button')].filter(b=>b.getBoundingClientRect().width&&b.scrollWidth>b.clientWidth+2).map(b=>b.textContent));
      assert.deepEqual(overflow,[],'list action labels must fit their buttons');
      await page.screenshot({path:proof+'/'+name+'-list-tree.png'});
      await list.getByText('Flat',{exact:true}).click();
      await list.locator(mobile?'.explorer-inventory-mobile-card':'.explorer-inventory-desktop-table').first().waitFor();
      await page.screenshot({path:proof+'/'+name+'-list-flat.png'});
      await list.getByRole('button',{name:app==='rockdb'?'Fixture boulder':'Fixture boulder',exact:true}).first().click();
      const host=page.locator('.explorer-panel-host:visible');await host.waitFor();
      const panel=await host.boundingBox();assert.ok(mobile?panel.width===390&&panel.height>120:panel.width===352);
      await page.screenshot({path:proof+'/'+name+'-panel.png'});
      if(mobile){const handle=host.locator('.explorer-panel-resize-handle');await handle.focus();await handle.press('ArrowUp');await page.waitForFunction(()=>document.querySelector('[data-explorer-panel-host]').dataset.sheetDetent==='near-full');}
      report.cases.push({name,toolbar,canvas,panel,passed:true});await context.close();continue;
    }
    await page.locator('.rockexplorer-disclosure > summary').filter({hasText:/^Layers$/}).click();
    await page.getByRole('switch',{name:'Show approach paths',exact:true}).waitFor();
    await page.locator('.rockexplorer-disclosure summary').filter({hasText:/^Environment$/}).click();
    // Thematic layers are switches ("Show <layer>"); their legends stay checkboxes.
    // Rock types filter the geological map online instead of being their own layer, so they are not a switch here.
    for(const label of ['Land classification','Land ownership','Protected areas'])await page.getByRole('switch',{name:'Show '+label,exact:true}).waitFor();
    const ownershipSwitch=page.getByRole('switch',{name:'Show Land ownership',exact:true});
    await ownershipSwitch.click();await page.waitForFunction(()=>document.querySelector('[role=switch][aria-label="Show Land ownership"]')?.getAttribute('aria-checked')==='true');
    const ownership=page.locator('.thematic-layer-row').filter({has:page.getByRole('switch',{name:'Show Land ownership',exact:true})});
    await ownership.locator('summary').click();await ownership.getByRole('checkbox',{name:'Communal',exact:true}).waitFor();
    await ownershipSwitch.click();await page.waitForFunction(()=>document.querySelector('[role=switch][aria-label="Show Land ownership"]')?.getAttribute('aria-checked')==='false');
    if(app==='rockdb'){
      await page.getByRole('switch',{name:'Show parking',exact:true}).waitFor();
      await page.getByRole('switch',{name:'Show Rockdev trails',exact:true}).waitFor();
    }
    await page.screenshot({path:proof+'/'+name+'-layers.png'});
    await page.locator('.rockexplorer-disclosure > summary').filter({hasText:/^Layers$/}).click();
    await page.locator('.rockexplorer-disclosure > summary').filter({hasText:/^Legend$/}).click();
    const sectorAccess=page.getByRole('group',{name:'Sector access',exact:true});await sectorAccess.waitFor();
    for(const label of ['Parking','Approach path · Rockdev','Preferred approach','Parking connection · internal route not mapped'])
      assert.equal(await sectorAccess.getByText(label,{exact:true}).count(),1);
    assert.equal(await page.getByRole('switch',{name:'Show Place',exact:true}).count(),0);
    await page.screenshot({path:proof+'/'+name+'-legend.png'});
    await page.locator('.rockexplorer-disclosure > summary').filter({hasText:/^Legend$/}).click();
    await page.getByRole('button',{name:'Measure distance',exact:true}).click();
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await page.locator('canvas.maplibregl-canvas').waitFor();
    await page.mouse.click(canvas.x+canvas.width*.25,canvas.y+canvas.height*.6);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await page.locator('canvas.maplibregl-canvas').waitFor();
    await page.mouse.click(canvas.x+canvas.width*.45,canvas.y+canvas.height*.65);
    await page.locator('.map-distance-panel').waitFor();
    await page.screenshot({path:proof+'/'+name+'-measure.png'});
    await page.keyboard.press('Escape');
    await page.locator('.map-distance-panel').getByRole('button',{name:'Clear',exact:true}).click();
    await page.getByRole('button',{name:'Route planner',exact:true}).click();
    const route=page.locator('.rockdev-navigation-panel');
    const tap=async(x,y)=>{await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await page.locator('canvas.maplibregl-canvas').waitFor();await page.mouse.click(canvas.x+canvas.width*x,canvas.y+canvas.height*y);};
    await route.locator('[data-endpoint=origin]').getByRole('button',{name:'Choose on map',exact:true}).click();
    await tap(.5,mobile?.28:.5);
    await route.locator('[data-endpoint=destination]').getByRole('button',{name:'Choose on map',exact:true}).click();
    await tap(.6,mobile?.29:.6);
    await route.getByRole('button',{name:'Calculate route',exact:true}).click();
    await route.locator('.route-preview').waitFor();
    assert.equal(await route.getByRole('alert').count(),0);
    await page.screenshot({path:proof+'/'+name+'-route.png'});
    await route.getByRole('button',{name:'Clear route',exact:true}).click();
    await route.getByRole('button',{name:'Close route',exact:true}).click();
    await page.getByRole('button',{name:'Inspect a point',exact:true}).click();
    await tap(.5,.35);
    const details=page.getByRole('region',{name:'Coordinate details',exact:true});
    await details.waitFor();await details.getByText('No matching ICNF records in the available sources.',{exact:true}).waitFor();
    await page.screenshot({path:proof+'/'+name+'-inspection.png'});
    await details.getByRole('button',{name:'Close selection',exact:true}).click();
    if(mobile)await page.getByRole('button',{name:'Open search',exact:true}).click();
    await page.getByRole('textbox',{name:'Search places, points of interest or coordinates',exact:true}).fill('beach');
    await page.getByRole('button',{name:/Fixture beach/}).click();
    await page.screenshot({path:proof+'/'+name+'-search.png'});
    await page.getByRole('textbox',{name:'Search places, points of interest or coordinates',exact:true}).fill('');
    await page.locator('.rockexplorer-views-nav:visible').getByRole('button',{name:'List',exact:true}).click();
    await page.locator('.rockexplorer-list-view:not([hidden])').waitFor();
    if(app==='rockdb'){
      if(mobile&&!(await page.locator('.rockexplorer-toolbar').isVisible()))await page.getByRole('button',{name:'Open search',exact:true}).click();
      const list=page.getByRole('region',{name:'List places, photos, problems and candidates',exact:true}).first();
      await list.getByText('Tree',{exact:true}).click();
      const root=list.locator('[data-node-id="'+dbId(0)+'"]').first();await root.waitFor();
      // The shared root page already carries the same expanded ancestry as Rockdev.
      if(await root.getByRole('button',{name:'Load children',exact:true}).count())await root.getByRole('button',{name:'Load children',exact:true}).first().click();
      await root.locator('[data-node-id="'+dbId(1)+'"]').waitFor();
      await root.getByRole('button',{name:'Collapse Fixture region',exact:true}).click();
      await root.getByRole('button',{name:'Expand Fixture region',exact:true}).click();
      await root.locator('[data-node-id="'+dbId(1)+'"]').waitFor();
      await page.getByRole('button',{name:'Refresh locations',exact:true}).click();
      await root.locator('[data-node-id="'+dbId(1)+'"]').waitFor();
    }
    await page.locator('.rockexplorer-list-surface').waitFor();
    const listSurface=page.locator('.rockexplorer-list-surface');
    const listMetrics=await listSurface.evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth,frame:getComputedStyle(e).display,body:getComputedStyle(e.querySelector('.rockexplorer-list-surface-body')).overflowY}));
    assert.equal(listMetrics.frame,'flex');assert(listMetrics.scroll<=listMetrics.width+2,'list must fit the viewport');
    await page.screenshot({path:proof+'/'+name+'-list.png'});
    const recordList=page.locator('.rockexplorer-list:visible');
    await recordList.getByText('Flat',{exact:true}).click();
    await page.screenshot({path:proof+'/'+name+'-list-flat.png'});
    await recordList.getByText('Tree',{exact:true}).click();
    await page.locator('.rockexplorer-views-nav:visible').getByRole('button',{name:'Map',exact:true}).click();
    await page.locator('canvas.maplibregl-canvas').waitFor();
    assert.equal(await page.locator('.map-toolbar-3d').count(),app==='rockdb'?0:1);
    if(app==='rockdb'){
      await page.goto(dbBase+'/?view=map&selected='+dbId(3)+'&lng=-9.09&lat=38.44&zoom=14',{waitUntil:'networkidle'});
      await choosePlaceSection(page.locator('.explorer-panel-host:visible'),'climbing');
      await page.locator('.rockexplorer-topo-routes').getByRole('button',{name:'Fixture problem',exact:true}).first().waitFor();
      await page.locator('.rockexplorer-problem').getByText('Start on the low rail. Finish on the rounded lip. See Fixture problem.',{exact:true}).first().waitFor();
      await page.screenshot({path:proof+'/'+name+'-boulder-details.png'});
      await page.locator('.rockexplorer-topo-routes').getByRole('button',{name:'Fixture problem',exact:true}).first().click();
      await page.locator('.explorer-panel-title').getByRole('heading',{name:'Fixture problem',exact:true}).waitFor();
      // A climb opens on its topo, with its description and characteristic tags beside it (2.7.0).
      assert.equal(await page.locator('.explorer-panel-host:visible .rockexplorer-place-section-buttons button[data-section="climbing"]').getAttribute('aria-current'),'page');
      await page.getByText('Start on the low rail. Finish on the rounded lip. See Fixture problem.',{exact:true}).first().waitFor();
      await page.getByRole('region',{name:'Characteristics'}).getByLabel('Highball · 6 m',{exact:true}).waitFor();
      await page.screenshot({path:proof+'/'+name+'-problem-details.png'});
      await page.getByRole('button',{name:'Previous object',exact:true}).click();
      await choosePlaceSection(page.locator('.explorer-panel-host:visible'),'climbing');
      await page.locator('.rockexplorer-topo-routes').getByRole('button',{name:'Fixture problem',exact:true}).first().waitFor();
      await page.getByRole('button',{name:'Close selection',exact:true}).click();
      await page.locator('.explorer-panel-host').waitFor({state:'hidden'});
    }
    await page.goto(app==='rockdev'?dev.base+'/?view=map&place=30000000-0000-4000-8000-000000000099&tab=media&map=-9.09%2C38.44%2C17%2C0':dbBase+'/?view=map&selected='+dbId(3)+'&tab=media&lng=-9.09&lat=38.44&zoom=17',{waitUntil:'networkidle'});
    await page.locator('.rockexplorer-topo-card').nth(1).waitFor();
    await page.waitForFunction(()=>[...document.querySelectorAll('.rockexplorer-topo img')].length===2&&[...document.querySelectorAll('.rockexplorer-topo img')].every(i=>i.complete&&i.naturalWidth>0));
    const host=page.locator('.explorer-panel-host:visible');
    if(app==='rockdev')await host.getByRole('button',{name:'Sync',exact:true}).waitFor();
    const overflow=await host.evaluate(e=>[...e.querySelectorAll('.rockexplorer-topo-card,.rockexplorer-problem,.rockexplorer-topo-card [data-ui=button],.rockexplorer-topo-card [data-ui=tag]')].filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>({tag:n.tagName,class:n.className,text:n.textContent?.slice(0,60),width:n.clientWidth,scroll:n.scrollWidth})));
    assert.deepEqual(overflow,[],'all photo/problem content must fit the actual panel width');
    const panelOverflow=await host.evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth,children:[...e.querySelectorAll('*')].filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>({tag:n.tagName,class:n.className,text:n.textContent?.slice(0,80),width:n.clientWidth,scroll:n.scrollWidth}))}));
    await writeFile(proof+'/'+name+'-panel-overflow.json',JSON.stringify(panelOverflow,null,2));
    assert(panelOverflow.scroll<=panelOverflow.width+2,'Entire panel must fit without horizontal scrolling: '+JSON.stringify(panelOverflow));
    assert.equal(await page.locator('.rockexplorer-problem').count(),4);
    await page.screenshot({path:proof+'/'+name+'-media-narrow.png'});
    await host.evaluate(e=>e.scrollTop=e.scrollHeight);
    await page.screenshot({path:proof+'/'+name+'-media-bottom.png'});
    if(mobile){const handle=host.locator('.explorer-panel-resize-handle');await handle.focus();await handle.press('ArrowUp');await page.waitForFunction(()=>document.querySelector('[data-explorer-panel-host]').dataset.sheetDetent==='near-full');}
    else await host.getByRole('button',{name:'Expand workspace',exact:true}).click();
    await host.evaluate(e=>e.scrollTop=0);
    await page.screenshot({path:proof+'/'+name+'-media-expanded.png'});
    }
    const areaUrl=app==='rockdev'?dev.base+'/?view=browse&place='+accessArea.placeId+'&tab=access':dbBase+'/?view=list&selected='+dbId(1)+'&tab=access';
    await page.goto(areaUrl,{waitUntil:'networkidle'});
    await page.getByText(areaParking.notes,{exact:true}).waitFor();
    assert.equal(await page.locator('.explorer-panel-host:visible .rockexplorer-place-section-buttons button').nth(2).getAttribute('aria-current'),'page');
    await page.screenshot({path:proof+'/'+name+'-area-parking.png'});
    const sectorUrl=app==='rockdev'?dev.base+'/?view=map&place='+phoneSector.placeId+'&map=-9.09%2C38.44%2C14%2C0':dbBase+'/?view=map&selected='+dbId(2)+'&lng=-9.09&lat=38.44&zoom=14';
    await page.goto(sectorUrl,{waitUntil:'networkidle'});
    if(process.env.PARITY_ACCESS_ONLY==='yes'){
      await page.locator('.rockexplorer-disclosure > summary').filter({hasText:/^Legend$/}).click();
      const sectorAccess=page.getByRole('group',{name:'Sector access',exact:true});await sectorAccess.waitFor();
      for(const label of ['Parking','Approach path · Rockdev','Preferred approach','Parking connection · internal route not mapped'])
        assert.equal(await sectorAccess.getByText(label,{exact:true}).count(),1);
      assert.equal(await page.getByRole('switch',{name:'Show Place',exact:true}).count(),0);
      await page.screenshot({path:proof+'/'+name+'-legend.png'});
      await page.locator('.rockexplorer-disclosure > summary').filter({hasText:/^Legend$/}).click();
    }
    await page.locator('.rockexplorer-parking-marker').first().waitFor();
    assert.equal(await page.locator('.rockexplorer-parking-marker').count(),1);
    await page.waitForFunction(()=>document.querySelector('.rockexplorer-map-composition')?.hidden===true);
    if(app==='rockdev'){
      await page.evaluate(()=>{const marker=document.querySelector('.rockexplorer-parking-marker');window.parkingRefreshProbe={marker,removed:false};
        window.parkingRefreshObserver=new MutationObserver(records=>{if(records.some(record=>[...record.removedNodes].some(node=>node===marker||node.contains?.(marker))))window.parkingRefreshProbe.removed=true;});
        window.parkingRefreshObserver.observe(document.querySelector('.rockexplorer-workspace'),{childList:true,subtree:true});});
      if(mobile)await page.getByRole('button',{name:'Open search',exact:true}).click();
      const refreshed=page.waitForResponse(response=>response.url().includes('/access')&&response.request().method()==='GET'&&response.ok());
      await page.getByRole('button',{name:'Refresh locations',exact:true}).click();await refreshed;
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const stable=await page.evaluate(()=>{window.parkingRefreshObserver.disconnect();return !window.parkingRefreshProbe.removed&&window.parkingRefreshProbe.marker===document.querySelector('.rockexplorer-parking-marker');});
      assert(stable,'Refreshing a sector must preserve its visible parking marker');
      if(mobile)await page.getByRole('button',{name:'Close search',exact:true}).click();
    }
    const canvasPixels=await sharp(await page.locator('canvas.maplibregl-canvas').screenshot()).ensureAlpha().raw().toBuffer();
    let boundaryPixels=0;for(let n=0;n<canvasPixels.length;n+=4)if(Math.abs(canvasPixels[n]-225)<8&&Math.abs(canvasPixels[n+1]-29)<8&&Math.abs(canvasPixels[n+2]-72)<8)boundaryPixels++;
    assert(boundaryPixels>40,app+' must visibly render the sector boundary; found '+boundaryPixels+' pixels');
    await page.screenshot({path:proof+'/'+name+'-sector-access.png'});
    if(app==='rockdev')await page.locator('.rockexplorer-parking-marker').first().click();
    else await choosePlaceSection(page.locator('.explorer-panel-host:visible'),'access');
    await page.getByText('Follow the wall to the sector',{exact:true}).waitFor();
    await page.getByText('Route not mapped',{exact:true}).waitFor();
    await page.getByText('Location not mapped',{exact:true}).waitFor();
    await page.screenshot({path:proof+'/'+name+'-imported-access.png'});
    await page.goto(sectorUrl,{waitUntil:'networkidle'});await page.locator('.rockexplorer-parking-marker').first().waitFor();
    await page.locator('.explorer-panel-host:visible').getByRole('button',{name:'Close selection',exact:true}).click();
    const mountedMap=await page.evaluateHandle(findMountedAccessMap);
    await mountedMap.evaluate(async map=>{
      const data=await map.getSource('rockdev-access-overlay').getData();
      if(data?.type!=='FeatureCollection'||!Array.isArray(data.features)||
        !Array.isArray(map.queryRenderedFeatures({layers:['rockdev-access-paths']})))throw Error('Mounted access source inspection unavailable');
      window.zoomParityMap=map;map.jumpTo({center:[-9.09,38.44],zoom:15});
    });
    await mountedMap.dispose();
    await page.waitForFunction(()=>document.querySelectorAll('.rockexplorer-parking-marker').length===0);
    await page.waitForFunction(async()=>!(await window.zoomParityMap.getSource('rockdev-selected-footprint').getData()).features.some(f=>f.properties.kind==='SECTOR'));
    await page.screenshot({path:proof+'/'+name+'-sector-closed.png'});
    await page.evaluate(()=>window.zoomParityMap.jumpTo({zoom:17}));
    await page.waitForFunction(()=>document.querySelectorAll('.rockexplorer-parking-marker').length===1);
    await page.waitForFunction(async()=>(await window.zoomParityMap.getSource('rockdev-selected-footprint').getData()).features.some(f=>f.properties.kind==='SECTOR'));
    await page.waitForFunction(async()=>{
      const map=window.zoomParityMap,data=await map.getSource('rockdev-access-overlay').getData(),route=data.features.find(f=>f.geometry.type==='LineString');
      if(!route)return false;const point=route.geometry.coordinates[Math.floor(route.geometry.coordinates.length/2)],p=map.project(point);
      return map.queryRenderedFeatures([[p.x-6,p.y-6],[p.x+6,p.y+6]],{layers:['rockdev-access-paths']}).some(f=>f.properties?.lineId===route.properties.lineId);
    });
    const access=await page.evaluate(async()=>{const map=window.zoomParityMap,data=await map.getSource('rockdev-access-overlay').getData();
      const route=data.features.find(f=>f.geometry.type==='LineString');if(!route)throw Error('Zoom must reveal sector approaches');
      const points=route.geometry.coordinates,point=points[Math.floor(points.length/2)],p=map.project(point),r=map.getCanvas().getBoundingClientRect();
      return {id:route.properties.lineId,x:r.left+p.x,y:r.top+p.y};});
    if(!mobile){await page.mouse.move(access.x,access.y);await page.waitForFunction(id=>JSON.stringify(window.zoomParityMap.getFilter('rockdev-access-hover')).includes(id),access.id);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const pixels=await sharp(await page.locator('canvas.maplibregl-canvas').screenshot()).ensureAlpha().raw().toBuffer();
      let highlighted=0;for(let n=0;n<pixels.length;n+=4)if(Math.abs(pixels[n]-34)<10&&Math.abs(pixels[n+1]-211)<10&&Math.abs(pixels[n+2]-238)<10)highlighted++;
      assert(highlighted>40,app+' must paint the approach hover highlight, including after viewport refresh: '+highlighted);
    }
    await page.screenshot({path:proof+'/'+name+'-zoom-open-access.png'});
    await page.evaluate(()=>window.zoomParityMap.jumpTo({zoom:15}));
    await page.waitForFunction(()=>document.querySelectorAll('.rockexplorer-parking-marker').length===0);
    await page.waitForFunction(async()=>(await window.zoomParityMap.getSource('rockdev-access-overlay').getData()).features.length===0);
    await page.screenshot({path:proof+'/'+name+'-zoom-closed-access.png'});
    const directClick=await page.evaluate(async targetId=>{
      const map=window.zoomParityMap,data=await map.getSource('rockdev-places').getData();
      const sector=data.features.find(f=>f.properties.id===targetId);
      if(!sector)throw Error('Zooming out must restore a clickable sector marker');
      const point=map.project(sector.geometry.coordinates),box=map.getCanvas().getBoundingClientRect();
      return {id:sector.properties.id,x:box.left+point.x,y:box.top+point.y};
    },app==='rockdev'?phoneSector.placeId:dbId(2));
    if(mobile)await page.touchscreen.tap(directClick.x,directClick.y);else await page.mouse.click(directClick.x,directClick.y);
    await page.locator('.explorer-panel-host:visible').waitFor();
    await page.waitForFunction(async color=>(await window.zoomParityMap.getSource('rockdev-selected-footprint').getData()).features.some(f=>f.properties.kind==='SECTOR'&&f.properties.active&&f.properties.color===color),sharedAppearance.containerColors.SECTOR);
    await page.evaluate(()=>window.zoomParityMap.jumpTo({zoom:12}));
    await page.waitForFunction(async()=>(await window.zoomParityMap.getSource('rockdev-selected-footprint').getData()).features.some(f=>f.properties.kind==='SECTOR'&&f.properties.active));
    await page.screenshot({path:proof+'/'+name+'-clicked-sector-context.png'});
    await page.locator('.explorer-panel-host:visible').getByRole('button',{name:'Close selection',exact:true}).click();
    await page.waitForFunction(async()=>!(await window.zoomParityMap.getSource('rockdev-selected-footprint').getData()).features.some(f=>f.properties.kind==='SECTOR'));
    assert.deepEqual(errors,[]);
    report.cases.push({name,passed:true});
   }catch(e){await writeFile(proof+'/'+name+'-map-state.json',JSON.stringify(await page.evaluate(()=>{const canvas=document.querySelector('canvas.maplibregl-canvas');let node=canvas;for(;node;node=node.parentElement){const key=Object.keys(node).find(k=>k.startsWith('__reactFiber$'));let fiber=key&&node[key];for(;fiber;fiber=fiber.return){for(let hook=fiber.memoizedState;hook;hook=hook.next){const map=hook.memoizedState?.current;if(map?.getStyle&&map?.getSource){return {zoom:map.getZoom(),center:map.getCenter(),layers:map.getStyle().layers.map(l=>({id:l.id,type:l.type,source:l.source,paint:l.paint})),footprints:map.getSource('rockdev-selected-footprint')?._data,places:map.getSource('rockdev-places')?._data};}}}}return null;}),null,2));await page.screenshot({path:proof+'/'+name+'-failure.png'});report.cases.push({name,passed:false,error:e.stack??String(e),errors});console.log(name+' failed: '+String(e));}
   await page.unrouteAll({behavior:'ignoreErrors'});await context.close();
  }
  await browser.close();browser=undefined;
 }
 await writeFile(proof+'/report.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify(report,null,2));assert.ok(report.cases.every(c=>c.passed),'Application parity checks failed');
}finally{await browser?.close();await dev.close();await reference?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
