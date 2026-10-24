export class ProjectionError extends Error { readonly statusCode:number;constructor(readonly code:string,readonly status:number){super(code);this.statusCode=status;} }
