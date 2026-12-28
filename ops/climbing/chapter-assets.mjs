// Run from the qualified asset publisher. Preview never opens a database.
import {createHash} from 'node:crypto'
import {readFileSync as read} from 'node:fs'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const sharp=createRequire(process.cwd()+'/package.json')('sharp')
sharp.cache(false);sharp.concurrency(1)
const sha=x=>createHash('sha256').update(x).digest('hex')
const [dir,mode='preview']=process.argv.slice(2)
assert(['preview','stage'].includes(mode))
const images=JSON.parse(read(dir+'/images.json')),out={}
assert(Object.keys(images).length>0&&Object.keys(images).length<=128)
let pool,assets
if(mode==='stage'){
 const {default:pg}=await import('pg')
 const {ClimbAssets}=await import('./dist/climb-assets.js')
 pool=new pg.Pool({connectionString:read('/run/secrets/db','utf8').trim(),max:1,options:'-c statement_timeout=6000 -c lock_timeout=1500 -c jit=off'})
 assets=new ClimbAssets(pool)
}
try{
 for(const [key,size] of Object.entries(images)){
  assert.match(key,/^[a-f0-9]{64}$/)
  const raw=read(dir+'/'+key+'.png')
  assert.equal(sha(raw),key)
  const {data,info:{width,height}}=await sharp(raw).jpeg({quality:98,chromaSubsampling:'4:4:4'}).toBuffer({resolveWithObject:true})
  assert.deepEqual([width,height],size)
  const h=sha(data),assetId=[h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')
  const item={assetId,sha256:h,mimeType:'image/jpeg',width,height}
  out[key]={...item,byteSize:data.length}
  if(assets){
   const staged=await assets.stage({schemaVersion:1,contract:'rocksuite.photo-asset.v1',...item,imageBase64:data.toString('base64')})
   assert.equal(staged.sha256,h)
   assert((await assets.read(assetId,h))?.bytes.equals(data))
   out[key].receipt=staged.receiptSha256
  }
 }
 console.log(JSON.stringify(out))
}finally{await pool?.end()}
