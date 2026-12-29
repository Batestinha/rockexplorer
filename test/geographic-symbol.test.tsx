import {renderToStaticMarkup} from 'react-dom/server'
import {expect,it} from 'vitest'
import {geographicSummary,GeographicSymbol} from '../src/GeographicSymbol.js'
import {EMPTY_MIX} from '../src/map/discipline-mix.js'

const branch={places:3,matches:4103,gyms:2,searches:1,leads:6805,outdoor:{BOULDERING:2204,SPORT:108,TRAD:91,UNKNOWN:1710}}

it('shows one unique climb count with the discipline ring and keeps exact details for the list and accessible name',()=>{
  const summary=geographicSummary(branch,false,'en')
  expect(summary.metrics.map(m=>m.key)).toEqual(['BOULDERING','SPORT','TRAD','UNKNOWN','gyms','leads','searches'])
  expect(summary.text).toContain('Climbs 4,103')
  expect(summary.text).toContain('Protection not recorded 1,710')
  expect(summary.text).toContain('Leads 6,805')
  const markup=renderToStaticMarkup(<GeographicSymbol name="Lisboa" level={1} summary={summary}/>)
  expect(markup).toContain('4.1k')
  expect(markup.match(/data-metric="[^"]+"/g)).toEqual(['data-metric="climbs"'])
  expect(markup).toContain('<svg width="24" height="24"')
  expect(markup).toContain('data-ring=')
  expect(markup.match(/stroke-width="10"/g)).toHaveLength(4)
  expect(markup).not.toContain('geo-flag')
})

it('uses matching records for filters and never attributes full climbing totals to them',()=>{
  const summary=geographicSummary({...branch,matches:4,leads:0,searches:0},true,'pt-PT')
  expect(summary.text).toEqual('Resultados 4 · Ginásios 2')
  const markup=renderToStaticMarkup(<GeographicSymbol name="Portugal" level={0} summary={summary} flag="🇵🇹"/>)
  expect(markup).toContain('geo-flag')
  expect(markup).toContain('data-metric="matches"')
  expect(markup).not.toContain('data-ring=')
})

it('shows a real category if the unique total is missing, preserving registry order for ties',()=>{
  const unknown={...branch,matches:0,outdoor:{...EMPTY_MIX,SPORT:5,TRAD:5}}
  expect(geographicSummary(unknown,false,'en').primary?.key).toBe('SPORT')
  const empty={...unknown,outdoor:EMPTY_MIX,leads:0,searches:0,gyms:0}
  expect(geographicSummary(empty,false,'en').text).toBe('Places 3')
  expect(geographicSummary({...empty,places:0,searches:2},false,'en').text).toBe('Search areas 2')
  expect(geographicSummary({...empty,places:0,gyms:10,leads:5},false,'en').primary?.key).toBe('gyms')
  expect(geographicSummary({...empty,places:0},false,'en').primary).toBeUndefined()
})
