import {hierarchyArt,leadSvg,wallLayers} from '../src/map/pictograms.js';
import {rockFace, boulderSvg, cliffSvg} from '../src/map/rock-art.js';
import {DisciplineIcon} from '../src/DisciplineIcon.js';
import {ObjectIcon} from '../src/ObjectIcon.js';
import {leadArt,leadKeys,leadKey,leadGroupKey} from '../src/map/lead-artwork.js';
import {footprintAt} from '../src/map/marker-sizes.js';
import {detailedImageId} from '../src/map/group-artwork.js';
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
    for(const key of ['COMPLEX_CLUSTER','ROCKFALL_RECEIVING','EXPOSED_BEDROCK','UNCLASSIFIED','MACHINE_CLIFF'] as const)
      expect(placeArtworkPresentation[key].role).toBe('OPPORTUNITY');
    // Search areas show what they search for, whatever made them: never an opportunity's terrain type.
    expect(placeArtwork({kind:'SEARCH_AREA',prospect:{origin:'IMPORTED'}})).toBe('BOULDER_SEARCH_AREA');
    expect(placeArtwork({kind:'SEARCH_AREA',prospect:{origin:'CANDIDATE',areaType:'EXPOSED_BEDROCK'}})).toBe('BOULDER_SEARCH_AREA');
    expect(placeArtwork({kind:'SEARCH_AREA',prospect:{origin:'MANUAL',target:'CLIFFS'}})).toBe('CLIFF_SEARCH_AREA');
    expect(placeArtworkPresentation.BOULDER_SEARCH_AREA.role).toBe('SEARCH');expect(placeArtworkPresentation.CLIFF_SEARCH_AREA.role).toBe('SEARCH');
  });
  it('uses the same hierarchy symbols in the list and the map with or without a mix',()=>{
    for(const kind of ['REGION','AREA','SECTOR'] as const){
      for(const mix of [undefined,{BOULDERING:1,SPORT:1,TRAD:0,UNKNOWN:0}]){
        const html=renderToStaticMarkup(<ObjectIcon kind={kind} mix={mix}/>);
        expect(html).toContain(hierarchyArt[kind].background);
        for(const [color,path] of hierarchyArt[kind].layers){
          expect(html).toContain(color);
          expect(html).toContain(path);
        }
      }
    }
  });
  it('keeps the original initial and places development outside the lower left',()=>{
    for(const kind of ['REGION','AREA','SECTOR'] as const){
      const html=renderToStaticMarkup(<PlaceSymbol kind={kind} lifecycle="DEVELOPMENT_ADVANCED"/>);
      expect(html).not.toContain('transform=');
      expect(html).toContain('cx="-2" cy="42"');
      expect(renderToStaticMarkup(<PlaceSymbol kind={kind} lifecycle="DEVELOPMENT_ADVANCED" badge={false}/>)).not.toContain('<text');
    }
  });
  it('keeps three bolted holds on the shared gym wall',()=>{
    expect(wallLayers.filter(([color])=>color==='#103447')).toHaveLength(3);
  });
  it('keeps object, generic, and unclassified lead artwork distinct at every size',()=>{
    expect(leadKey()).toBe('LEAD');
    expect(leadKey('BOULDER','UNCLASSIFIED')).toBe('UNCLASSIFIED');
    expect(candidateArtwork({candidateKind:'SCOUTING_AREA'})).toBe('UNCLASSIFIED');
    expect(footprintAt(15,true)).toBeCloseTo(39.6);
    expect(new Set(leadKeys.map(leadSvg)).size).toBe(leadKeys.length);
    for(const key of leadKeys){
      if(key==='MACHINE_CLIFF'){
        const cliff=placeArtworkPresentation.CLIFF;
        expect(leadSvg(key)).toBe(cliffSvg);
        expect(placeArtworkPresentation[key].url).toBe(cliff.url);
        for(const html of [renderToStaticMarkup(<ObjectIcon kind="LEAD" target="CLIFF"/>),renderToStaticMarkup(<DiscoveryGroupSymbol family="OPPORTUNITY" artwork={key}/>)]) {
          expect(html).toContain(cliff.url);
          expect(html).toContain(placeArtworkPresentation[key].ring);
        }
        continue;
      }
      const shape=leadArt[key].outline;
      expect(renderToStaticMarkup(<ObjectIcon kind="LEAD" artwork={key}/>)).toContain(shape);
      expect(renderToStaticMarkup(<DiscoveryGroupSymbol family="OPPORTUNITY" artwork={key}/>)).toContain(shape);
      expect(leadSvg(key)).toContain(shape);
    }
  });
  it('uses the current members for a uniform or mixed lead group, including the sprite key',()=>{
    const faces=new Map([['a','MACHINE_CLIFF'],['b','MACHINE_CLIFF'],['c','UNCLASSIFIED']] as const);
    const one=leadGroupKey(['a','b'],faces);
    expect(one).toBe('MACHINE_CLIFF');
    for(const ids of [[],['a','c'],['a','unknown']])expect(leadGroupKey(ids,faces)).toBe('LEAD');
    const id=discoveryGroupImageId('OPPORTUNITY',2,true,one);
    expect(id).not.toBe(discoveryGroupImageId('OPPORTUNITY',2,true));
    expect(parseDiscoveryGroupImageId(id)).toEqual({family:'OPPORTUNITY',label:'2',selected:true,artwork:one});
    expect(groupImageFactory(id)).toBeTypeOf('function');
    expect(parseDiscoveryGroupImageId(id.replace('OPPORTUNITY','SEARCH_AREA'))).toBeUndefined();
    expect(parseDiscoveryGroupImageId(id.replace(one,'BOULDER'))).toBeUndefined();
  });
  it('marks each single and group once, without marking places or searches',()=>{
    for(const key of leadKeys){
      for(const html of [renderToStaticMarkup(<ObjectIcon kind="LEAD" artwork={key}/>),renderToStaticMarkup(<DiscoveryGroupSymbol family="OPPORTUNITY" artwork={key}/>)]) {
        expect(html.match(/data-badge="lead"/g)).toHaveLength(1);
        expect(html.split(leadArt.LEAD.outline)).toHaveLength(2);
        expect(html.includes('translate(-2 -2)')).toBe(key!=='LEAD');
      }
    }
    for(const key of ['BOULDER','CLIFF','CLIMBING_FACILITY','BOULDER_SEARCH_AREA','CLIFF_SEARCH_AREA'] as const)
      expect(renderToStaticMarkup(<PlaceArtworkSymbol artwork={key}/>)).not.toContain('data-badge="lead"');
    expect(renderToStaticMarkup(<DiscoveryGroupSymbol family="SEARCH_AREA"/>)).not.toContain('data-badge="lead"');
  });
  it('distinguishes all six lead targets and preserves review marks without discipline rings',()=>{
    const targets=['MACHINE_BOULDER','MACHINE_CLIFF','COMPLEX_CLUSTER','ROCKFALL_RECEIVING','EXPOSED_BEDROCK','UNCLASSIFIED'] as const;
    expect(new Set(targets.map(leadSvg)).size).toBe(targets.length);
    for(const key of targets){
      const html=renderToStaticMarkup(<ObjectIcon kind="LEAD" target={key==='MACHINE_BOULDER'?'BOULDER':key==='MACHINE_CLIFF'?'CLIFF':null} areaType={key.startsWith('MACHINE_')?null:key} busted mix={{BOULDERING:1,SPORT:0,TRAD:0,UNKNOWN:0}}/>);
      expect(html).toContain('data-artwork="'+key+'"');
      expect(html.match(/data-badge="lead"/g)).toHaveLength(1);
      expect(html).toContain('data-busted-strike="true"');
      expect(html).not.toContain('data-mix=');
    }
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
    const opportunity=renderToStaticMarkup(<PlaceArtworkSymbol artwork="MACHINE_BOULDER"/>);
    expect(opportunity).toContain('data-role="OPPORTUNITY"');expect(opportunity).toContain('data-badge="lead"');
    expect(opportunity).not.toContain('>?</text>');
    const reviewed=renderToStaticMarkup(<PlaceArtworkSymbol artwork="MACHINE_BOULDER" badge={{glyph:'✓',color:'green',ink:'white'}}/>);
    expect(reviewed).toContain('cx="-2" cy="42"');
    expect(reviewed).toContain('data-badge="lead"');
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
  it('draws a search-area group as a plain magnifying glass and an opportunity count with the shared question mark',()=>{
    const search=renderToStaticMarkup(<DiscoveryGroupSymbol family="SEARCH_AREA" label="5"/>);
    expect(search).toContain('data-family="SEARCH_AREA"');expect(search).toContain('>5</text>');
    // Neutral: no boulder or cliff artwork in the glass, and no badge.
    expect(search).not.toContain('<image');expect(search).not.toContain('>?</text>');
    const opportunities=renderToStaticMarkup(<DiscoveryGroupSymbol family="OPPORTUNITY" label="86"/>);
    expect(opportunities).toContain('>86</text>');expect(opportunities).not.toContain('>?</text>');
    expect(opportunities).toContain(leadArt.LEAD.outline);
  });
  it('shows the physical rock inside the discipline ring regardless of style',()=>{
    for(const style of ['SPORT','TRAD','MIXED']){
      const html=renderToStaticMarkup(<ObjectIcon kind="CLIFF" protectionStyle={style} mix={{BOULDERING:0,SPORT:1,TRAD:1,UNKNOWN:0}}/>);
      expect(html).toContain('data-artwork="CLIFF"');
      expect(html).not.toContain('data-discipline-icon');
      expect(placeArtwork({kind:'CLIFF',protectionStyle:style})).toBe('CLIFF');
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
      const box=kind==='BOULDER'?rockFace.boulder:rockFace.disc;
      const mixed=renderToStaticMarkup(<ObjectIcon kind={kind} mix={{BOULDERING:1,SPORT:1,TRAD:1,UNKNOWN:1}}/>);
      expect(mixed).toContain('data-mix="6/6/6/6"');
      expect(mixed).toContain('width="'+box.width+'" height="'+box.height+'"');
      expect(mixed).not.toContain('stroke-width="1.8"');
      expect(renderToStaticMarkup(<ObjectIcon kind={kind}/>)).not.toContain('data-mix');
    }
  });
  it('keeps gear off places with or without a mix, including older sprite keys',()=>{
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
        expect(detailedImageId(artwork,'DEVELOPMENT_ADVANCED',15,false,value)).toContain(':'+kind+':');
      const panel=renderToStaticMarkup(<ObjectIcon context="heading" kind={kind} artwork={artwork} mix={mix}/>);
      expect(panel).toContain('data-artwork="'+kind+'"');
      expect(panel).not.toContain('data-discipline-icon');
      expect(panel).toContain('data-mix=');
    }
  });
  it('renders disciplines independently of any place and never guesses missing data',()=>{
    for(const discipline of ['BOULDERING','SPORT','TRAD','MIXED'] as const){
      const icon=renderToStaticMarkup(<DisciplineIcon discipline={discipline}/>);
      expect(icon).toContain('data-discipline-icon="'+discipline+'"');
      expect(icon).not.toContain('data-artwork');
      expect(icon).not.toContain('data-rock-icon');
    }
    expect(renderToStaticMarkup(<DisciplineIcon discipline="UNKNOWN"/>)).toBe('');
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
