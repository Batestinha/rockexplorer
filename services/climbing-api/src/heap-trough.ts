/** The lowest heapUsed over a rolling window (e7/b9 2026-11-22). A leak shows as RISING troughs across quiet windows,
 * while heapTotal / rss / anon follow load (V8 keeps a burst's reservation for minutes). Sampled every 5 s by main.ts;
 * 60 samples = the last 5 minutes. */
export class HeapTrough{
  private readonly samples:number[]=[];
  constructor(private readonly size=60){if(!Number.isInteger(size)||size<1)throw Error('A trough window needs at least one sample');}
  add(bytes:number){if(!Number.isFinite(bytes)||bytes<0)return;this.samples.push(bytes);if(this.samples.length>this.size)this.samples.shift();}
  min():number|undefined{return this.samples.length?Math.min(...this.samples):undefined;}
}
