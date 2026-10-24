import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
export async function privateFile(path:string|undefined,maximum=65536){
  if(!path||!isAbsolute(path))throw Error('An absolute private configuration path is required');
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const info=await handle.stat();if(!info.isFile()||info.size<1||info.size>maximum||(info.mode&0o077)!==0)throw Error('Private configuration must be a bounded owner-only file');return await handle.readFile('utf8');}finally{await handle.close();}
}
