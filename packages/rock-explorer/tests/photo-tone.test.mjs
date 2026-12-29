const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {toneQuery} from '../src/photo-tone.ts'

const raw='a'.repeat(64), rendered='b'.repeat(64)
const photo={status:'READY',kind:'PHOTO',sha256:raw}
const topo={status:'READY',kind:'TOPO',sha256:rendered,revisionId:'current',background:photo,
  publication:{revisionId:'current',photoSha256:raw,imageSha256:rendered}}

test('camera and printed gallery photos opt in without changing unrelated assets',()=>{
  assert.equal(toneQuery(photo),'?tone=photo-v1')
  assert.equal(toneQuery({...photo,id:'guide-plate:'+raw,provider:'CATALOG'}),'')
  assert.equal(toneQuery({...photo,id:'guide-photo:'+raw,provider:'CATALOG'}),'?tone=photo-v1')
  for(const other of [{kind:'SOURCE_MAP'},{kind:'GUIDE_DRAWING'},{frame:{raster:raw}},{beforeCleanup:true},
      {crop:{x:0}},{status:'PENDING'},{kind:'TOPO'}])
    assert.equal(toneQuery({...photo,...other}),'')
})
test('native lines require the matching published background and revision',()=>{
  assert.equal(toneQuery(topo),'?tone=photo-v1&background='+raw)
  for(const other of [{background:undefined},{background:{sha256:rendered}},{revisionId:'old'},{sha256:raw}])
    assert.equal(toneQuery({...topo,...other}),'')
})
