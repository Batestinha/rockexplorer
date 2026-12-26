import {describe,it,expect,vi} from 'vitest';
import {ClimbingClient} from '../src/climbing/client.js';

describe('shared climbing transport',()=>{
  it('requests the versioned community replica and preserves an unknown quality scale',async()=>{
    const entry={id:'climb',revision:2,available:true,aliases:[],kind:'PROBLEM',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
      grade:{system:'FONT',value:'6A'},quality:{stars:3},sources:[{sourceId:'guide',subjectId:'page-2'}]};
    const transport=vi.fn<typeof fetch>().mockResolvedValue(Response.json({schemaVersion:2,consumer:'rockdb-community',through:'4',hasMore:false,entries:[entry]}));
    const result=await new ClimbingClient('https://climbing.internal','a'.repeat(43),transport).communityReplica();
    expect(result.entries[0]!.quality).toEqual({stars:3});
    expect(String(transport.mock.calls[0]![0])).toContain('/internal/v2/climbing/replica?');
    expect(transport.mock.calls[0]![1]?.headers).not.toHaveProperty('x-topomare-climbing-credential');
  });
  it('reads an editor workspace larger than the earlier 32 MiB limit and stops at 48 MiB',async()=>{
    const {CLIMBING_RESPONSE_BYTES}=await import('../src/climbing/client.js');
    expect(CLIMBING_RESPONSE_BYTES).toBe(48*1024*1024);
    // A valid, empty workspace padded with the whitespace JSON allows: only its size matters here.
    const workspace=(megabytes:number)=>new Response(JSON.stringify({revision:'r1',places:[],problems:[]})+' '.repeat(megabytes*1024*1024),{headers:{'content-type':'application/json'}});
    // An owner without the paged workspace (before 2.18): the manifest is unknown and the one whole answer is read.
    const client=(megabytes:number)=>new ClimbingClient('https://climbing.internal','a'.repeat(43),vi.fn<typeof fetch>(async input=>
      String(input).endsWith('/manifest')?new Response('{}',{status:404,headers:{'content-type':'application/json'}}):workspace(megabytes)));
    expect((await client(34).editorWorkspace('encoded')).places).toEqual([]);
    expect(await client(49).editorWorkspace('encoded').catch(error=>error)).toMatchObject({status:503,code:'climbing_unavailable'});
  });
  it('waits for bounded owner writes and still honors an explicit caller cancellation',async()=>{
    vi.useFakeTimers();
    try{
      const transport=vi.fn<typeof fetch>().mockImplementation((_url,options)=>new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>resolve(new Response('{}',{status:409})),25000);
        options?.signal?.addEventListener('abort',()=>{clearTimeout(timer);reject(new Error('aborted'));},{once:true});
      }));
      const client=new ClimbingClient('https://climbing.internal','a'.repeat(43),transport);
      const edit={mutationId:'00000000-0000-4000-8000-000000000001',expectedRevision:1,patch:{name:'New name'},reset:[]};
      const pending=client.edit('encoded','id',edit).catch(error=>error);
      await vi.advanceTimersByTimeAsync(16000);
      expect(transport.mock.calls[0]![1]?.signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(9000);
      expect(await pending).toMatchObject({status:409,code:'climbing_conflict'});
      const controller=new AbortController(),cancelled=client.edit('encoded','id',edit,controller.signal).catch(error=>error);
      controller.abort();expect((await cancelled).message).toBe('aborted');
    }finally{vi.useRealTimers();}
  });
  it('serializes editor filters and keeps the original credential on archived inventory reads',async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(Response.json({schemaVersion:1,contract:'rockexplorer.editor-browse.v1',
      mode:'TREE',nodes:[],nextCursor:null,startCursor:'initial',continuations:[],revision:'one',filterCatalogVersion:1}));
    const client=new ClimbingClient('https://climbing.internal','a'.repeat(43),transport);
    const filters=[{key:'LANDING',facetId:'stars',value:[2,3]}];
    await client.editorBrowse('original_credential',{archive:'ALL',characteristicFilters:filters});
    const [url,options]=transport.mock.calls[0]!;
    expect(JSON.parse(new URL(String(url)).searchParams.get('characteristicFilters')!)).toEqual(filters);
    expect(new URL(String(url)).searchParams.get('archive')).toBe('ALL');
    expect(options?.headers).toHaveProperty('x-topomare-climbing-credential','original_credential');
  });
  it('keeps maintenance transport credential-only and verifies the returned consumer',async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify({consumer:'rockdb-community',through:'4',hasMore:false,entries:[]}),{headers:{'content-type':'application/json'}}))
      .mockResolvedValueOnce(new Response(JSON.stringify({consumer:'rockdev-cache',through:'4',hasMore:false,entries:[]}),{headers:{'content-type':'application/json'}}));
    const client=new ClimbingClient('https://climbing.internal','a'.repeat(43),transport);
    await client.replica('rockdb-community');
    expect(transport.mock.calls[0]![1]?.headers).not.toHaveProperty('x-topomare-climbing-credential');
    await expect(client.replica('rockdb-community')).rejects.toMatchObject({status:503,code:'climbing_replica_mismatch'});
  });
  it('sends a maintenance trail update with only the service bearer, and still refuses other credential-less writes',async()=>{
    // b00fb3d added updateTrailSections without its no-credential allowance; every call failed locally with 401
    // and a pending update stopped rockdev-api starting (2026-11-19).
    const transport=vi.fn<typeof fetch>().mockResolvedValue(Response.json({status:'APPLIED',revision:3}));
    const client=new ClimbingClient('https://climbing.internal','a'.repeat(43),transport);
    const update={recordId:'00000000-0000-4000-8000-000000000002',mutationId:'00000000-0000-4000-8000-000000000003',expectedRevision:2,
      sections:[{mode:'FREE' as const,coordinates:[[-9,38],[-9.001,38.001]] as [number,number][]}]};
    expect(await client.updateTrailSections(update)).toEqual({status:'APPLIED',revision:3});
    const [url,options]=transport.mock.calls[0]!;
    expect(String(url)).toBe('https://climbing.internal/internal/v1/climbing/trail-sections');
    expect(options?.method).toBe('POST');expect(options?.headers).toMatchObject({authorization:'Bearer '+'a'.repeat(43)});
    expect(options?.headers).not.toHaveProperty('x-topomare-climbing-credential');
    const request=(client as unknown as {request:(c:string|undefined,m:string,p:string,s:unknown,b?:unknown)=>Promise<unknown>}).request.bind(client);
    for(const path of ['/internal/v1/climbing/trail-sections/x','/internal/v1/climbing/records','/v1/climbing/editor/places'])
      await expect(request(undefined,'POST',path,{parse:(v:unknown)=>v})).rejects.toMatchObject({status:401,code:'authorization_required'});
    await expect(request(undefined,'GET','/internal/v1/climbing/trail-sections',{parse:(v:unknown)=>v})).rejects.toMatchObject({status:401});
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it('forwards the exact original credential over the private service boundary',async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({records:[],next:null}),{headers:{'content-type':'application/json'}}));
    const credential=Buffer.from(JSON.stringify({kind:'BROWSER_SESSION',cookie:'session=original',host:'rockdev.test',csrf:'original-csrf'})).toString('base64url');
    await new ClimbingClient('https://climbing.internal','a'.repeat(43),transport).page(credential,{after:'legacy:an/alias',limit:20});
    const [url,options]=transport.mock.calls[0]!;
    expect(String(url)).toContain('after=legacy%3Aan%2Falias');
    expect(options).toMatchObject({redirect:'error',cache:'no-store',headers:{authorization:'Bearer '+'a'.repeat(43),
      'x-topomare-climbing-credential':credential}});
    expect(options?.headers).not.toHaveProperty('cookie');
  });
  it('fails closed without falling back to application-owned data or exposing a private error',async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(new Response('private database details',{status:500}));
    await expect(new ClimbingClient('https://climbing.internal','a'.repeat(43),transport).record('encoded','old-id'))
      .rejects.toMatchObject({status:503,code:'climbing_unavailable',message:'climbing_unavailable'});
    expect(transport).toHaveBeenCalledTimes(1);
    expect(()=>new ClimbingClient('http://climbing.internal','a'.repeat(43),transport)).toThrow();
  });
  it('rejects a malformed successful response and keeps a revision conflict explicit',async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{}',{headers:{'content-type':'application/json'}}))
      .mockResolvedValueOnce(new Response('{}',{status:409}));
    const client=new ClimbingClient('https://climbing.internal','a'.repeat(43),transport);
    await expect(client.page('encoded')).rejects.toMatchObject({status:503});
    await expect(client.edit('encoded','id',{mutationId:'00000000-0000-4000-8000-000000000001',expectedRevision:1,patch:{name:'New name'},reset:[]}))
      .rejects.toMatchObject({status:409,code:'climbing_conflict'});
  });
  it('carries an authorized cache eviction without retaining a historical record or training label',async()=>{
    const value={changes:[{sequence:'42',id:'saved-record',revision:7,record:null,learning:null}],next:'43',hasMore:false};
    const transport=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}}))
      .mockResolvedValueOnce(new Response(JSON.stringify({...value,changes:[{...value.changes[0],learning:{eligible:true}}]}),{headers:{'content-type':'application/json'}}));
    const client=new ClimbingClient('https://climbing.internal','a'.repeat(43),transport);
    expect(await client.changes('encoded',{after:'41',limit:20})).toEqual(value);
    expect(String(transport.mock.calls[0]![0])).toContain('/v1/climbing/changes?after=41&limit=20');
    await expect(client.changes('encoded')).rejects.toMatchObject({status:503});
  });
  it('bounds saved-reference requests and rejects a substituted identity response',async()=>{
    const transport=vi.fn<typeof fetch>().mockImplementation(async input=>{
      const ids=JSON.parse(new URL(String(input)).searchParams.get('ids')!) as string[];
      return new Response(JSON.stringify({revision:'snapshot',items:ids.map(id=>({id,record:null}))}),{headers:{'content-type':'application/json'}});
    });
    const client=new ClimbingClient('https://climbing.internal','a'.repeat(43),transport),ids=Array.from({length:60},(_,i)=>'legacy:'+i+':'+':'.repeat(200));
    expect((await client.resolve('encoded',ids)).map(item=>item.id)).toEqual(ids);
    expect(transport.mock.calls.length).toBeGreaterThan(1);
    expect(transport.mock.calls.every(([url])=>new URL(String(url)).pathname.length+new URL(String(url)).search.length<=16000)).toBe(true);
    const unicode='source:'+ '岩'.repeat(500);
    expect((await client.resolve('encoded',[unicode]))[0]?.id).toBe(unicode);
    transport.mockResolvedValueOnce(new Response(JSON.stringify({revision:'snapshot',items:[{id:'another',record:null}]}),{headers:{'content-type':'application/json'}}));
    await expect(client.resolve('encoded',['requested'])).rejects.toMatchObject({status:503});
  });
});
