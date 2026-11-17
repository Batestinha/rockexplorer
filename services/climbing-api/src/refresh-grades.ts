import type {Pool} from 'pg';
/** Historical entry point retained to refuse obsolete release automation. */
export async function refreshGrades(_pool:Pool,_mutationId:string):Promise<never>{
  throw Error('refresh-grades is retired; use the preview-bound contract upgrade and owner rating events');
}
