import {describe,expect,it} from 'vitest'
import {facetMatcher,qualityRank} from '../src/climbing/explorer-filters.js'
import {treeLevel} from '../src/climbing/explorer-tree.js'

describe('climbing filters',()=>{
  const problem=(details:Record<string,unknown>)=>({kind:'PROBLEM',details})
  const accepts=(quality:string)=>facetMatcher({quality},()=>undefined)
  it('distinguishes no rating, zero, an unknown scale and a withdrawn score',()=>{
    const zero=problem({characteristics:[{key:'QUALITY',value:{stars:0,outOf:3}}]})
    expect(accepts('RATED')(zero)).toBe(true)
    expect(accepts('UNRATED')(zero)).toBe(false)
    expect(accepts('UNRATED')(problem({}))).toBe(true)
    expect(accepts('UNRATED')({kind:'AREA'})).toBe(false)
    const source={characteristics:[{key:'QUALITY',value:{stars:3}}]}
    expect(accepts('RATED')(problem(source))).toBe(true)
    expect(accepts('2')(problem(source))).toBe(false)
    expect(qualityRank({...source,ratings:{quality:{value:1.75,status:'CONSENSUS'}}})).toBe(1.75)
    expect(accepts('UNRATED')(problem({...source,ratings:{quality:{value:null,status:'NONE'}}}))).toBe(true)
  })
  it('accepts alternatives within a group and requires every selected group',()=>{
    const row=problem({characteristics:[{key:'HOLD_TYPES',value:{observations:[{types:['JUG']}]}},
      {key:'WALL_ANGLE',value:{observations:[{types:['ROOF']}]}},
      {key:'MOVEMENT_STYLE',value:{observations:[{types:['DYNAMIC']}]}}]})
    const q={holds:'JUG,CRIMP',angle:'ROOF,VERTICAL',movement:'DYNAMIC'}
    expect(facetMatcher(q,()=>undefined)(row)).toBe(true)
    expect(facetMatcher({...q,angle:'SLAB'},()=>undefined)(row)).toBe(false)
  })
  it('skips generated levels and unavailable ancestors without hiding unplaced climbs',()=>{
    const region={id:'r',kind:'REGION',name:'Region'}
    const made={id:'m',kind:'SECTOR',name:'Auto · sector'}
    const climb={id:'p',kind:'PROBLEM',name:'Problem',parentId:'m',path:[region,made]}
    const options={filtered:true,hideEmpty:true}
    expect(treeLevel([climb],()=>undefined,options)).toMatchObject({items:[{id:'p'}]})
    expect(treeLevel([climb],id=>id==='r'?region:undefined,options)).toMatchObject({items:[{id:'r',hasChildren:true}]})
    expect(treeLevel([{...climb,path:[made]}],()=>undefined,options)).toMatchObject({items:[],unplaced:1,matches:1})
  })
})
