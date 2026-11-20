/** One memory budget for the API's serialized-response caches (a2, 2026-11-20, e7's perf items): the editor map pages, the
 * editor workspace and the Rockingest assembly snapshots share it. A count bound alone let 64 pages of up to 30 MB each
 * sit beside a 1 GB heap; this bounds the bytes. Least recently used goes first, across every kind of entry. */
export class ByteBudgetCache{
  private readonly entries=new Map<string,{value:string;bytes:number}>();
  private total=0;
  constructor(readonly maxBytes:number,readonly maxEntryBytes:number=maxBytes){
    if(!Number.isSafeInteger(maxBytes)||maxBytes<=0||!Number.isSafeInteger(maxEntryBytes)||maxEntryBytes<=0||maxEntryBytes>maxBytes)
      throw Error('A cache budget needs positive byte bounds, the entry bound within the total');
  }
  get(key:string):string|undefined{
    const entry=this.entries.get(key);if(!entry)return undefined;
    this.entries.delete(key);this.entries.set(key,entry);return entry.value;
  }
  /** Keeps the value unless it alone exceeds the entry bound (then it is simply not cached). */
  set(key:string,value:string):boolean{
    this.delete(key);
    const bytes=Buffer.byteLength(value);if(bytes>this.maxEntryBytes)return false;
    while(this.total+bytes>this.maxBytes&&this.entries.size){const oldest=this.entries.keys().next().value!;this.delete(oldest);}
    this.entries.set(key,{value,bytes});this.total+=bytes;return true;
  }
  delete(key:string){const entry=this.entries.get(key);if(!entry)return;this.entries.delete(key);this.total-=entry.bytes;}
  /** Drops every entry whose key starts with the prefix (a replaced explorer snapshot's pages). */
  deletePrefix(prefix:string){for(const key of [...this.entries.keys()])if(key.startsWith(prefix))this.delete(key);}
  stats(){const byKind:Record<string,{entries:number;bytes:number}>={};
    for(const [key,{bytes}] of this.entries){const kind=key.split(':',1)[0]!;const s=byKind[kind]??={entries:0,bytes:0};s.entries++;s.bytes+=bytes;}
    return {entries:this.entries.size,bytes:this.total,maxBytes:this.maxBytes,byKind};}
}
/** 128 MB for every serialized response together (e7, 2026-11-20); one editor page or snapshot may use at most 32 MB. */
export const RESPONSE_CACHE_BYTES=128*1024*1024,RESPONSE_CACHE_ENTRY_BYTES=32*1024*1024;
