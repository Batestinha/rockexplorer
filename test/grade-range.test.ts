import {describe,it,expect} from 'vitest';
import {gradeLower,gradeRank,gradeRange} from '../src/climbing/grade-normalize.js';
describe('grade ranges (user 2026-11-10)',()=>{
  it('makes the source alternatives one Font range, low to high',()=>{
    expect(gradeRange(['III','IV'])).toBe('3/4');
    expect(gradeRange(['IV','III'])).toBe('3/4');
    expect(gradeRange(['6a','6c','6b'])).toBe('6A/6C');
    expect(gradeRange(['V4','V4'])).toBe('6B');
  });
  it('refuses alternatives it cannot order: never a guess',()=>{
    expect(gradeRange(['A1','A2'])).toBeUndefined();
    expect(gradeRange(['6a','A0'])).toBeUndefined();
    expect(gradeRange([])).toBeUndefined();
  });
  it('orders by the lower grade of a range',()=>{
    expect(gradeLower('3/4')).toBe('3');expect(gradeLower('7C/8A')).toBe('7C');expect(gradeLower('6A CS')).toBe('6A');
    expect(gradeRank('3/4')).toBe(gradeRank('3'));
    expect(gradeRank('4-')!).toBeLessThan(gradeRank('4')!);expect(gradeRank('4+')!).toBeLessThan(gradeRank('5')!);
    expect(gradeRank('6A+')!).toBeLessThan(gradeRank('6B')!);expect(gradeRank('A1')).toBeUndefined();
  });
});
describe('project grade (user 2026-11-10)',()=>{
  it('reads every printed project marker as the one grade Proj, shown bare',async()=>{
    const {normalizeGrade,isProjectGrade}=await import('../src/climbing/grade-normalize.js');
    const {shownGrade}=await import('../src/climbing/explorer.js');
    for(const value of ['Proj.','Proj','proj','Projecto','Projeto','Project'])
      expect(normalizeGrade({system:'UNSPECIFIED',value})).toEqual({system:'UNSPECIFIED',value:'Proj'});
    expect(normalizeGrade({system:'Font',value:'Proj.'})).toEqual({system:'UNSPECIFIED',value:'Proj'});
    expect(shownGrade(normalizeGrade({system:'UNSPECIFIED',value:'Proj.'}))).toBe('Proj');
    expect(isProjectGrade('Proj')).toBe(true);expect(isProjectGrade('6A')).toBe(false);expect(isProjectGrade('Projection')).toBe(false);
    // Still idempotent and leaves real grades alone.
    expect(normalizeGrade({system:'UNSPECIFIED',value:'6a'})).toEqual({system:'Font',value:'6A'});
  });
});
