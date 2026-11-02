import {renderToStaticMarkup} from 'react-dom/server';
import {describe,it,expect} from 'vitest';
import {MapLegend,type ExplorerLegendContent} from '../src/MapLegend.js';
const content:ExplorerLegendContent={approaches:false,osmTrails:false,rockdevTrails:false,roads:true,viaFerratas:false,officialRoutes:false,outdoor:true,pois:true,rasters:[]};
const legend=(change:Partial<ExplorerLegendContent>={})=>renderToStaticMarkup(<MapLegend open onOpenChange={()=>{}} content={{...content,...change}}/>);
describe('map legend',()=>{
 it('explains roads and no longer has a points of interest section',()=>{
  const html=legend();
  for(const label of ['Roads','Motorway','Main road','Secondary road','Local road or street','Edge: unpaved'])expect(html).toContain(label);
  expect(html).not.toContain('Points of interest');
 });
 it('shows surface edges only on the outdoor map, and no road key when roads are off',()=>{
  expect(legend({outdoor:false})).not.toContain('Edge: paved');
  expect(legend({roads:false})).not.toContain('Motorway');
 });
});
