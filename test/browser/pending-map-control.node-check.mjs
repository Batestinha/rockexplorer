import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pendingMapControl} from './pending-map-control.mjs';

const control={host:'known-rock',cliff:'unlocated-cliff',route:'unlocated-route',point:[-9.09,38.44]};
const pin=(id,coordinates=control.point)=>({type:'Feature',properties:{id},geometry:{type:'Point',coordinates}});
function mounted({width=390,height=844,projected={x:195,y:210},features=[],missing=false}={}){
  return {getCanvas:()=>({clientWidth:width,clientHeight:height}),project:()=>projected,
    getSource:()=>missing?undefined:{getData:async()=>({type:'FeatureCollection',features})}};
}
test('mobile off-camera known point and empty source are never positive witnesses',async()=>{
  const outside=await pendingMapControl(mounted({projected:{x:754,y:210},features:[pin(control.host)]}),control);
  assert.equal(outside.pointInViewport,false);
  assert.equal(outside.exactKnownPoint,true);
  assert.equal(outside.verified,false);
  const empty=await pendingMapControl(mounted(),control);
  assert.equal(empty.pointInViewport,true);
  assert.equal(empty.verified,false);
  assert.equal((await pendingMapControl(mounted({missing:true}),control)).verified,false);
});
test('requires the same actual known coordinate and never allows invented cliff or route',async()=>{
  assert.equal((await pendingMapControl(mounted({features:[pin(control.host)]}),control)).verified,true);
  assert.equal((await pendingMapControl(mounted({features:[pin(control.host,[-9.091,38.44])]}),control)).verified,false);
  assert.equal((await pendingMapControl(mounted({features:[pin(control.host),pin(control.host)]}),control)).verified,false);
  for(const id of [control.cliff,control.route]){
    const reading=await pendingMapControl(mounted({features:[pin(control.host),pin(id)]}),control);
    assert.deepEqual(reading.forbidden,[id]);assert.equal(reading.verified,false);
  }
});
