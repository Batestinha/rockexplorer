import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {RopedDetails} from '../src/RopedDetails.js';
import {RopedSymbol} from '../src/RopedSymbol.js';
import {emptyRopedClimb} from '../src/climbing/roped-model.js';
import {ropedArtwork,ropedArtworkSvg} from '../src/map/roped-artwork.js';
import {placeArtworkKeys,placeArtworkPresentation} from '../src/map/place-artwork.js';
import {protectionGearSvg} from '../src/map/protection-gear.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';

describe('recorded protection artwork',()=>{
  it.each([['en-GB','Traditional'],['pt-PT','Clássica']])('names traditional protection in %s', (locale,label)=>{
    const item={id:'route',kind:'ROUTE',name:'Route',details:{roped:{...emptyRopedClimb(),protectionStyle:'TRAD'}}};
    const html=renderToStaticMarkup(<ExplorerProvider locale={locale} t={key=>key}><RopedDetails item={item}/></ExplorerProvider>);
    expect(html).toContain(label);expect(html).not.toContain('Tradicional');expect(html).not.toContain('>Trad<');
  });
  it.each([['SPORT','SPORT_ROUTE'],['TRAD','TRAD_ROUTE'],['MIXED','MIXED_ROUTE'],['UNKNOWN','CLIFF'],[undefined,'CLIFF'],['bolts','CLIFF']] as const)(
    'presents %s without guessing missing protection', (style,key)=>{
      expect(ropedArtwork(style)).toBe(key);
      expect(renderToStaticMarkup(<RopedSymbol protectionStyle={style}/>)).toContain(`data-artwork="${key}"`);
      expect(placeArtworkKeys).toContain(key);
      expect(placeArtworkPresentation[key].role).toBe('PLACE');
    });
  it('keeps the original cliff separate from vector protection badges',()=>{
    for(const svg of Object.values(ropedArtworkSvg)){
      expect(svg).toBe(ropedArtworkSvg.CLIFF);
      expect(svg).not.toMatch(/<image|<script|<\?xml|cliff-backdrop/u);
      expect(svg).toContain('Simplified cliff landscape');
    }
    for(const [key,svg] of Object.entries(protectionGearSvg)){
      expect(svg).not.toMatch(/<image|<script|<\?xml/u);
      const ids=[...svg.matchAll(/\sid="([^"]+)"/gu)].map(m=>m[1]);
      expect(new Set(ids).size).toBe(ids.length);
      expect(svg.includes('Vectorized red double carabiner')).toBe(key==='SPORT'||key==='MIXED'||key==='BOULDER_ROPED');
      expect(svg.includes('Purple spring-loaded camming device')).toBe(key==='TRAD'||key==='MIXED');
    }
    expect(renderToStaticMarkup(<RopedSymbol protectionStyle="MIXED"/>)).toContain('data-protection-gear="MIXED"');
    expect(renderToStaticMarkup(<RopedSymbol/>)).not.toContain('data-protection-gear');
  });
  it('keeps the text and icon together and uses each pitch\'s own recorded style',()=>{
    const item={id:'route',kind:'ROUTE',name:'Two pitches',details:{roped:{...emptyRopedClimb(),protectionStyle:'SPORT'},
      route:{schemaVersion:1,pitchIds:['pitch'],pitchSequenceComplete:true,statedPitchCount:1,variantOfId:null,belays:[],startDirections:'',startSegmentIds:[],descents:[]}}};
    const related=[{id:'pitch',kind:'PITCH',name:'Gear pitch',details:{roped:{...emptyRopedClimb(),protectionStyle:'TRAD'}}}];
    const html=renderToStaticMarkup(<RopedDetails item={item} related={related}/>);
    expect(html).toContain('data-artwork="SPORT_ROUTE"');expect(html).toContain('Sport');
    expect(html).toContain('data-artwork="TRAD_ROUTE"');expect(html).toContain('Gear pitch');
    const unnamed=renderToStaticMarkup(<RopedDetails item={item} related={[{...related[0]!,name:''}]} onSelect={()=>{}}/>);
    expect(unnamed).toMatch(/<button[^>]*>\s*<span>Pitch 1<\/span>\s*<\/button>/u);
    expect(renderToStaticMarkup(<RopedDetails item={{...item,details:{roped:{...emptyRopedClimb()}}}}/>)).toContain('Not recorded');
  });
});
