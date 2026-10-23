type Chunk={file:string;isEntry?:boolean;imports?:string[];css?:string[];assets?:string[]};
/** Static entry dependencies only. Dynamic workflows are prepared separately. */
export function coreOfflineAssets(manifest:Record<string,Chunk>):Set<string>{
  const files=new Set<string>(['index.html']),seen=new Set<string>();
  const visit=(key:string)=>{if(seen.has(key))return;seen.add(key);const chunk=manifest[key];if(!chunk)return;
    files.add(chunk.file);for(const css of chunk.css??[])files.add(css);for(const asset of chunk.assets??[])files.add(asset);
    for(const dependency of chunk.imports??[])visit(dependency);
  };
  // Rollup also labels explicitly emitted workflow chunks as entries. Only the
  // HTML application entry belongs to startup; workflows stay optional.
  visit('index.html');
  // The display decoder is part of the explorer, even though Worker URLs are
  // emitted as separate Vite assets rather than static ES module imports.
  for(const chunk of Object.values(manifest))if(/display-terrain-worker-/u.test(chunk.file))files.add(chunk.file);
  return files;
}
