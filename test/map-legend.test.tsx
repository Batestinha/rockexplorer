import {renderToStaticMarkup} from 'react-dom/server';
import {describe,it,expect} from 'vitest';
import {MapLegend,type ExplorerLegendContent} from '../src/MapLegend.js';
import {MapLayers} from '../src/MapLayers.js';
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
 it('builds nothing while closed',()=>{
  expect(renderToStaticMarkup(<MapLegend open={false} onOpenChange={()=>{}} content={content}/>)).not.toContain('Motorway');
 });
 it('renders only the credits of closed layers',()=>{
  let built=0;const Control=()=>{built++;return <input/>;};
  const controls={open:false,onOpenChange(){},view:null,rasters:<Control/>,datasets:<Control/>,credits:<i>credit</i>} as never;
  const closed=renderToStaticMarkup(<MapLayers controls={controls}/>);
  expect(built).toBe(0);expect(closed).toContain('credit');expect(closed).not.toContain('<input');
  const open=renderToStaticMarkup(<MapLayers controls={{...(controls as object),open:true} as never}/>);
  expect(built).toBe(2);expect(open).toContain('credit');
 });
});
