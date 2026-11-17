import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ExplorerProvider} from '../../src/ExplorerProvider.js';
import {WorkspacePanel} from '../../src/WorkspacePanel.js';
import {PlaceSections, type PlaceSection} from '../../src/PlacePresentation.js';
import '../../src/styles.css';
function Fixture(){
 const [section,setSection]=useState<PlaceSection>('climbing'),[ready,setReady]=useState(true);
 const change=(key:string)=>{setReady(false);setSection(key as PlaceSection);};
 return <ExplorerProvider locale="en-GB" t={key=>key}>
  <button onClick={()=>setReady(true)}>Deliver photos</button>
  <aside id="workspace-context" className="explorer-panel-host" style={{height:400,width:'min(100%,420px)',overflow:'auto',position:'relative'}}>
   <WorkspacePanel open title="Boulder" onClose={()=>{}} scrollKey={'boulder:'+section}>
    <PlaceSections kind="BOULDER" active={section} onChange={change}/>
    {section==='climbing'?ready?<div aria-label="Photos" style={{height:1800}}>Loaded photos</div>:<div role="status">Loading photos</div>:<p>Source details</p>}
   </WorkspacePanel>
  </aside>
 </ExplorerProvider>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
