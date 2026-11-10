import {describe,expect,it} from 'vitest';
import {extractPartials,refreshStageResources} from '../lib/dataset-refresh-pipeline.js';

describe('osm-portugal extract stages (11-10 stall)',()=>{
  it('give every stage that reads the whole extract room for it, and leave the light stages small',()=>{
    for(const stage of ['outdoor-display','geographic-extract','geographic-classify'])
      expect(refreshStageResources('osm-portugal',stage).memoryMiB).toBe(1536);
    // Node locations in memory (flex_mem) for the outdoor extract only.
    expect(refreshStageResources('osm-portugal','outdoor-extract').memoryMiB).toBe(3072);
    for(const stage of ['acquire','highways','trails','approaches','geographic-install','native-prepare','navigation-bundle'])
      expect(refreshStageResources('osm-portugal',stage).memoryMiB).toBe(768);
    expect(refreshStageResources('osm-portugal','native-build').memoryMiB).toBe(2048);
    // Other datasets keep their budgets.
    expect(refreshStageResources('protomaps','outdoor-extract').memoryMiB).toBe(768);
    expect(refreshStageResources('geology','tiles').memoryMiB).toBe(1536);
  });
  it('remove the label index an interrupted outdoor extract leaves, so the retry is not refused',()=>{
    expect(extractPartials('/w','outdoor')).toEqual(['/w/outdoor.geojsonseq','/w/outdoor.index','/w/outdoor.geojsonseq.labels.sqlite']);
    expect(extractPartials('/w','geographic')).toEqual(['/w/geographic.geojsonseq','/w/geographic.index']);
  });
});
