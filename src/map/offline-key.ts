/** How an application's offline store key is protected at rest. Both applications
 * follow one policy: a non-extractable key kept by the browser opens the store
 * without a PIN; someone may choose a PIN instead; records from before the
 * device key convert to it on their next PIN unlock, unless the PIN was chosen. */
export const OFFLINE_PIN_PATTERN=/^[0-9]{6,12}$/u;
export const OFFLINE_PIN_ITERATIONS=600_000;
export type OfflineKeyMode='DEVICE'|'PIN';
export type WrappedOfflineKey={mode?:OfflineKeyMode|undefined;pinChosen?:boolean|undefined;salt?:ArrayBuffer|undefined;iv:ArrayBuffer;wrappedKey:ArrayBuffer;iterations?:number|undefined};
/** Where the application keeps the browser's wrapping key (IndexedDB stores CryptoKey objects). */
export interface DeviceKeyStore {get():Promise<CryptoKey|undefined>;add(key:CryptoKey):Promise<void>}
export type OfflineKeyProtection={device:CryptoKey}|{pin:string};
const STORE_KEY={name:'AES-GCM',length:256} as const,USAGES:KeyUsage[]=['encrypt','decrypt'];
export const offlineKeyMode=(wrapped:WrappedOfflineKey|undefined):'NONE'|OfflineKeyMode=>!wrapped?'NONE':wrapped.mode==='DEVICE'?'DEVICE':'PIN';
export const offlineKeyNeedsPin=(wrapped:WrappedOfflineKey|undefined)=>offlineKeyMode(wrapped)==='PIN';

export async function derivePinKey(pin:string,salt:ArrayBuffer,iterations=OFFLINE_PIN_ITERATIONS):Promise<CryptoKey>{
  if(!OFFLINE_PIN_PATTERN.test(pin))throw Error('Use a device PIN with 6 to 12 digits');
  const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations},material,STORE_KEY,false,['wrapKey','unwrapKey']);
}
/** The browser's own wrapping key: generated once, never extractable. Another tab may add it first; whichever record exists wins. */
export async function deviceWrappingKey(store:DeviceKeyStore):Promise<CryptoKey>{
  const existing=await store.get();if(existing)return existing;
  const generated=await crypto.subtle.generateKey(STORE_KEY,false,['wrapKey','unwrapKey']);
  await store.add(generated).catch(()=>undefined);
  return (await store.get())??generated;
}
export async function generateOfflineKey(){return crypto.subtle.generateKey(STORE_KEY,true,USAGES);}
export async function wrapOfflineKey(key:CryptoKey,protection:OfflineKeyProtection):Promise<WrappedOfflineKey>{
  const iv=crypto.getRandomValues(new Uint8Array(12));
  if('device' in protection)return {mode:'DEVICE',iv:iv.buffer,wrappedKey:await crypto.subtle.wrapKey('raw',key,protection.device,{name:'AES-GCM',iv})};
  const salt=crypto.getRandomValues(new Uint8Array(32));
  return {mode:'PIN',pinChosen:true,salt:salt.buffer,iv:iv.buffer,iterations:OFFLINE_PIN_ITERATIONS,wrappedKey:await crypto.subtle.wrapKey('raw',key,await derivePinKey(pin(protection),salt.buffer),{name:'AES-GCM',iv})};
}
const pin=(protection:OfflineKeyProtection)=>'pin' in protection?protection.pin:'';
export async function unwrapOfflineKey(wrapped:WrappedOfflineKey,protection:OfflineKeyProtection,extractable=false):Promise<CryptoKey>{
  const unwrapping='device' in protection?protection.device:await derivePinKey(protection.pin,wrapped.salt??new ArrayBuffer(0),wrapped.iterations??OFFLINE_PIN_ITERATIONS);
  if('pin' in protection&&(!wrapped.salt||!wrapped.iterations))throw Error('This offline store has no PIN');
  return crypto.subtle.unwrapKey('raw',wrapped.wrappedKey,unwrapping,{name:'AES-GCM',iv:wrapped.iv},STORE_KEY,extractable,USAGES);
}
/** Opens a store key by the policy above. `rewrap` persists the converted record of a pre-device-key PIN store. */
export async function openOfflineKey(wrapped:WrappedOfflineKey,input:{deviceStore:DeviceKeyStore;pin?:string|undefined;rewrap:(next:WrappedOfflineKey)=>Promise<void>}):Promise<{key:CryptoKey;mode:OfflineKeyMode}>{
  if(wrapped.mode==='DEVICE')return {key:await unwrapOfflineKey(wrapped,{device:await deviceWrappingKey(input.deviceStore)}),mode:'DEVICE'};
  if(input.pin===undefined)throw Error('This offline store needs its PIN');
  if(wrapped.pinChosen)return {key:await unwrapOfflineKey(wrapped,{pin:input.pin}),mode:'PIN'};
  // A PIN from before the device key: use it this one last time.
  const device=await deviceWrappingKey(input.deviceStore),extractable=await unwrapOfflineKey(wrapped,{pin:input.pin},true);
  const next=await wrapOfflineKey(extractable,{device});await input.rewrap(next);
  return {key:await unwrapOfflineKey(next,{device}),mode:'DEVICE'};
}
/** Changes the protection of an open store: require a PIN, or go back to the device key. */
export async function rewrapOfflineKey(wrapped:WrappedOfflineKey,input:{deviceStore:DeviceKeyStore;currentPin?:string|undefined;to:{pin:string}|{device:true}}):Promise<WrappedOfflineKey>{
  const device=await deviceWrappingKey(input.deviceStore);
  const extractable=wrapped.mode==='DEVICE'?await unwrapOfflineKey(wrapped,{device},true)
    :await unwrapOfflineKey(wrapped,{pin:input.currentPin??''},true);
  return wrapOfflineKey(extractable,'pin' in input.to?{pin:input.to.pin}:{device});
}
