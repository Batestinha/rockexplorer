// Isolated Catalog adapter. Only immutable source reads and reviewed background staging.
import {readFileSync as read} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import pg from 'pg'
import {ClimbAssets} from './dist/climb-assets.js'
const request=JSON.parse(read(0,'utf8'))
const pool=mode=>new pg.Pool({connectionString:read('/run/'+mode,'utf8').trim(),max:1,
  options:'-c statement_timeout=7000 -c lock_timeout=1500 -c jit=off'+(mode==='read'?' -c default_transaction_read_only=on':'')})
const r=pool('read'),assets=new ClimbAssets(r)
try{
  const {source,asset,action}=request
  const original=await assets.read(source.asset,source.photo)
  assert.ok(original?.bytes)
  if(action==='read'){
    console.log(JSON.stringify({image:original.bytes.toString('base64')}))
  }else{
    assert.ok(['stage','check'].includes(action))
    const {sha256,assetId,width,height}=asset
    assert.notEqual(sha256,source.photo)
    const prior=await assets.receipt(source.asset)
    assert.deepEqual([width,height],[prior.width,prior.height])
    if(action==='stage'){
      const buf=Buffer.from(request.image,'base64')
      assert.equal(createHash('sha256').update(buf).digest('hex'),sha256)
      const w=pool('stage')
      try{await new ClimbAssets(w).stage({schemaVersion:1,contract:'rocksuite.photo-asset.v1',
        assetId,sha256,width,height,mimeType:'image/jpeg',imageBase64:request.image})}
      finally{await w.end()}
    }
    const receipt=await assets.receipt(assetId)
    assert.equal(receipt.sha256,sha256)
    const stored=await assets.read(assetId,sha256)
    assert.equal(receipt.byteSize,stored.bytes.length)
    console.log(JSON.stringify(receipt))
  }
}finally{await r.end()}
