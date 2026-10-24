/** Real current contracts with multiple annotated photos, long names and text. */
export function mediaFixture({schema,boulderId,uuid,presentation,characteristics,time}){
 const capabilities={canAddProblem:true,canEditProblem:true,canOpenEditor:true,canArchiveProblem:true,canRestoreProblem:true,canArchiveTopo:true,canRestoreTopo:true,canSubmitToCatalog:false};
 const descriptions=['Start on the low rail. Finish on the rounded lip. See [[problem:'+uuid(101)+']].','Long description with several lines.\nKeep the left foot on the small edge, traverse beneath the roof, then finish above the rounded lip. '.repeat(4)];
 const presentations=[0,1].map(photo=>({...presentation,photoId:uuid(4+photo*100),documentId:uuid(2+photo*100),routes:[0,1].map(i=>({...presentation.routes[0],problemId:uuid(1+photo*100+i*10),number:i+1,name:i?'A very long problem name that must wrap inside the narrow side panel':'Fixture problem',grade:i?'Font 7A+':'Font 6A'}))}));
 const media=schema.parse({schemaVersion:5,contract:'topomare.rockdev.place-media.v5',placeId:boulderId,scopeKind:'BOULDER',acceptsNewBoulderMedia:true,
  capabilities:{canAddBoulder:false,canAddPhoto:true,canDrawTopo:true,canCurateCatalog:false},boulders:[{id:boulderId,parentPlaceId:null,name:'Fixture boulder',source:'DIRECT',createdAt:time,characteristics:[],archivedTopoCount:0,
   photos:presentations.map(p=>({id:p.photoId,source:'DIRECT',capturedAt:time,uploadedByCurrentUser:true,canDelete:true,canStartTopo:false,canAddProblem:true,hasTopo:true,previewKind:'COMPOSITE',currentPreviewRevisionId:p.revisionId,
    drawing:{id:p.documentId,state:'ACTIVE',archiveState:'ACTIVE',previewUpdating:false,archivedProblemCount:0,catalogState:'NOT_LINKED',capabilities,completedProblemCount:0,draftProblemCount:2,
     problems:p.routes.map((r,i)=>({id:r.problemId,stableCode:'R'+String(i+1).padStart(6,'0'),presentationName:r.name,problemName:r.name,gradeSystem:'FONT',gradeValue:i?'7A+':'6A',description:descriptions[i],characteristics:characteristics.map(c=>({...c,sourceSubject:{kind:'PROBLEM',subjectId:r.problemId}})),
      metadataRevision:1,archiveState:'ACTIVE',layerReady:true,editorLease:{state:'AVAILABLE'},catalogState:'NOT_LINKED',capabilities,drawingStatus:{state:'UNKNOWN',revision:null},complete:false}))}}))}]});
 return {media,presentations,descriptions};
}
