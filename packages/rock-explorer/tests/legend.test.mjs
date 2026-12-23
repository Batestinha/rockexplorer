const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {climbNotes,legendPath} from '../src/legend.ts'

test('attach descriptions by climb ID across renumbered views, including unnamed climbs',()=>{
  const selected={id:'a',name:'',description:'Sit start.\nMove left.'}
  const sibling={id:'b',name:'',description:'Go straight up.'}
  const notes=climbNotes(selected,[sibling,{...selected,description:'Old'}])
  assert.equal(notes.get('a').description,selected.description)
  assert.equal(notes.get('b').description,sibling.description)
  assert.equal(notes.get('c'),undefined)
  assert.equal(new URL(legendPath('a&b'),'https://test.invalid').searchParams.get('parent'),'a&b')
})

test('retain saved notes offline and respect edits, including clearing a description',()=>{
  const child={id:'child',name:'One',description:'Updated',parentId:'holder'}
  const holder={id:'holder',description:'',savedClimbNotes:[{...child,description:'Stored'}]}
  assert.equal(climbNotes(holder,[]).get('child').description,'Stored')
  assert.equal(climbNotes(holder,[],child).get('child').description,'Updated')
  assert.equal(climbNotes(holder,[{...child,description:''}],child).get('child').description,'')
  assert.equal(climbNotes(holder,[],{...child,parentId:'elsewhere'}).get('child').description,'Stored')
})
