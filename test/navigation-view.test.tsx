import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it,vi} from 'vitest';
import {NavigationView} from '../src/NavigationView.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import type {NavigationState} from '../src/map/navigation-controller.js';
import type {useExplorerNavigation} from '../src/map/use-explorer-navigation.js';
const navigation=(state:NavigationState)=>({state,controller:{overview:vi.fn(),follow:vi.fn(),setVoice:vi.fn(),stop:vi.fn()}} as unknown as ReturnType<typeof useExplorerNavigation>);
const route={geometry:[],bbox:{sw:{lng:0,lat:0},ne:{lng:1,lat:1}}} as unknown as NonNullable<NavigationState['route']>;
const guiding:NavigationState={phase:'NAVIGATING',pending:false,follow:true,route,position:[-9.1,38.4],snappedPosition:[-9.1,38.4],horizontalAccuracy:5,locationStatus:'TRACKING',
  progress:{distanceToNextManeuver:426,distanceRemaining:1600,durationRemaining:1140},maneuver:{type:'turn',modifier:'left',text:'Rua Círio da Arrábida'},then:{type:'end of road',modifier:'right',text:'Rua Serra-Mãe'},secondary:'EN 379-1',voice:true};
const render=(state:NavigationState,locale='en-GB')=>renderToStaticMarkup(<ExplorerProvider t={k=>k} locale={locale}><NavigationView navigation={navigation(state)} immersive/></ExplorerProvider>);
describe('turn-by-turn view',()=>{
  it('shows the next maneuver, what follows it, progress and the actions',()=>{
    const html=render(guiding);
    for(const text of ['426 m','Rua Círio da Arrábida','EN 379-1','Then','Rua Serra-Mãe','1.6 km','19 min','Arrival','Overview','Spoken instructions','Stop navigation'])expect(html).toContain(text);
    expect(html).toContain('data-navigation-inset="top"');expect(html).toContain('data-navigation-inset="bottom"');expect(html).toContain('data-immersive="true"');
    expect(html).not.toContain('Recenter');
  });
  it('offers Recenter after a pan, explains approximate and waiting fixes, and renders nothing outside guidance',()=>{
    expect(render({...guiding,follow:false})).toContain('Recenter');
    const approximate=render({...guiding,locationStatus:'APPROXIMATE',horizontalAccuracy:140,progress:undefined,error:'Location accuracy is low; waiting before advancing guidance'});
    expect(approximate).toContain('Showing your approximate location');expect(approximate).toContain('about 140 m');expect(approximate).toContain('open sky');
    expect(render({...guiding,locationStatus:'WAITING'})).toContain('Waiting for a fresh location');
    expect(render({phase:'PREVIEW',pending:false,follow:false,route})).toBe('');
    expect(render({phase:'IDLE',pending:false,follow:false})).toBe('');
  });
  it('turns into an arrival card in Portuguese',()=>{
    const html=render({...guiding,phase:'ARRIVED',follow:false},'pt-PT');
    expect(html).toContain('Chegou ao destino');expect(html).toContain('Concluir');expect(html).not.toContain('Vista geral');
  });
});
