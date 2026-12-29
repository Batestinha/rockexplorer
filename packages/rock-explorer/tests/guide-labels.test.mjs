const {test}=process.env.VITEST?await import('vitest'):await import('node:test')
import assert from 'node:assert/strict'
import {guideLayout} from '../src/guide-labels.ts'

const crop={x:.25,y:.5,width:.5,height:.5}
const line=(label,start,finish)=>({label,climbId:'c'+label,points:[{x:start,y:.9},{x:finish,y:.55}]})
const layout=(...lines)=>guideLayout(lines,crop,[800,400])

test('converging legacy traces identify each distinct start regardless of legend order',()=>{
  const routes=[line('1',.3,.5),line('2',.45,.5),line('3',.6,.5)]
  for(const rows of [routes,routes.slice().reverse()]){
    const {tags}=layout(...rows)
    assert.equal(tags.size,3)
    for(const [i,x] of [40,160,280].entries()){
      const tag=tags.get('c'+(i+1))
      assert.ok(Math.abs(tag.x-x)<.01 && tag.y>160 && tag.y<193)
      assert.equal(tag.leader.at(-1)[1],160)
    }
  }
})
test('sharing a start keeps separate badges on the exits',()=>{
  const {tags}=layout(line('5',.5,.4),line('6',.5,.5),line('7',.5,.6))
  assert.equal(tags.size,3)
  for(const tag of tags.values())assert.ok(tag.y>=8&&tag.y<20)
  assert.ok(tags.get('c5').x<tags.get('c6').x && tags.get('c6').x<tags.get('c7').x)
})
test('explicit crop-local placements survive resizing, cropping and legacy neighbours',()=>{
  const rows=[line('1',.38,.45),{...line('2',.5,.5),placement:{x:.4,y:.05,point:0,via:[{x:.6,y:.42}]}},
    {...line('3',.65,.45),placement:{x:.87,y:.66}}]
  const {tags}=layout(...rows)
  assert.deepEqual(tags.get('c2').leader,[[160,10],[240,84],[200,160]])
  assert.deepEqual(tags.get('c3').leader,[])
  assert.equal(tags.get('c3').x,348)
  assert.ok(Math.abs(tags.get('c1').x-160)>16||tags.get('c1').y>28)
  const bigger=guideLayout(rows,crop,[1600,800])
  assert.equal(bigger.tags.get('c2').x,320)
  assert.equal(bigger.tags.get('c2').y,20)
})
