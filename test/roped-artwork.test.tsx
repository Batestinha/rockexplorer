import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {RopedDetails} from '../src/RopedDetails.js';
import {RopedSymbol} from '../src/RopedSymbol.js';
import {emptyRopedClimb} from '../src/climbing/roped-model.js';
import {ropedArtwork,ropedArtworkSvg} from '../src/map/roped-artwork.js';
import {placeArtworkKeys,placeArtworkPresentation} from '../src/map/place-artwork.js';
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
      expect(placeArtworkPresentation[key].magnifier).toBe(false);
    });
  it('keeps cliff and gear vectors in order without raster or external dependencies',()=>{
    for(const [key,svg] of Object.entries(ropedArtworkSvg)){
      expect(svg).not.toMatch(/<image|<script|<\?xml/u);
      const ids=[...svg.matchAll(/\sid="([^"]+)"/gu)].map(m=>m[1]);
      expect(new Set(ids).size).toBe(ids.length);
      expect(svg).toContain('Simplified cliff landscape');
      const draw=svg.indexOf('Vectorized red double carabiner'),cam=svg.indexOf('Purple spring-loaded camming device');
      expect(draw>0).toBe(key==='SPORT_ROUTE'||key==='MIXED_ROUTE');
      expect(cam>0).toBe(key==='TRAD_ROUTE'||key==='MIXED_ROUTE');
      if(draw>0)expect(draw).toBeGreaterThan(svg.indexOf('Simplified cliff landscape'));
      if(cam>0)expect(cam).toBeGreaterThan(svg.indexOf('Simplified cliff landscape'));
    }
  });
  it('keeps the text and icon together and uses each pitch\'s own recorded style',()=>{
    const item={id:'route',kind:'ROUTE',name:'Two pitches',details:{roped:{...emptyRopedClimb(),protectionStyle:'SPORT'},
      route:{schemaVersion:1,pitchIds:['pitch'],pitchSequenceComplete:true,statedPitchCount:1,variantOfId:null,belays:[],startDirections:'',startSegmentIds:[],descents:[]}}};
    const related=[{id:'pitch',kind:'PITCH',name:'Gear pitch',details:{roped:{...emptyRopedClimb(),protectionStyle:'TRAD'}}}];
    const html=renderToStaticMarkup(<RopedDetails item={item} related={related}/>);
    expect(html).toContain('data-artwork="SPORT_ROUTE"');expect(html).toContain('Sport');
    expect(html).toContain('data-artwork="TRAD_ROUTE"');expect(html).toContain('Gear pitch');
    expect(renderToStaticMarkup(<RopedDetails item={{...item,details:{roped:{...emptyRopedClimb()}}}}/>)).toContain('Not recorded');
  });
});
