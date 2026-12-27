import {renderToStaticMarkup} from 'react-dom/server';
import {expect, it, vi} from 'vitest';
import {discoveryLegendGroups} from '../src/legend-content.js';
import {mapMarkerKinds} from '../src/map/presentation-registry.js';

// Change only the source artwork. Neither the map nor the legend gets a fixture-specific list.
vi.mock('../src/map/place-artwork.js',async importOriginal=>{
  const original=await importOriginal<typeof import('../src/map/place-artwork.js')>();
  const {CLIFF_SEARCH_AREA, ...retained}=original.artworkDefinitions;
  const artworkDefinitions={
    ...retained,
    BOULDER_SEARCH_AREA:{...retained.BOULDER_SEARCH_AREA,label:'Renamed search'},
    TEST_SEARCH:{...CLIFF_SEARCH_AREA,label:'New search',url:'/fixture-lens.svg'},
  };
  return {...original,artworkDefinitions,placeArtworkPresentation:artworkDefinitions};
});

it('updates the sprite keys and rendered legend when a definition changes',()=>{
  const html=renderToStaticMarkup(<>{discoveryLegendGroups().map(group=><div key={group.key}>{group.body}</div>)}</>);
  expect(mapMarkerKinds).toContain('TEST_SEARCH');
  expect(mapMarkerKinds).not.toContain('CLIFF_SEARCH_AREA');
  expect(html).toContain('data-artwork="TEST_SEARCH"');
  expect(html).toContain('/fixture-lens.svg');
  expect(html).toContain('New search');
  expect(html).toContain('Renamed search');
  expect(html).not.toContain('CLIFF_SEARCH_AREA');
});
