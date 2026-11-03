import type {DatabasePool} from './database.js';

type Pending={start:()=>void;cancel:()=>void};
class MapReadBudget {
  constructor(private readonly slots=2,private readonly queue=32){}
  private active=0;
  private waiting:Pending[]=[];
  async run<T>(read:()=>Promise<T>,signal?:AbortSignal):Promise<T> {
    signal?.throwIfAborted();
    if(this.active>=this.slots) {
      if(this.waiting.length>=this.queue)throw Object.assign(new Error('The map is busy. Please try again shortly.'),{statusCode:503});
      await new Promise<void>((resolve,reject)=>{
        const pending:Pending={start:()=>{signal?.removeEventListener('abort',pending.cancel);this.active++;resolve();},
          cancel:()=>{this.waiting=this.waiting.filter(p=>p!==pending);reject(signal?.reason??new Error('Map request cancelled'));}};
        this.waiting.push(pending);signal?.addEventListener('abort',pending.cancel,{once:true});
      });
    } else this.active++;
    try {signal?.throwIfAborted();return await read();}
    finally {this.active--;this.waiting.shift()?.start();}
  }
}
const budgets=new WeakMap<DatabasePool,MapReadBudget>();
// Candidate and coverage reads share two slots. No database connection is
// acquired by queued/abandoned camera requests; other feeds retain capacity.
export function budgetMapRead<T>(pool:DatabasePool,read:()=>Promise<T>,signal?:AbortSignal):Promise<T> {
  let budget=budgets.get(pool);if(!budget){budget=new MapReadBudget();budgets.set(pool,budget);}
  return budget.run(read,signal);
}

const overlayBudgets=new WeakMap<DatabasePool,MapReadBudget>();
// Native tiles arrive in bursts. Give them a separate bounded pair of slots so
// a newly visible dense land layer cannot queue every object/inspection read.
export function budgetOverlayRead<T>(pool:DatabasePool,read:()=>Promise<T>,signal?:AbortSignal):Promise<T>{
  let budget=overlayBudgets.get(pool);if(!budget){budget=new MapReadBudget();overlayBudgets.set(pool,budget);}
  return budget.run(read,signal);
}
const overlayTileBudgets=new WeakMap<DatabasePool,MapReadBudget>();
// One screen of two overlays is already dozens of tiles, and a pan abandons them
// without freeing their place. Bursts wait their turn instead of failing visible tiles.
export function budgetOverlayTileRead<T>(pool:DatabasePool,read:()=>Promise<T>,signal?:AbortSignal):Promise<T>{
  let budget=overlayTileBudgets.get(pool);if(!budget){budget=new MapReadBudget(3,256);overlayTileBudgets.set(pool,budget);}
  return budget.run(read,signal);
}
