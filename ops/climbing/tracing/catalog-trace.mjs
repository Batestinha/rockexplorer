// Mount in RockDB's API runtime. Accept only the reviewed render, never a bare background.
import {readFileSync as read} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import pg from 'pg'
import sharp from 'sharp'
import {ClimbAssets} from './dist/climb-assets.js'
const sha=x=>createHash('sha256').update(x).digest('hex')
const [mode,expected,revision]=process.argv.slice(2)
assert.ok(['preview','stage','verify'].includes(mode))
const bytes=read('/review/inspection.json')
const rev=read('/review/revision.json')
assert.equal(sha(bytes),expected)
assert.equal(sha(rev),revision)
const {candidate:p,evidence}=JSON.parse(bytes)
const {source,width,height,lines,revisionId}=JSON.parse(rev)
assert.equal(p.verificationEvidenceId,sha(JSON.stringify(evidence)))
assert.equal(p.revisionId,revisionId)
assert.deepEqual(p.routes,evidence.routes)
assert.equal(p.originalSha256,source.photo)
assert.equal(p.viewId,source.asset)
assert.equal(source.provider,'CATALOG')
assert.deepEqual(p.expectedClimbIds,source.climbs.map(c=>c.id))
const image=read('/review/render.jpg')
assert.equal(sha(image),p.imageSha256)
assert.equal(sha(read('/review/base.png')),p.photoSha256)
assert.equal(sha(read('/review/removed.png')),p.preparationEvidenceId)
const h=sha(image)
const assetId=[h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')
sharp.cache(false);sharp.concurrency(1)
const pool=new pg.Pool({connectionString:read('/run/secrets/db','utf8').trim(),max:1,
  options:'-c statement_timeout=6000 -c lock_timeout=1500 -c jit=off'})
try{
 const assets=new ClimbAssets(pool)
 const sourceImage=await assets.read(source.asset,source.photo)
 assert.equal(sha(sourceImage.bytes),source.photo)
 for(const img of [sourceImage.bytes,image]){
   const m=await sharp(img).metadata()
   assert.deepEqual([m.format,m.width,m.height],['jpeg',width,height])
 }
 const pixels=await sharp(image).removeAlpha().raw().toBuffer()
 assert.equal(pixels.length,width*height*3)
 assert.equal(lines.length,p.routes.length)
 for(const line of lines){
   const route=p.routes.find(r=>r.climbId===line.climbId)
   assert.ok(route.labelDrawn && route.inkPixels>20 && route.color==='#ff00e3')
   assert.equal(line.style,'source-dashes')
   for(let j=0;j<line.points.length;j+=2){
     const [x,y]=line.points[j].map((v,c)=>Math.round((v+line.points[j+1][c])/2))
     const k=3*(y*width+x)
     if(j>0){
       const [a,b]=line.points[j].map((v,c)=>Math.round((v+line.points[j-1][c])/2))
       const gap=3*(b*width+a)
       assert.ok(pixels[gap]<180 || pixels[gap+1]>70 || pixels[gap+2]<150,'joined dashes')
     }
     assert.ok(pixels[k]>225 && pixels[k+1]<30 && pixels[k+2]>196,'lost line')
   }
 }
 const input={schemaVersion:1,contract:'rocksuite.photo-asset.v1',assetId,sha256:h,
   mimeType:'image/jpeg',width,height,imageBase64:image.toString('base64')}
 if(mode==='stage')await assets.stage(input)
 const receipt=await assets.receipt(assetId)
 if(mode!=='preview'){
   assert.equal(receipt.sha256,h)
   assert.equal(receipt.byteSize,image.length)
   assert.deepEqual((await assets.read(assetId,h)).bytes,image)
 }
 console.log(JSON.stringify({expected,revision,assetId,receipt}))
}finally{await pool.end()}
