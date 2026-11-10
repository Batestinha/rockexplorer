import {describe,it,expect} from 'vitest';
import {backgroundSpeed} from '../src/BackgroundWork.js';
import {portuguese} from '../src/portuguese.js';

const work=(state:'interactive'|'idle'|'unknown',backgroundCpuQuotaPercent:number|null,running:number)=>
  ({interactive:{state,since:null,backgroundCpuQuotaPercent},counts:{running,waiting:0,attention:0}});

describe('background work speed in the header chip',()=>{
  it('says held back only while the host actually caps the background lane',()=>{
    expect(backgroundSpeed(work('interactive',100,2))).toBe('held');
    // Since 2026-11-10 presence alone does not slow anything down: someone browsing is not "held back".
    expect(backgroundSpeed(work('interactive',null,2))).toBe('full');
    expect(backgroundSpeed(work('idle',null,3))).toBe('full');
  });
  it('says nothing about speed with no work running or an unreadable guard',()=>{
    expect(backgroundSpeed(work('interactive',null,0))).toBeNull();
    expect(backgroundSpeed(work('unknown',null,4))).toBeNull();
    expect(backgroundSpeed(work('idle',100,0))).toBe('held');
  });
  it('has both labels in Portuguese',()=>{
    expect(portuguese['Held back so the apps stay responsive']).toBe('Contido para as aplicações responderem');
    expect(portuguese['Running at full speed']).toBe('A correr à velocidade máxima');
    expect(portuguese['Held back while the apps are in use']).toBeUndefined();
  });
});
