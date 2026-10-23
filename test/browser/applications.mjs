import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,stat,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium,firefox} from 'playwright-core';
const rd=resolve(process.env.ROCKDEV_CHECKOUT??'../rockdev'),db=resolve(process.env.ROCKDB_CHECKOUT??'../rockdb'),proof=resolve(process.env.PARITY_EVIDENCE??'../evidence/browser');
await mkdir(proof,{recursive:true});
process.chdir(rd);
const {productionFixture}=await import(pathToFileURL(rd+'/scripts/ui-qualification/production-fixture.mjs'));
const report={fixtureErrors:[],cases:[]},dev=await productionFixture({build:rd+'/apps/rockdev-web/dist',report});
const {navigationPortugalFixture}=await import(pathToFileURL(rd+'/scripts/tests/navigation-portugal-fixture.mjs'));
const routeFixture=await navigationPortugalFixture();
const tile=await readFile(rd+'/scripts/tests/workspace-grid-background.png');
const items=['REGION','AREA','SECTOR','BOULDER'].map((kind,i)=>({id:'fixture-'+i,source:'ROCKDEV',sourceId:'10000000-0000-4000-8000-000000000001',subjectId:'fixture-'+i,parentId:i?'fixture-'+(i-1):null,kind,name:['Fixture region','Fixture area','Fixture sector','Fixture boulder'][i],description:'Approved fixture place',context:false,geometry:{type:'Point',coordinates:[-9.09066+i*.0001,38.44043]},extent:null,revision:1,updatedAt:'2026-10-22T12:00:00Z',details:{},rootIds:['fixture-0'],media:[],lifecycle:'DEVELOPMENT_ADVANCED',provenance:{}}));
const geo={origin:'GEOGRAPHIC',featureId:'beach',name:'Fixture beach',aliases:[],category:'beach',locality:'Sesimbra',localityRelation:'WITHIN',territory:'MAINLAND',location:{type:'Point',coordinates:[-9.09,38.44]},bounds:null,sourceSnapshotId:'fixture',importance:.5};
const snapshot={snapshotId:'fixture',sourceUrl:'https://fixture.invalid/geography',sourceSha256:'a'.repeat(64),snapshotAt:'2026-10-22T12:00:00Z',license:'Synthetic test data',attribution:'Synthetic fixture',territories:['MAINLAND']};
const geographic={state:'READY',entries:[geo],nextCursor:null,message:null,snapshot,coverage:'PORTUGAL'};
const dbPolicies=[...(await readFile(db+'/ops/images/nginx.conf','utf8')).matchAll(/Content-Security-Policy "([^"]+)"/g)].map(m=>m[1]);
const dbCsp=dbPolicies.at(-1),workerCsp=dbPolicies.find(p=>p.includes("'unsafe-eval'"));
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.wasm':'application/wasm','.json':'application/json','.pbf':'application/x-protobuf'};
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://fixture.local'),p=url.pathname,json=(v,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(v));};
 if(p==='/platform-api/v1/auth/session')return json({authenticated:true,user:{id:'10000000-0000-4000-8000-000000000099',displayName:'Fixture reader'}});
 if(p==='/api/v1/explorer/maps')return json({schemaVersion:1,contract:'topomare.maps-2d-provider.v1',revision:'fixture',sources:[{id:'ortofotos',revision:'fixture',title:'Fixture imagery',kind:'raster',role:'IMAGERY_BASEMAP',minzoom:0,maxzoom:22,tileSize:256,attribution:'Synthetic fixture',offlineAllowed:true}]});
 if(p.startsWith('/api/v1/explorer/tiles/')){res.writeHead(200,{'content-type':'image/png'});return res.end(tile);}
 if(p==='/api/v1/explorer/tools')return json({schemaVersion:1,contract:'topomare.explorer-tools.v1',search:true,route:true,inspect:true});
 if(p==='/api/v1/explorer/search')return json(geographic);
 if(p==='/api/v1/explorer/route')return json(routeFixture);
 if(p==='/api/v1/explorer/detail')return json(items.find(i=>i.id===url.searchParams.get('id')));
 if(['/api/v1/explorer/items','/api/v1/explorer/map'].includes(p)){
  const matches=p.endsWith('/map')?items:items.filter(i=>(url.searchParams.get('mode')!=='TREE'||i.parentId===(url.searchParams.get('parent')||null))&&(!url.searchParams.get('q')||i.name.toLowerCase().includes(url.searchParams.get('q').toLowerCase())));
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
  browser=await (engine==='firefox'?firefox:chromium).launch({headless:true,...(engine==='chromium'?{executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium-browser',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']}:{} )});
  for(const mobile of (process.env.PARITY_MOBILE==='no'?[false]:[false,true]))for(const app of (process.env.PARITY_APPS?.split(',')??['rockdev','rockdb'])){
   const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},serviceWorkers:'block',hasTouch:mobile}),page=await context.newPage(),errors=[];
   await context.addInitScript(()=>{localStorage.setItem('topomare-ui-preferences-v1',JSON.stringify({version:1,theme:'dark',language:'en'}));});
   page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400&&r.url().includes('/api/'))console.log(name+' HTTP '+r.status()+' '+new URL(r.url()).pathname);});page.on('console',m=>{if(['error'].includes(m.type()))console.log(app+' console: '+m.text());});
   await page.route('https://browser-fixture.invalid/tiles/**',r=>r.fulfill({contentType:'image/png',body:tile}));
   await page.route('**/api/v6/rockdev/map-catalog',async r=>{const response=await r.fetch(),body=await response.json();body.navigationEnabled=true;await r.fulfill({json:body});});
   const name=engine+'-'+app+'-'+(mobile?'mobile':'desktop');
   await page.route('**/api/v4/rockdev/navigation/route',r=>r.fulfill({json:routeFixture}));
   await page.route('**/api/v6/rockdev/search?**',async r=>{const response=await r.fetch(),body=await response.json();body.geographic=geographic;await r.fulfill({json:body});});
   await page.route('**/api/v1/explorer/inspect/geology',r=>r.fulfill({json:{schemaVersion:5,contract:'topomare.rockdev.geology-context.v5',observedAt:'2026-10-22T12:00:00Z',source:'LNEG OGC API',samples:[{coordinate:[-9.1,38.4],status:'MISSING',selectedScale:null,units:[],maps:[]}]}}));
   const icnf={schemaVersion:1,releaseId:null,status:'READY',sources:[],expectedSources:0,items:[],nextCursor:null};
   const land={schemaVersion:1,classification:{status:'NO_MATCH',records:[],estimate:'UNCERTAIN',ruleVersion:1,message:null},ownership:{status:'NO_MATCH',category:'UNKNOWN',evidence:[],message:null}};
   const parcels={schemaVersion:1,status:'NO_MATCH',observedAt:'2026-10-22T12:00:00Z',sourceUrl:'https://snic.dgterritorio.gov.pt/',viewerUrl:'https://snic.dgterritorio.gov.pt/',message:null,parcels:[]};
   for(const [pattern,value] of [['**/api/v1/explorer/inspect/icnf',icnf],['**/api/v1/rockdev/icnf-overlay/identify',icnf],['**/api/v1/explorer/inspect/classification',land],['**/api/v1/explorer/inspect/ownership',land],['**/api/v1/rockdev/land-context',land],['**/api/v1/explorer/inspect/cadastral',parcels],['**/api/v1/rockdev/cadastral-context',parcels]])await page.route(pattern,r=>r.fulfill({json:value}));
   try{
    await page.goto((app==='rockdev'?dev.base+'/?view=map&map=-9.09%2C38.44%2C14':dbBase+'/?lng=-9.09&lat=38.44&zoom=14'),{waitUntil:'networkidle'});
    await page.locator('.rockexplorer-toolbar').waitFor();
    await page.locator('canvas.maplibregl-canvas').waitFor();
    await page.screenshot({path:proof+'/'+name+'-map.png'});
    await writeFile(proof+'/'+name+'-layout.json',JSON.stringify(await page.locator('.rockexplorer-workspace').evaluate(e=>{const a=[];for(let n=e;n;n=n.parentElement){const s=getComputedStyle(n),b=n.getBoundingClientRect();a.push({class:n.className,box:{x:b.x,y:b.y,width:b.width,height:b.height},position:s.position,z:s.zIndex,display:s.display,pointer:s.pointerEvents,transform:s.transform});}return a;}),null,2));
    const toolbar=await page.locator('.rockexplorer-toolbar').boundingBox(),canvas=await page.locator('canvas.maplibregl-canvas').boundingBox();
    assert.ok(toolbar.width>300&&canvas.width>(mobile?350:1300)&&canvas.height>600);
    await page.locator('.rockexplorer-disclosure > summary').filter({hasText:/^Layers$/}).click();
    await page.getByRole('switch',{name:'Show approach paths',exact:true}).waitFor();
    await page.screenshot({path:proof+'/'+name+'-layers.png'});
    await page.locator('.rockexplorer-disclosure > summary').filter({hasText:/^Layers$/}).click();
    await page.locator('.rockexplorer-disclosure > summary').filter({hasText:/^Legend$/}).click();
    await page.screenshot({path:proof+'/'+name+'-legend.png'});
    await page.locator('.rockexplorer-disclosure > summary').filter({hasText:/^Legend$/}).click();
    await page.getByRole('button',{name:'Measure distance',exact:true}).click();
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await page.locator('.rockexplorer-map-composition[hidden]').waitFor({state:'attached'});
    await page.mouse.click(canvas.x+canvas.width*.25,canvas.y+canvas.height*.6);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await page.locator('.rockexplorer-map-composition[hidden]').waitFor({state:'attached'});
    await page.mouse.click(canvas.x+canvas.width*.45,canvas.y+canvas.height*.65);
    await page.locator('.map-distance-panel').waitFor();
    await page.screenshot({path:proof+'/'+name+'-measure.png'});
    await page.keyboard.press('Escape');
    await page.locator('.map-distance-panel').getByRole('button',{name:'Clear',exact:true}).click();
    await page.getByRole('button',{name:'Route',exact:true}).click();
    const route=page.locator('.rockdev-navigation-panel');
    const tap=async(x,y)=>{await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await page.locator('.rockexplorer-map-composition[hidden]').waitFor({state:'attached'});await page.mouse.click(canvas.x+canvas.width*x,canvas.y+canvas.height*y);};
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
    await page.getByRole('textbox',{name:'Search places, towns, beaches and points of interest',exact:true}).fill('beach');
    await page.getByRole('button',{name:/Fixture beach/}).click();
    await page.screenshot({path:proof+'/'+name+'-search.png'});
    await page.getByRole('textbox',{name:'Search places, towns, beaches and points of interest',exact:true}).fill('');
    await page.locator('.rockexplorer-views-nav').getByRole('button',{name:'List',exact:true}).click();
    await page.locator('.rockexplorer-list-view:not([hidden])').waitFor();
    await page.screenshot({path:proof+'/'+name+'-list.png'});
    await page.locator('.rockexplorer-views-nav').getByRole('button',{name:'Map',exact:true}).click();
    await page.locator('canvas.maplibregl-canvas').waitFor();
    assert.equal(await page.locator('.map-toolbar-3d').count(),app==='rockdb'?0:1);
    assert.deepEqual(errors,[]);
    report.cases.push({name,toolbar,canvas,passed:true});
   }catch(e){await page.screenshot({path:proof+'/'+name+'-failure.png'});report.cases.push({name,passed:false,error:String(e),errors});console.log(name+' failed: '+String(e));}
   await context.close();
  }
  await browser.close();browser=undefined;
 }
 await writeFile(proof+'/report.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify(report,null,2));assert.ok(report.cases.every(c=>c.passed),'Application parity checks failed');
}finally{await browser?.close();await dev.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
