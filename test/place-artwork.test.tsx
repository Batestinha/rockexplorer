import {gearBox,markerGearSvg} from '../src/map/protection-gear.js';
import {protectionGearPresentation} from '../src/map/place-artwork.js';
import {rockFace, boulderSvg, cliffSvg} from '../src/map/rock-art.js';
import {ObjectIcon} from '../src/ObjectIcon.js';
import {leadBadge,detailedImageId} from '../src/map/group-artwork.js';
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
    expect(lifecyclePresentation.DEVELOPMENT_STARTED.label).toBe('Early');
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
  it('draws a search-area group as a plain magnifying glass and an opportunity count with the shared amber diamond',()=>{
    const search=renderToStaticMarkup(<DiscoveryGroupSymbol family="SEARCH_AREA" label="5"/>);
    expect(search).toContain('data-family="SEARCH_AREA"');expect(search).toContain('>5</text>');
    // Neutral: no boulder or cliff artwork in the glass, and no badge.
    expect(search).not.toContain('<image');expect(search).not.toContain('>?</text>');
    const opportunities=renderToStaticMarkup(<DiscoveryGroupSymbol family="OPPORTUNITY" label="86"/>);
    expect(opportunities).toContain('>86</text>');expect(opportunities).not.toContain('>?</text>');
    expect(opportunities).toContain(leadBadge('86').diamond);
  });
  it('keeps the simplified rock and original gear visible inside the discipline ring',()=>{
    for(const style of ['SPORT','TRAD','MIXED']){
      const html=renderToStaticMarkup(<ObjectIcon kind="CLIFF" protectionStyle={style} mix={{BOULDERING:0,SPORT:1,TRAD:1,UNKNOWN:0}}/>);
      expect(html).toContain('data-protection-gear="'+style+'"');
      expect(html).toContain('data-mix="0/12/12/0"');
    }
    expect(renderToStaticMarkup(<ObjectIcon kind="CLIFF"/>)).not.toContain('data-protection-gear');
    expect(renderToStaticMarkup(<ObjectIcon kind="BOULDER"/>)).toContain('data-artwork="BOULDER"');
    expect(renderToStaticMarkup(<ObjectIcon kind="LEAD" target="CLIFF"/>)).toContain('data-artwork="MACHINE_CLIFF"');
  });
  it('gives ringed rocks a single frame and keeps small silhouettes free of texture',()=>{
    for(const svg of [boulderSvg,cliffSvg]){
      expect(svg).not.toMatch(/<image|<filter|<pattern|gradient/i);
      expect(svg.match(/<path /g)?.length).toBeLessThanOrEqual(5);
    }
    for(const kind of ['BOULDER','CLIFF']){
      const box=kind==='BOULDER'?rockFace.boulder:rockFace.cliff;
      const mixed=renderToStaticMarkup(<ObjectIcon kind={kind} mix={{BOULDERING:1,SPORT:1,TRAD:1,UNKNOWN:1}}/>);
      expect(mixed).toContain('data-mix="6/6/6/6"');
      expect(mixed).toContain('width="'+box.width+'" height="'+box.height+'"');
      expect(mixed).not.toContain('stroke-width="1.8"');
      expect(renderToStaticMarkup(<ObjectIcon kind={kind}/>)).not.toContain('data-mix');
    }
  });
  it('uses the ring alone for disciplines on the map while keeping gear in panels and on pins without mix data',()=>{
    for(const artwork of ['SPORT_ROUTE','TRAD_ROUTE','MIXED_ROUTE','GYM_BOULDERING','GYM_ROPED','GYM_MIXED'] as const){
      const kind=artwork.startsWith('GYM_')?'CLIMBING_FACILITY':'CLIFF';
      const empty={BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:0};
      const mix={...empty,SPORT:3,[kind==='CLIFF'?'TRAD':'BOULDERING']:1};
      for(const zoom of [8,13,15])for(const selected of [false,true]){
        const id=detailedImageId(artwork,'DEVELOPMENT_ADVANCED',zoom,selected,mix);
        expect(id).toBe(detailedImageId(kind,'DEVELOPMENT_ADVANCED',zoom,selected,mix));
        expect(id).not.toBe(detailedImageId(kind,'DEVELOPMENT_ADVANCED',zoom,selected,empty));
      }
      for(const value of [undefined,empty])
        expect(detailedImageId(artwork,'DEVELOPMENT_ADVANCED',15,false,value)).toContain(':'+artwork+':');
      const panel=renderToStaticMarkup(<ObjectIcon context="heading" kind={kind} artwork={artwork} mix={mix}/>);
      expect(panel).toContain('data-protection-gear="'+placeArtworkPresentation[artwork].protectionGear+'"');
      expect(panel).toContain('data-mix=');
    }
  });
  it('keeps enlarged gear readable inside the ring and retains detailed illustrations for large symbols',()=>{
    for(const style of ['SPORT','TRAD','MIXED'] as const){
      const artwork=placeArtwork({kind:'CLIFF',protectionStyle:style})!;
      const {markerUrl,url}=protectionGearPresentation[style];
      const box=gearBox(style,true);
      const html=renderToStaticMarkup(<ObjectIcon context="row" kind="CLIFF" protectionStyle={style}
        mix={{BOULDERING:0,SPORT:1,TRAD:1,UNKNOWN:0}}/>);
      expect(html).toContain(markerUrl);
      expect(html).toContain('width="'+box.width+'" height="'+box.height+'"');
      expect(box.height).toBeGreaterThanOrEqual(style==='MIXED'?18:22);
      expect(renderToStaticMarkup(<PlaceArtworkSymbol artwork={artwork} size={96}/>)).toContain(url);
      expect(markerGearSvg[style]).not.toMatch(/<image|<filter|<script/);
    }
    expect(gearBox('MIXED',true).width).toBeGreaterThan(gearBox('SPORT',true).width);
  });
  it('keeps the generated text module in step with the artwork files',async()=>{
    expect(await readFile(path.resolve(import.meta.dirname,'../src/map/place-artwork-svg.ts'),'utf8')).toBe(await placeArtworkModule());
  });
  it('scales the map progressively and keeps selected icons prominent',()=>{
    expect([0,8,10,13,14,15,22].map(z=>markerDisplaySize(z))).toEqual([32,32,36,40,42,44,44]);
    expect(markerDisplaySize(18,true)).toBeCloseTo(LEGEND_SYMBOL_SIZE*1.2);
  });
  it('retains the smallest shares on both map and panel icons at every size',()=>{
    const mix={BOULDERING:999,SPORT:1,TRAD:1,UNKNOWN:1};
    for(const [zoom,detail] of [[8,'identity'],[13,'stage'],[15,'full']] as const){
      const id=detailedImageId('SECTOR','DEVELOPMENT_ADVANCED',zoom,false,mix);
      expect(id).toBe('rock-art:SECTOR:DEVELOPMENT_ADVANCED:'+detail+':b21s1t1u1');
      expect(groupImageFactory(id)).toBeTypeOf('function');
    }
    for(const kind of ['REGION','AREA','SECTOR','BOULDER','CLIFF','CLIMBING_FACILITY']){
      const html=renderToStaticMarkup(<ObjectIcon kind={kind} context="inline" mix={mix}/>);
      expect(html).toContain('data-mix="21/1/1/1"');
      expect(html).toContain('Bouldering 999, Sport 1, Trad 1, Protection unknown 1');
      expect(renderToStaticMarkup(<ObjectIcon kind={kind}/>)).not.toContain('data-mix');
    }
    expect(renderToStaticMarkup(<ObjectIcon kind="LEAD" mix={mix}/>)).not.toContain('data-mix');
    expect(renderToStaticMarkup(<ObjectIcon kind="SECTOR" mix={{...mix,SPORT:-1}}/>)).not.toContain('data-mix');
  });
});
