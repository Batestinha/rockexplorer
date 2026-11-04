import {describe,expect,it,vi} from 'vitest';
import {routeToolActions} from '../src/useRouteTool.js';
describe('route tool context actions',()=>{
  it('offers a route from and to the coordinate, disabled with a reason when navigation is unavailable',()=>{
    const routeFrom=vi.fn(),routeTo=vi.fn(),t=(key:string)=>'pt:'+key;
    const actions=routeToolActions([-9.1,38.4],true,t,routeFrom,routeTo);
    expect(actions.map(a=>[a.label,a.disabled])).toEqual([['pt:Route from here',false],['pt:Route to here',false]]);
    actions[0]!.run();actions[1]!.run();
    expect(routeFrom).toHaveBeenCalledWith([-9.1,38.4]);expect(routeTo).toHaveBeenCalledWith([-9.1,38.4]);
    expect(routeToolActions([0,0],false,t,routeFrom,routeTo).map(a=>[a.disabled,a.reason])).toEqual([[true,'pt:Navigation is unavailable'],[true,'pt:Navigation is unavailable']]);
  });
});
