import {expect,it} from 'vitest';
import {characteristicLabel} from '../src/CharacteristicTags.js';
it('renders measured values and zero tide limits without losing their meaning',()=>{
 expect(characteristicLabel({key:'LANDING',value:{stars:2}})).toContain('★★');
 expect(characteristicLabel({key:'HIGHBALL',value:{heightMetres:6}})).toBe('Highball · 6 m');
 expect(characteristicLabel({key:'TIDE_DEPENDENT',value:{maximumUsableHeightMetres:0,referenceStation:'Cascais'}})).toBe('Tide ≤ 0 m · Cascais · chart datum');
 expect(characteristicLabel({key:'APPROACH_DISTANCE',value:{stars:1,distanceMetres:375}})).toContain('375 m');
});
