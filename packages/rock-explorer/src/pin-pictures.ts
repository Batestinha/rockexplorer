/** The shared map's own marker pictures, as page images: a pin is the marker its place has everywhere else. */
const pictures=new Map<string,string>()
export function picture(id:string,make:()=>ImageData):string{
  let url=pictures.get(id)
  if(!url){
    const image=make(),canvas=document.createElement('canvas')
    canvas.width=image.width;canvas.height=image.height
    canvas.getContext('2d')?.putImageData(image,0,0)
    url=canvas.toDataURL()
    if(pictures.size>600)pictures.clear()
    pictures.set(id,url)
  }
  return url
}
