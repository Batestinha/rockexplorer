import {describe,it,expect} from 'vitest';
import {SelectionCameraIntent} from '../src/map/camera-intent.js';
describe('selection camera ownership',()=>{
  it('allows a deliberate repeat click while ignoring later data for the same action',()=>{
    const camera=new SelectionCameraIntent();camera.select('sector',1);expect(camera.consume('sector')).toBe(true);
    camera.select('sector',2);expect(camera.consume('sector')).toBe(true);
    camera.select('sector',2);expect(camera.consume('sector')).toBe(false);
    camera.select('sector',3);camera.cancel();camera.select('sector',3);expect(camera.consume('sector')).toBe(false);
  });
  it('moves once when data arrives, without moving again on enrichment or resize',()=>{
    const camera=new SelectionCameraIntent();
    camera.select('sector');expect(camera.consume('sector')).toBe(true);
    camera.select('sector');expect(camera.consume('sector')).toBe(false);
  });
  it('lets a user gesture cancel an outstanding detail response',()=>{
    const camera=new SelectionCameraIntent();camera.select('pending');camera.cancel();
    camera.select('pending');expect(camera.consume('pending')).toBe(false);
  });
  it('ignores a previous selection after a newer click, and allows revisiting it',()=>{
    const camera=new SelectionCameraIntent();camera.select('first');camera.select('second');
    expect(camera.consume('first')).toBe(false);expect(camera.consume('second')).toBe(true);
    camera.select('first');expect(camera.consume('first')).toBe(true);
  });
  it('dismissing the panel cancels a pending move and a later selection can reopen',()=>{
    const camera=new SelectionCameraIntent();camera.select('place');camera.select(null);
    expect(camera.consume('place')).toBe(false);camera.select('place');expect(camera.consume('place')).toBe(true);
  });
});
