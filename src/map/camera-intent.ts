/** A selection owns at most one camera move, even when its geometry arrives in stages.
 * User navigation or another camera action consumes the pending move. Only a new
 * selection can acquire it again; data, panel and style updates cannot. */
export class SelectionCameraIntent {
  private key:string|null=null;
  private pending=false;
  private revision=0;
  select(key:string|null|undefined,revision=0):boolean {
    const next=key??null;
    if(next===this.key&&revision===this.revision)return false;
    this.key=next;this.revision=revision;this.pending=next!==null;
    return true;
  }
  consume(key:string|null|undefined):boolean {
    if(!key||key!==this.key||!this.pending)return false;
    this.pending=false;return true;
  }
  cancel(){this.pending=false;}
}
