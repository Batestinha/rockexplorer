import {describe,expect,it,vi} from 'vitest';
import {deviceWrappingKey,generateOfflineKey,offlineKeyMode,offlineKeyNeedsPin,openOfflineKey,rewrapOfflineKey,unwrapOfflineKey,wrapOfflineKey,type DeviceKeyStore,type WrappedOfflineKey} from '../src/map/offline-key.js';
function memoryStore():DeviceKeyStore&{adds:number}{let key:CryptoKey|undefined;return {adds:0,get:async()=>key,add:async k=>{(store as {adds:number}).adds++;key=key??k;}};}
let store=memoryStore();
const roundTrip=async(key:CryptoKey)=>{const iv=crypto.getRandomValues(new Uint8Array(12)),data=new TextEncoder().encode('saved map');const c=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,data);return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv},key,c));};
describe('offline store key policy',()=>{
  it('opens a device-protected key without a PIN, and the device key is generated once',async()=>{
    store=memoryStore();const key=await generateOfflineKey();
    const wrapped=await wrapOfflineKey(key,{device:await deviceWrappingKey(store)});
    expect(offlineKeyMode(wrapped)).toBe('DEVICE');expect(offlineKeyNeedsPin(wrapped)).toBe(false);
    const opened=await openOfflineKey(wrapped,{deviceStore:store,rewrap:vi.fn()});
    expect(opened.mode).toBe('DEVICE');expect(opened.key.extractable).toBe(false);expect(await roundTrip(opened.key)).toBe('saved map');
    await deviceWrappingKey(store);expect(store.adds).toBe(1);
    await expect(openOfflineKey(wrapped,{deviceStore:memoryStore(),rewrap:vi.fn()})).rejects.toThrow();
  });
  it('protects with a chosen PIN, rejects a wrong one and keeps the PIN choice',async()=>{
    store=memoryStore();const key=await generateOfflineKey(),wrapped=await wrapOfflineKey(key,{pin:'123456'});
    expect(offlineKeyNeedsPin(wrapped)).toBe(true);
    const rewrap=vi.fn();const opened=await openOfflineKey(wrapped,{deviceStore:store,pin:'123456',rewrap});
    expect(opened.mode).toBe('PIN');expect(rewrap).not.toHaveBeenCalled();expect(await roundTrip(opened.key)).toBe('saved map');
    await expect(openOfflineKey(wrapped,{deviceStore:store,pin:'654321',rewrap})).rejects.toThrow();
    await expect(openOfflineKey(wrapped,{deviceStore:store,rewrap})).rejects.toThrow(/needs its PIN/);
    await expect(wrapOfflineKey(key,{pin:'12'})).rejects.toThrow(/6 to 12 digits/);
  });
  it('converts a PIN record from before the device key on its next unlock, and can require or drop a PIN later',async()=>{
    store=memoryStore();const key=await generateOfflineKey();
    const legacy:WrappedOfflineKey={...await wrapOfflineKey(key,{pin:'112233'}),pinChosen:undefined,mode:undefined};
    expect(offlineKeyMode(legacy)).toBe('PIN');
    let saved:WrappedOfflineKey|undefined;const opened=await openOfflineKey(legacy,{deviceStore:store,pin:'112233',rewrap:async next=>{saved=next;}});
    expect(opened.mode).toBe('DEVICE');expect(saved?.mode).toBe('DEVICE');expect(await roundTrip(opened.key)).toBe('saved map');
    const again=await openOfflineKey(saved!,{deviceStore:store,rewrap:vi.fn()});expect(await roundTrip(again.key)).toBe('saved map');
    const withPin=await rewrapOfflineKey(saved!,{deviceStore:store,to:{pin:'998877'}});expect(withPin.pinChosen).toBe(true);
    expect(await roundTrip(await unwrapOfflineKey(withPin,{pin:'998877'}))).toBe('saved map');
    const back=await rewrapOfflineKey(withPin,{deviceStore:store,currentPin:'998877',to:{device:true}});expect(back.mode).toBe('DEVICE');
    await expect(rewrapOfflineKey(withPin,{deviceStore:store,currentPin:'000000',to:{device:true}})).rejects.toThrow();
  },20_000); // Several PIN key derivations: CPU-bound, and slower than 5 s when the whole suite runs in parallel.
});
