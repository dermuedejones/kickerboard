import medium from '@fontsource/inter/files/inter-latin-500-normal.woff?url'
import extraBold from '@fontsource/inter/files/inter-latin-800-normal.woff?url'
import type { Branding, Player } from './types'

// All dimensions are points from the top left. The SVG preview, print CSS
// and direct PDF export share the same immutable page content.
export const width = 595.28, height = 841.89, mid = width/2
export const ink='#13382f', green='#08704c', gold='#ac7727', muted='#526963',
  stroke='#d2e0d9', pale='#eff7f1', white='#ffffff'
export const fontUrls = [medium,extraBold] as const
type Align = 'start'|'middle'|'end'
export type Mark =
  | {kind:'text',x:number,y:number,value:string,size:number,bold:boolean,color:string,width:number}
  | {kind:'rect',x:number,y:number,w:number,h:number,color:string}
  | {kind:'line',x:number,y:number,x2:number,y2:number,color:string,weight:number}
  | {kind:'circle',x:number,y:number,r:number,color:string}
  | {kind:'image',x:number,y:number,w:number,src:string}
  | {kind:'path',d:string,color:string}

export type Art = {brand:string,logo:string,photos:Map<string,string>,date:string}

let metrics:CanvasRenderingContext2D
export const typeface = (bold:boolean,size:number) => (bold?'800 ':'500 ')+size+'px KickerPrint, Inter, sans-serif'
function measure(value:string,size:number,bold:boolean) {
  metrics ??= document.createElement('canvas').getContext('2d')!
  metrics.font = typeface(bold,100)
  metrics.fontKerning = 'none'
  return metrics.measureText(value).width*size/100
}
export const clean = (value:string)=>value.normalize('NFC').replace(/\s+/gu,' ').trim()

// Wrap on spaces first, and split unusually long names at glyph boundaries.
export function lines(value:string,limit:number,size:number,bold=false) {
  const out:string[] = []
  let current = ''
  for (const word of clean(value).split(' ')) {
    const next = current ? current+' '+word : word
    if (measure(next,size,bold)<=limit) { current=next; continue }
    if (current) out.push(current)
    current=''
    for (const c of word) {
      if (current && measure(current+c,size,bold)>limit) {out.push(current);current=''}
      current+=c
    }
  }
  if (current) out.push(current)
  return out
}

export class Sheet {
  marks: Mark[] = []
  rect(x:number,y:number,w:number,h:number,color:string) {this.marks.push({kind:'rect',x,y,w,h,color})}
  line(x:number,y:number,x2:number,y2:number,color=stroke,weight=.8) {this.marks.push({kind:'line',x,y,x2,y2,color,weight})}
  circle(x:number,y:number,r:number,color:string) {this.marks.push({kind:'circle',x,y,r,color})}
  image(src:string,x:number,y:number,w:number) {this.marks.push({kind:'image',x,y,w,src})}
  path(d:string,color:string) {this.marks.push({kind:'path',d,color})}
  text(value:string|number,x:number,y:number,size:number,bold=false,color=ink,align:Align='start',max=width) {
    const s = clean(String(value))
    if (!s) return
    const natural = measure(s,size,bold)
    const w = Math.min(max,natural)
    const left = align==='middle' ? x-w/2 : align==='end' ? x-w : x
    this.marks.push({kind:'text',value:s,x:left,y,size:natural>max ? size*max/natural : size,bold,color,width:w})
  }
  // Fit a centered block to its slot without dropping long names.
  block(value:string,cx:number,cy:number,max:number,size:number,rows:number,bold=true,color=ink) {
    let parts=lines(value,max,size,bold)
    while (parts.length>rows && size>6) {
      size-=.5
      parts=lines(value,max,size,bold)
    }
    parts.forEach((s,i)=>this.text(s,cx,cy+size*(.35+(i-(parts.length-1)/2)*1.17),size,bold,color,'middle',max))
  }
  head(art:Art,margin=36,caption='Stand '+art.date) {
    if (art.logo) this.image(art.logo,margin,32,25)
    this.text(art.brand,margin+(art.logo?32:0),49,14,true,ink,'start',294)
    this.text(caption,width-margin,48,10,false,muted,'end')
    this.line(margin,67,width-margin,67)
  }
  portrait(art:Art,p:Player,x:number,y:number,r:number) {
    const photo=art.photos.get(p.id)
    if (photo) this.image(photo,x-r,y-r,2*r)
    else {
      this.circle(x,y,r,pale)
      const words=p.name.trim().split(/\s+/)
      const initials=Array.from(words[0])[0]+(words.length>1 ? Array.from(words.at(-1)!)[0] : '')
      this.text(initials.toUpperCase(),x,y+r*.25,r*.73,true,green,'middle',1.65*r)
    }
  }
}

async function picture(src:string,side:number,crop:boolean) {
  if (!src || !(src.startsWith('data:image/') || /^\/(?:images\/|kickerboard-|mark\.svg)/.test(src))) return ''
  try {
    const img=new Image()
    img.src=src
    await img.decode()
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=side
    const ctx=canvas.getContext('2d')!
    const scale=side/(crop?Math.min:Math.max)(img.naturalWidth,img.naturalHeight)
    const w=img.naturalWidth*scale, h=img.naturalHeight*scale
    if (crop) {ctx.beginPath();ctx.arc(side/2,side/2,side/2,0,Math.PI*2);ctx.clip()}
    ctx.drawImage(img,(side-w)/2,(side-h)/2,w,h)
    return canvas.toDataURL()
  } catch { return '' }
}

let fontsLoaded:Promise<unknown>|undefined
export async function prepareArt(branding:Branding,players:Player[]):Promise<Art> {
  const date=new Date().toLocaleDateString('de-DE',{day:'numeric',month:'long',year:'numeric'})
  fontsLoaded ??= Promise.all(fontUrls.map(async (url,i)=>{
    const face=new FontFace('KickerPrint','url("'+url+'")',{weight:i?'800':'500'})
    document.fonts.add(await face.load())
  })).catch(()=>{fontsLoaded=undefined})
  const photos=new Map<string,string>()
  const [logo]=await Promise.all([picture(branding.icon || '/mark.svg',140,false),fontsLoaded,
    ...players.map(async p=>photos.set(p.id,await picture(p.image,440,true)))])
  return {brand:branding.title,logo,photos,date}
}
