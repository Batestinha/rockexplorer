import React from 'react';
import {createRoot} from 'react-dom/client';
import {RopedSymbol} from '../../src/RopedSymbol.js';
import {PlaceArtworkSymbol} from '../../src/PlaceArtworkSymbol.js';
function ArtworkFixture(){
 return <section aria-label="Protection artwork" style={{background:'white',padding:16}}><h2>Protection artwork</h2><div style={{display:'flex',flexWrap:'wrap',gap:24}}>
  {(['UNKNOWN','SPORT','TRAD','MIXED'] as const).map(style=><div key={style} data-protection={style} style={{display:'flex',alignItems:'center',gap:8}}>
    <RopedSymbol protectionStyle={style} size={34}/><RopedSymbol protectionStyle={style}/><RopedSymbol protectionStyle={style} size={96}/><span>{{UNKNOWN:'Cliff',SPORT:'Sport',TRAD:'Traditional',MIXED:'Mixed'}[style]}</span>
  </div>)}<div data-protection="BOULDER" style={{display:'flex',alignItems:'center',gap:8}}><PlaceArtworkSymbol artwork="BOULDER" size={34}/><PlaceArtworkSymbol artwork="BOULDER"/><PlaceArtworkSymbol artwork="BOULDER" size={96}/><span>Boulder</span></div></div><h2>Climbing Gym / Rocódromo</h2><div style={{display:'flex',flexWrap:'wrap',gap:24}}>{(['CLIMBING_FACILITY','GYM_BOULDERING','GYM_ROPED','GYM_MIXED'] as const).map(artwork=><div key={artwork} data-gym={artwork} style={{display:'flex',alignItems:'center',gap:8}}><PlaceArtworkSymbol artwork={artwork} size={34}/><PlaceArtworkSymbol artwork={artwork}/><PlaceArtworkSymbol artwork={artwork} size={96}/><span>{{CLIMBING_FACILITY:'Gym',GYM_BOULDERING:'Bouldering',GYM_ROPED:'Roped',GYM_MIXED:'Mixed'}[artwork]}</span></div>)}</div></section>;
}
createRoot(document.getElementById('root')!).render(<ArtworkFixture/>);
