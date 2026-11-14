import {LEGEND_SYMBOL_SIZE,markerDisplaySize} from '../src/map/place-artwork.js';
import {describe,expect,it} from 'vitest';
import {placeArtworkModule} from '../scripts/build-place-artwork.mjs';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {candidateArtwork,placeArtwork,placeArtworkPresentation} from '../src/map/place-artwork.js';
import {candidateStatusPresentation,lifecyclePresentation} from '../src/map/presentation-registry.js';
import {compactCount,discoveryGroupImageId,groupCounts,groupImageFactory,parseDiscoveryGroupImageId} from '../src/map/group-artwork.js';
import {DiscoveryGroupSymbol} from '../src/DiscoveryGroupSymbol.js';
import {renderToStaticMarkup} from 'react-dom/server';
import {PlaceSymbol} from '../src/PlaceSymbol.js';
import {PlaceArtworkSymbol} from '../src/PlaceArtworkSymbol.js';

describe('place artwork',()=>{
  it('keeps places, opportunities and search areas apart (user, 2026-11-12)',()=>{
    expect(candidateArtwork({candidateKind:'BOULDER'})).toBe('MACHINE_BOULDER');
    expect(placeArtworkPresentation.MACHINE_BOULDER.role).toBe('OPPORTUNITY');
    expect(placeArtwork({kind:'BOULDER'})).toBe('BOULDER');
    expect(placeArtworkPresentation.BOULDER.role).toBe('PLACE');
    // A boulder is climbed over pads; the protection chip said nothing and hid the rock.
    expect(placeArtworkPresentation.BOULDER.protectionGear).toBeUndefined();
    for(const key of ['COMPLEX_CLUSTER','ROCKFALL_RECEIVING','EXPOSED_BEDROCK','UNCLASSIFIED','MACHINE_CLIFF'] as const)
      expect(placeArtworkPresentation[key].role).toBe('OPPORTUNITY');
    // Search areas show what they search for, whatever made them: never an opportunity's terrain type.
    expect(placeArtwork({kind:'SEARCH_AREA',prospect:{origin:'IMPORTED'}})).toBe('BOULDER_SEARCH_AREA');
    expect(placeArtwork({kind:'SEARCH_AREA',prospect:{origin:'CANDIDATE',areaType:'EXPOSED_BEDROCK'}})).toBe('BOULDER_SEARCH_AREA');
    expect(placeArtwork({kind:'SEARCH_AREA',prospect:{origin:'MANUAL',target:'CLIFFS'}})).toBe('CLIFF_SEARCH_AREA');
    expect(placeArtworkPresentation.BOULDER_SEARCH_AREA.role).toBe('SEARCH');expect(placeArtworkPresentation.CLIFF_SEARCH_AREA.role).toBe('SEARCH');
  });
  it('names the development stages without Scouted, and the machine status Opportunities',()=>{
    expect(Object.keys(lifecyclePresentation)).not.toContain('SCOUTED');
    expect(lifecyclePresentation.DEVELOPMENT_STARTED.label).toBe('In development · early');
    expect(candidateStatusPresentation.UNREVIEWED.label).toBe('Opportunities');
  });
  it('never draws a lifecycle badge on a search area or an opportunity',()=>{
    for(const [kind,prospect] of [['SEARCH_AREA',undefined],['SEARCH_AREA',{origin:'MANUAL',target:'CLIFFS'}]] as const){
      const html=renderToStaticMarkup(<PlaceSymbol kind={kind} lifecycle="DEVELOPMENT_STARTED" prospect={prospect}/>);
      expect(html).toContain('data-role="SEARCH"');expect(html).not.toContain('<text');
    }
    expect(renderToStaticMarkup(<PlaceSymbol kind="SEARCH_AREA" lifecycle="BUSTED"/>)).toContain('data-search-state="SEARCHED"');
    // Opportunities carry the Opportunities "?" badge (user, 2026-11-13), with or without a badge passed in.
    const opportunity=renderToStaticMarkup(<PlaceArtworkSymbol artwork="MACHINE_BOULDER"/>);
    expect(opportunity).toContain('data-role="OPPORTUNITY"');expect(opportunity).toContain('data-badge="opportunity"');
    expect(opportunity).toContain(`fill="${candidateStatusPresentation.UNREVIEWED.color}"`);expect(opportunity).toContain('>?</text>');
    expect(renderToStaticMarkup(<PlaceArtworkSymbol artwork="BOULDER_SEARCH_AREA"/>)).not.toContain('<text');
    expect(renderToStaticMarkup(<PlaceSymbol kind="BOULDER" lifecycle="DEVELOPMENT_STARTED"/>)).toContain('<text');
  });
  it('counts real places in a group and leaves opportunities to the chip',()=>{
    expect(groupCounts(415,{PLACE:3,GYM:0,SEARCH_AREA:0,CANDIDATE:412})).toEqual({places:3,opportunities:412});
    expect(groupCounts(5,{PLACE:3,GYM:1,SEARCH_AREA:1,CANDIDATE:0})).toEqual({places:5,opportunities:0});
    expect(groupCounts(86,{PLACE:0,GYM:0,SEARCH_AREA:0,CANDIDATE:86})).toEqual({places:0,opportunities:86});
    expect([999,1000,1234,9999,12_345,2_000_000].map(compactCount)).toEqual(['999','1k','1.2k','9.9k','12k','1M+']);
  });
  it('names search-area and opportunity groups apart, by abbreviated count (user, 2026-11-13)',()=>{
    expect(discoveryGroupImageId('SEARCH_AREA',3)).toBe('rockexplorer-discovery-group:SEARCH_AREA:3:0');
    expect(discoveryGroupImageId('OPPORTUNITY',1234,true)).toBe('rockexplorer-discovery-group:OPPORTUNITY:1.2k:1');
    // MapLibre and supercluster hand over point_count_abbreviated as is.
    expect(parseDiscoveryGroupImageId('rockexplorer-discovery-group:OPPORTUNITY:12k:0')).toEqual({family:'OPPORTUNITY',label:'12k',selected:false});
    expect(parseDiscoveryGroupImageId('rockexplorer-discovery-group:SEARCH_AREA:24:1')).toEqual({family:'SEARCH_AREA',label:'24',selected:true});
    for(const id of ['rockexplorer-discovery-group:CANDIDATE:3:0','rockexplorer-discovery-group:SEARCH_AREA:3','rockexplorer-discovery-group:SEARCH_AREA:x:0',
      'rockexplorer-discovery-group:OPPORTUNITY:123456:0','rockdev-opportunity-cluster:3:0'])expect(parseDiscoveryGroupImageId(id)).toBeUndefined();
    expect(groupImageFactory(discoveryGroupImageId('SEARCH_AREA',7))).toBeTypeOf('function');
    expect(groupImageFactory('rockexplorer-discovery-group:SEARCH_AREA:x:0')).toBeUndefined();
  });
  it('draws a search-area group as a plain magnifying glass and an opportunity group with the ? badge',()=>{
    const search=renderToStaticMarkup(<DiscoveryGroupSymbol family="SEARCH_AREA" label="5"/>);
    expect(search).toContain('data-family="SEARCH_AREA"');expect(search).toContain('>5</text>');
    // Neutral: no boulder or cliff artwork in the glass, and no badge.
    expect(search).not.toContain('<image');expect(search).not.toContain('>?</text>');
    const opportunities=renderToStaticMarkup(<DiscoveryGroupSymbol family="OPPORTUNITY" label="86"/>);
    expect(opportunities).toContain('>86</text>');expect(opportunities).toContain(`>${candidateStatusPresentation.UNREVIEWED.glyph}</text>`);
    expect(opportunities).toContain(`fill="${candidateStatusPresentation.UNREVIEWED.color}"`);
  });
  it('keeps the generated text module in step with the artwork files',async()=>{
    expect(await readFile(path.resolve(import.meta.dirname,'../src/map/place-artwork-svg.ts'),'utf8')).toBe(await placeArtworkModule());
  });
 it('keeps map and legend artwork equally legible at every zoom',()=>{
  for(let zoom=0;zoom<=24;zoom++)expect(markerDisplaySize(zoom)).toBe(LEGEND_SYMBOL_SIZE);
  expect(markerDisplaySize(18,true)).toBe(Math.round(LEGEND_SYMBOL_SIZE*1.2));
 });
});
