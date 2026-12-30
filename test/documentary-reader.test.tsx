import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {ClimbingRecordSchema,MediaReferenceSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex,ClimbingExplorerItemSchema,ClimbingExplorerSnapshotSchema,ClimbingExplorerExportPageSchema} from '../src/climbing/explorer.js';
import {recordSections} from '../src/climbing/record-sections.js';
import {documentaryPhotoForMedia} from '../src/model.js';
import {mediaViews} from '../src/climbing/media-views.js';
import {PublishedTopos} from '../src/PublishedTopos.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {portuguese} from '../src/portuguese.js';

const at='2026-12-05T00:00:00.000Z';
const uuid=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const record=(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null)=>ClimbingRecordSchema.parse({
  id,kind,parentId,revision:1,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
  spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
const documentary=MediaReferenceSchema.parse({id:uuid(1),assetId:uuid(1),kind:'PHOTO',provider:'CATALOG',status:'READY',
  revision:1,problemIds:[],sha256:'a'.repeat(64),byteSize:123,mimeType:'image/jpeg',attribution:'Original source author',
  documentaryPhoto:{sourceId:uuid(2),sourceDocumentId:uuid(3),sourceSubjectId:uuid(4),evidenceId:uuid(5),evidenceSha256:'b'.repeat(64),originalSha256:'c'.repeat(64)}});
const legacy=MediaReferenceSchema.parse({id:uuid(6),assetId:uuid(6),kind:'PHOTO',provider:'CATALOG',status:'READY',
  revision:1,problemIds:[],sha256:'d'.repeat(64),byteSize:124,mimeType:'image/jpeg',attribution:'Old source'});
const index=(records:ClimbingRecord[])=>new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:at})),new Map(),'1');
const root=()=>ClimbingRecordSchema.parse({...record('climb','ROUTE'),sources:[{sourceId:uuid(2),subjectId:uuid(4)}],media:[documentary]});

describe('documentary source photos retain provenance in the common short reader',()=>{
  it('preserves the original guide id and exact citation on public places without widening producer scope',()=>{
    const media={...documentary,id:'guide-photo:'+documentary.sha256,documentaryPhoto:{...documentary.documentaryPhoto!,
      originalSha256:documentary.sha256!,sourceDocumentId:'00000000-0000-8000-a000-000000000003'}};
    for(const kind of ['SECTOR','BOULDER','CLIFF'] as const){
      const holder={...record('place',kind),sources:root().sources,media:[media]};
      expect(ClimbingRecordSchema.safeParse({...holder,media:[documentary]}).success).toBe(false);
      expect(ClimbingRecordSchema.safeParse({...holder,media:[{...media,problemIds:['member']}]}).success).toBe(false);
      const {documentaryPhoto:_,...raw}=media;
      const native=ClimbingRecordSchema.parse({...holder,media:[raw]});
      const reader=new ClimbingExplorerIndex([{record:native,updatedAt:at,documentaryPhotos:[media]}],new Map(),'1');
      const item=ClimbingExplorerItemSchema.parse(reader.item(holder.id));
      expect(item.media[0]?.documentaryPhoto).toBeUndefined();
      expect(item.view?.record.media[0]?.documentaryPhoto).toBeUndefined();
      expect(item.view?.media[0]?.documentaryPhoto).toEqual(media.documentaryPhoto);
      expect(item.details.documentaryPhotos).toEqual([{id:media.id,sha256:media.sha256,documentaryPhoto:media.documentaryPhoto}]);
      expect(item.view?.media[0]?.problemIds).toEqual([]);
    }
  });
  it('keeps strict detail/list/snapshot/export provenance and never inherits it to the cliff',()=>{
    const route=root(),cliff=record('cliff','CLIFF'),reader=index([cliff,{...route,parentId:cliff.id}]),item=reader.item(route.id)!;
    const actual=item.media.find(m=>m.id===documentary.id)!;
    expect(actual.documentaryPhoto).toEqual(documentary.documentaryPhoto);
    expect(item.view!.record.media[0]!.documentaryPhoto).toEqual(actual.documentaryPhoto);
    expect(item.view!.media[0]!.documentaryPhoto).toEqual(actual.documentaryPhoto);
    expect(actual.attribution).toBe(documentary.attribution);
    expect(reader.item(cliff.id)!.media).toEqual([]);
    expect(reader.page({}).items.find(m=>m.id===route.id)!.media[0]!.documentaryPhoto).toEqual(documentary.documentaryPhoto);
    expect(ClimbingExplorerSnapshotSchema.parse(reader.snapshot({})).items.find(m=>m.id===route.id)!.media[0]!.documentaryPhoto).toEqual(documentary.documentaryPhoto);
    expect(ClimbingExplorerExportPageSchema.parse(reader.exportPage({})).items.find(m=>m.id===route.id)!.media[0]!.documentaryPhoto).toEqual(documentary.documentaryPhoto);
    for(const invalid of [{...actual,kind:'TOPO'},{...actual,provider:'ROCKDEV'},
      {...actual,attribution:''},{...actual,documentaryPhoto:{...actual.documentaryPhoto,evidenceSha256:'wrong'}}])
      expect(ClimbingExplorerItemSchema.safeParse({...item,media:[invalid]}).success).toBe(false);
    const old=index([{...route,media:[legacy]}]).item(route.id)!;
    expect(ClimbingExplorerItemSchema.parse(old).media[0]).not.toHaveProperty('documentaryPhoto');
    expect(recordSections(item.view!)[0]?.label).toBe('Photos');
    expect(recordSections(old.view!)[0]?.label).toBe('Topo');
  });
  it('keeps the caption/credit accessible, separates other photo and route work, and does not grant topo editing',()=>{
    expect(mediaViews([documentary])[0]).toMatchObject({pending:false,original:documentary});
    expect(mediaViews([documentary,{...legacy,sha256:documentary.sha256}])).toHaveLength(2);
    const html=renderToStaticMarkup(<PublishedTopos media={[documentary,legacy]} name="Route" imageUrl={m=>'/photos/'+m.id}
      actions={()=>'Edit topo'} pendingLines={[{reason:'Line source unresolved'}]} problems={[{id:'climb',name:'Route'}]}/>);
    expect(html).toContain('Documentary photo');
    expect(html).toContain('alt="Route · Documentary photo"');
    expect(html).toContain('Original source author');
    expect(html).toContain('Line source unresolved');
    expect(html.match(/Original topo · processing incomplete/gu)).toHaveLength(1);
    expect(html.match(/Edit topo/gu)).toHaveLength(1);
    const pt=renderToStaticMarkup(<ExplorerProvider t={k=>portuguese[k]??k} locale="pt-PT"><PublishedTopos media={[documentary]} name="Via" imageUrl={()=>'/photo'}/></ExplorerProvider>);
    expect(pt).toContain('Fotografia documental');
    expect(pt).not.toContain('processing incomplete');
  });
});

// Optional independent retained HTTP regression. Only the graph closure is reconstructed
// from the ancestor identities; each climb and its documentary media are the exact
// published full response, in both real applications. This is not a new app HTTP run.
const files=[
  ['catalog-2604e2a7-de45-557d-ab81-46fe54c7e375','42b6dc6933e4dc926ede5975455d80ac6d443fec974f83d5c2c793bf56879641'],
  ['catalog-28752fa3-3def-5638-a9ad-24728735b44f','99cf1b712d36c99f9a959463f4d8927b15395a045f31d2c351d8184bd931810f'],
  ['catalog-5d409715-392c-5a05-af73-7bd60e24f5fe','49ec93c2c9bc1245e003f1661424811465e984711cff328303f547c887e25a68'],
  ['catalog-c6a73c37-c4d6-568a-a954-a10de9989208','9bf87b9c7d83c16807e7e62e0b1b66810ca1854ad915e73fbf854b3aad966bda'],
  ['rockdev-2604e2a7-de45-557d-ab81-46fe54c7e375','47d23479bd77d60f12f577fd4d4c40238333a87715ff3c3d44c405e7adc3afb2'],
  ['rockdev-28752fa3-3def-5638-a9ad-24728735b44f','98493351710ecfe8a8c612c75ed95f266d6daece57098b6981b2cb00e7d615a1'],
  ['rockdev-5d409715-392c-5a05-af73-7bd60e24f5fe','51b2ae89f84481e64ede2a0e7a36825c6ad7de196bba47296fb0a66f4862fcf6'],
  ['rockdev-c6a73c37-c4d6-568a-a954-a10de9989208','eb096a6733515d9880e6cb2203b8da72584c4704f68bd047d56cee7eb20971ab'],
] as const;
const directory=process.env.ROCKEXPLORER_DOCUMENTARY_REAL_FIXTURES;
describe.skipIf(!directory)('four actual documentary receipts, eight pinned application HTTP details',()=>{
  it('restores seven exact documentary identities/credits in each application short projection without adding a drawing',()=>{
    const seen=new Set<string>();let count=0;
    for(const [file,digest] of files){
      const body=readFileSync(join(directory!,'http-detail-'+file+'.json'));
      expect(createHash('sha256').update(body).digest('hex')).toBe(digest);
      const raw=JSON.parse(body.toString('utf8'));
      expect(raw.status).toBe(200);
      const old=ClimbingExplorerItemSchema.parse(raw.body),view=old.view!;
      const ancestors=view.ancestors.map((entry,n)=>record(entry.id,entry.kind,n?view.ancestors[n-1]!.id:null));
      const projected=index([...ancestors,view.record]).item(old.id)!;
      const media=view.record.media.filter(m=>m.documentaryPhoto);
      expect(media.length).toBeGreaterThan(0);
      for(const m of media){
        seen.add(m.id);count++;
        const previous=old.media.find(x=>x.id===m.id)!;
        const corrected=projected.media.find(x=>x.id===m.id)!;
        expect(previous).not.toHaveProperty('documentaryPhoto');
        expect(documentaryPhotoForMedia(old,previous)).toEqual(m.documentaryPhoto);
        expect(documentaryPhotoForMedia(old,{...previous,sha256:'f'.repeat(64)})).toBeUndefined();
        expect(corrected).toEqual({...previous,documentaryPhoto:m.documentaryPhoto});
        expect(view.media.find(x=>x.id===m.id)?.documentaryPhoto).toEqual(m.documentaryPhoto);
        expect(view.record.climb?.drawings.some(x=>x.photoId===m.id||x.photoSha256===m.sha256)).not.toBe(true);
        const caption=renderToStaticMarkup(<PublishedTopos media={[corrected]} name={old.name} imageUrl={()=>'/photo'}/>);
        expect(caption).toContain('Documentary photo');
        expect(caption).not.toContain('processing incomplete');
      }
    }
    expect(seen.size).toBe(7);expect(count).toBe(14);
  });
});
