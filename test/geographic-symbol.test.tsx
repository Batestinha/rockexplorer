import {renderToStaticMarkup} from 'react-dom/server'
import {expect,it} from 'vitest'
import {geographicSummary,GeographicSymbol} from '../src/GeographicSymbol.js'
import {EMPTY_MIX} from '../src/map/discipline-mix.js'

const branch={places:3,matches:4,gyms:2,searches:1,leads:6805,outdoor:{BOULDERING:3,SPORT:5,TRAD:5,UNKNOWN:1}}

it('condenses to one signal per group, preserving order for ties and exact accessible counts',()=>{
  const summary=geographicSummary(branch,false,'en')
  expect(summary.short?.flat().map(m=>m.key)).toEqual(['SPORT','leads'])
  expect(summary.text).toContain('Protection not recorded 1')
  expect(summary.text).toContain('Leads 6,805')
  const markup=renderToStaticMarkup(<GeographicSymbol name="Lisboa" level={1} rows={summary.rows}/>)
  expect(markup).toContain('6.8k')
  expect(markup).toContain('data-metric="UNKNOWN"')
  expect(markup).not.toContain('geo-flag')
})

it('uses matching records for filters and never attributes full climbing totals to them',()=>{
  const summary=geographicSummary({...branch,leads:0,searches:0},true,'pt-PT')
  expect(summary.text).toEqual('Resultados 4 · Ginásios 2')
  expect(summary.short).toBeUndefined()
})

it('omits empty groups and falls back to places only when present',()=>{
  const empty={...branch,outdoor:EMPTY_MIX,leads:0,searches:0,gyms:0}
  expect(geographicSummary(empty,false,'en').text).toBe('Places 3')
  expect(geographicSummary({...empty,places:0,searches:2},false,'en').text).toBe('Search areas 2')
})
