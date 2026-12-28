import test from 'node:test'
import assert from 'node:assert/strict'
import {compareChapter} from './chapter-observation.mjs'

const sha='a'.repeat(64)
const review={contract:'rockingest.chapter-review.v1',stage:'DEVELOPMENT_ADVANCED',reviewOnly:true,
  sectors:[{id:'s',entries:[{owner:'c',revision:4,ownerRock:'r',name:'Sun',label:'1',source:'print',photoCandidates:[sha]}]}]}
const owners=[{id:'c',parent:'r',revision:4},{id:'r',parent:'s',media:[{
  kind:'TOPO',status:'READY',sha256:sha,publication:{routes:[{number:1,climbId:'c',labelDrawn:true,inkPixels:400}]}
}]}]
function sample(){
  const views=[1440,412].map(width=>({width,id:'s',maps:[],rocks:[{id:'r',images:[
    {media:[{sha}],legend:[['1','Sun']]}]}]}))
  const checks=views.map(({width})=>({width,views:[{stable:true,rendered:['r']}]}))
  return {chapter:{views,placement:[{sectorId:'s',checks}],errors:[]}}
}
test('count matching image and legend on both screens separately from marker',()=>{
  const data=sample()
  const run=()=>compareChapter(review,data,owners).sectors[0]
  assert.deepEqual(run().alsoRendered,['print'])
  data.chapter.placement[0].checks[1].views[0].stable=false
  assert.deepEqual(run().alsoRendered,[])
  assert.deepEqual(run().matchingLegends,['print'])
  const pic=data.chapter.views[1].rocks[0].images[0]
  pic.legend=[['2','Sun']]
  assert.deepEqual(run().matchingLegends,[])
  pic.legend=[['1','Sun']]
  pic.media=[{sha:'b'.repeat(64)}]
  assert.deepEqual(run().matchingLegends,[])
})
test('do not reuse desktop or accept recorded errors',()=>{
  const data=sample()
  data.chapter.views[1].width=1440
  assert.throws(()=>compareChapter(review,data,owners))
  assert.throws(()=>compareChapter(review,{...sample(),fail:['login']}))
})
test('a different printed label can match a redrawn legend but cannot verify the drawing',()=>{
  const edited=structuredClone(review)
  edited.sectors[0].entries[0].label='3'
  const result=compareChapter(edited,sample(),owners)
  assert.deepEqual(result.sectors[0].renumbered,['print'])
  assert.equal(result.complete,false)
  const ambiguous=structuredClone(owners)
  ambiguous[1].media[0].publication.routes.push({number:1,climbId:'d'})
  assert.deepEqual(compareChapter(edited,sample(),ambiguous).sectors[0].matchingLegends,[])
})
