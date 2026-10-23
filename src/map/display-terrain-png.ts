import {displayTerrainPixels} from './display-terrain-pixels.js';
import {activeTerrainDecoder} from './display-terrain-decoder.js';
export {rawTerrainPixels,displayTerrainPixels} from './display-terrain-pixels.js';

export async function displayTerrainImage(png:Uint8Array,signal?:AbortSignal):Promise<ImageBitmap>{
  signal?.throwIfAborted();
  const decoder=activeTerrainDecoder();
  if(decoder)return decoder.decode(png,signal);
  // Non-map consumers retain the original standalone adapter. Mounted explorers
  // acquire their worker before MapLibre can request the first tile.
  const pixels=await displayTerrainPixels(png);signal?.throwIfAborted();
  const image=await createImageBitmap(new ImageData(pixels.data,pixels.width,pixels.height),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
  if(signal?.aborted){image.close();signal.throwIfAborted();}
  return image;
}
