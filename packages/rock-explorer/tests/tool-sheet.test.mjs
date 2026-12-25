const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {nextSheetStop,sheetStops,SHEET_PEEK} from '../src/tool-sheet.ts'

test('a tool sheet rests at its header, half the workspace or all of it, and never below its header',()=>{
  assert.deepEqual(sheetStops(600),{peek:SHEET_PEEK,half:300,full:600})
  assert.deepEqual(sheetStops(40),{peek:SHEET_PEEK,half:SHEET_PEEK,full:SHEET_PEEK})
})

test('the grip reaches every stop and returns to the header',()=>{
  const seen=[]
  let stop='half'
  for(let i=0;i<3;i++){stop=nextSheetStop(stop);seen.push(stop)}
  assert.deepEqual(seen,['full','peek','half'])
})
