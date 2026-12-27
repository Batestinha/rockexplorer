import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';

const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},optimizeDeps:{entries:['test/browser/legend.html']}});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  page.setDefaultTimeout(25000);
  await page.goto(server.resolvedUrls.local[0]+'test/browser/legend.html');
  const panel=page.locator('.map-key-content');
  await panel.getByText('Track',{exact:true}).waitFor();
  assert.equal(await panel.getByText('Motorway',{exact:true}).count(),0);
  await page.evaluate(()=>window.map.jumpTo({center:[1,0]}));
  await panel.getByText('Motorway',{exact:true}).waitFor();
  assert.equal(await panel.getByText('Track',{exact:true}).count(),0);
  const roads=panel.getByRole('switch',{name:'Show Roads'});
  await roads.click();
  await panel.getByText('Motorway',{exact:true}).waitFor({state:'detached'});
  assert.equal(await roads.getAttribute('aria-checked'),'false');
  await roads.click();
  await panel.getByText('Motorway',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('MapLibre legend follows viewport and visibility changes.');
}finally{
  await browser?.close();
  await server.close();
}
