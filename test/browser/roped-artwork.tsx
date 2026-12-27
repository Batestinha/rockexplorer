import './ui.css';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {DisciplineIcon} from '../../src/DisciplineIcon.js';
import {RopedSymbol} from '../../src/RopedSymbol.js';
import {PlaceArtworkSymbol} from '../../src/PlaceArtworkSymbol.js';
function ArtworkFixture(){
 return <section aria-label="Protection artwork" style={{background:'white',padding:16}}><h2>Protection artwork</h2><div style={{display:'flex',flexWrap:'wrap',gap:24}}>
  {(['UNKNOWN','SPORT','TRAD','MIXED'] as const).map(style=><div key={style} data-protection={style} style={{display:'flex',alignItems:'center',gap:8}}>
    <RopedSymbol protectionStyle={style} size={34}/><RopedSymbol protectionStyle={style}/><RopedSymbol protectionStyle={style} size={96}/><span>{{UNKNOWN:'Unknown',SPORT:'Sport',TRAD:'Traditional',MIXED:'Mixed'}[style]}</span>
  </div>)}<div>{[34,44,96].map(size=><DisciplineIcon key={size} size={size} discipline="BOULDERING"/>)} Bouldering</div><div data-protection="BOULDER" style={{display:'flex',alignItems:'center',gap:8}}><PlaceArtworkSymbol artwork="BOULDER" size={34}/><PlaceArtworkSymbol artwork="BOULDER"/><PlaceArtworkSymbol artwork="BOULDER" size={96}/><span>Boulder</span></div></div><h2>Climbing Gym / Rocódromo</h2><div style={{display:'flex',flexWrap:'wrap',gap:24}}>{(['CLIMBING_FACILITY','GYM_BOULDERING','GYM_ROPED','GYM_MIXED'] as const).map(artwork=><div key={artwork} data-gym={artwork} style={{display:'flex',alignItems:'center',gap:8}}><PlaceArtworkSymbol artwork={artwork} size={34}/><PlaceArtworkSymbol artwork={artwork}/><PlaceArtworkSymbol artwork={artwork} size={96}/><span>{{CLIMBING_FACILITY:'Gym',GYM_BOULDERING:'Bouldering',GYM_ROPED:'Roped',GYM_MIXED:'Mixed'}[artwork]}</span></div>)}</div></section>;
}
function BustedArtworkFixture(){
 return <section aria-label="Busted discovery artwork" style={{background:'#173529',color:'white',padding:16,fontSize:12}}><h2>Busted search areas and opportunities</h2><div style={{display:'flex',flexWrap:'wrap',gap:16}}>
  {(['BOULDER_SEARCH_AREA','CLIFF_SEARCH_AREA','MACHINE_BOULDER','MACHINE_CLIFF','COMPLEX_CLUSTER','ROCKFALL_RECEIVING','EXPOSED_BEDROCK','UNCLASSIFIED','LEAD'] as const).map(artwork=><div data-discovery-artwork={artwork} key={artwork} style={{display:'flex',alignItems:'center',gap:8}}>
    <PlaceArtworkSymbol artwork={artwork}/><PlaceArtworkSymbol artwork={artwork} busted/><span>{artwork}</span>
  </div>)}</div></section>;
}
createRoot(document.getElementById('root')!).render(<><ArtworkFixture/><BustedArtworkFixture/></>);
