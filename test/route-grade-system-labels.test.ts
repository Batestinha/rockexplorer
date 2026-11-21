import {describe,expect,it} from 'vitest';
import {ROUTE_GRADE_SYSTEMS,ROUTE_GRADE_SYSTEM_LABELS,routeGradeSystemLabel} from '../src/climbing/route-grade-table.js';
import {portuguese} from '../src/portuguese.js';

// 2026-11-21 browser check: Diedrito's route panel read "Grau da fonte: FRENCH V+", the grading system's key.
describe('grading system names in the route panel',()=>{
  it('names every route grading system, and passes an unknown one through unchanged',()=>{
    expect(ROUTE_GRADE_SYSTEMS.every(system=>ROUTE_GRADE_SYSTEM_LABELS[system]&&!/^[A-Z_]+$/u.test(ROUTE_GRADE_SYSTEM_LABELS[system])||['YDS','UIAA'].includes(system))).toBe(true);
    expect(routeGradeSystemLabel('FRENCH')).toBe('French');expect(routeGradeSystemLabel('BRITISH_TECH')).toBe('British technical');
    expect(routeGradeSystemLabel('French')).toBe('French');expect(routeGradeSystemLabel('Font')).toBe('Font');
  });
  it('has the core\'s own Portuguese for each name that is not a proper name',()=>{
    const proper=new Set(['YDS','UIAA','Ewbank']);
    expect(Object.values(ROUTE_GRADE_SYSTEM_LABELS).filter(label=>!proper.has(label)&&!portuguese[label])).toEqual([]);
    expect(portuguese[routeGradeSystemLabel('FRENCH')]).toBe('Francês');
  });
});
