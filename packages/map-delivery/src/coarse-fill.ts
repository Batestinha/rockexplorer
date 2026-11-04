const CELL=16;
/** Roofs and pale sand also repeat colours, but only in small patches. */
const MINIMUM_FILLER_CELLS=20;
/** A cell holding a block edge scores low. Inside filler it is filler too. */
const MAXIMUM_HOLE_CELLS=8;
/** Measured on DGT tiles 11-03: filler 0.64-1, real photos mostly below 0.4 through zoom 19. */
export const COARSE_FILL_IDENTICAL_SHARE=.6;
/** Beyond its native detail the provider stretches real photos as well, so their
 * neighbours repeat too: measured up to 0.69 at zoom 20 and 0.84 at zoom 21. */
export function coarseFillIdenticalShare(zoom:number){
  return zoom<=19?COARSE_FILL_IDENTICAL_SHARE:zoom===20?.8:zoom===21?.88:.94;
}
/** How far below the newest edition's score an older one must be to replace it. */
export const COARSE_FILL_CLEAR_IMPROVEMENT=.05;

/**
 * Scores pixels where a provider stretched very coarse filler over a gap in its
 * photography. Such areas are opaque, so they hide sharper older editions.
 * Stretched blocks repeat one exact colour, while lossless photos rarely do.
 * Smooth real ground can score high too, so small patches are ignored and
 * editions are compared by score.
 * One value per pixel: the 16 px cell's share of identical neighbours, or 0
 * when the cell looks like a photo. Transparent pixels never count.
 */
export function coarseFillScores(rgba:Buffer,size:number,zoom=0):Float32Array {
  const threshold=coarseFillIdenticalShare(zoom);
  const columns=Math.ceil(size/CELL),cells=new Float32Array(columns*columns);
  for(let row=0;row<columns;row++)for(let column=0;column<columns;column++) {
    const top=row*CELL,left=column*CELL,bottom=Math.min(size,top+CELL),right=Math.min(size,left+CELL);
    let pairs=0,identical=0;
    const compare=(a:number,b:number)=>{
      if(rgba[a+3]===0||rgba[b+3]===0)return;
      pairs++;
      if(rgba[a]===rgba[b]&&rgba[a+1]===rgba[b+1]&&rgba[a+2]===rgba[b+2])identical++;
    };
    for(let y=top;y<bottom;y++)for(let x=left;x<right;x++) {
      const i=(y*size+x)*4;
      if(x+1<right)compare(i,i+4);
      if(y+1<bottom)compare(i,i+size*4);
    }
    if(pairs&&identical/pairs>threshold)cells[row*columns+column]=identical/pairs;
  }
  const neighbours=(cell:number)=>{const column=cell%columns;
    return [column>0?cell-1:-1,column+1<columns?cell+1:-1,cell-columns,cell+columns].filter(next=>next>=0&&next<cells.length);};
  const areas=(member:(cell:number)=>boolean)=>{
    const visited=new Uint8Array(cells.length),found:number[][]=[];
    for(let start=0;start<cells.length;start++) {
      if(!member(start)||visited[start])continue;
      const area=[start];visited[start]=1;
      for(let index=0;index<area.length;index++)for(const next of neighbours(area[index]!))
        if(member(next)&&!visited[next]){visited[next]=1;area.push(next);}
      found.push(area);
    }
    return found;
  };
  for(const area of areas(cell=>cells[cell]!>0))if(area.length<MINIMUM_FILLER_CELLS)for(const cell of area)cells[cell]=0;
  for(const hole of areas(cell=>cells[cell]===0)) {
    if(hole.length>MAXIMUM_HOLE_CELLS)continue;
    const border=hole.flatMap(neighbours).filter(cell=>cells[cell]!>0);
    if(!border.length)continue;
    const score=border.reduce((sum,cell)=>sum+cells[cell]!,0)/border.length;
    for(const cell of hole)cells[cell]=score;
  }
  const scores=new Float32Array(size*size);
  for(let cell=0;cell<cells.length;cell++) {
    if(!cells[cell])continue;
    const row=Math.floor(cell/columns),left=(cell%columns)*CELL,right=Math.min(size,left+CELL);
    for(let y=row*CELL;y<Math.min(size,(row+1)*CELL);y++)scores.fill(cells[cell]!,y*size+left,y*size+right);
  }
  return scores;
}
