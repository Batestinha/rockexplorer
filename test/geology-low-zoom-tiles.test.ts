import {expect,it} from 'vitest';
import {tilesCovering} from '../services/geography-api/src/published-geology-service.js';
it('lists every low-zoom tile over mainland Portugal',()=>{
 const tiles=tilesCovering([-9.6,36.9,-6.1,42.2],8);
 expect(tiles).toContainEqual({z:8,x:122,y:97});expect(tiles.length).toBe(3*6);
 expect(new Set(tiles.map(t=>`${t.x}/${t.y}`)).size).toBe(tiles.length);
 expect(tilesCovering([-9.6,36.9,-6.1,42.2],9).length).toBeGreaterThan(tiles.length);
});
