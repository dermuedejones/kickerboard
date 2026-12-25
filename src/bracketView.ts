import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'

type Scale = 'auto' | 'fit' | number
type Dimensions = {width:number,height:number}

// Keep one set of coordinates for all rounds. Never let a long name or the
// smaller number of players in a mixed pairing offset a connector.
function layout({width,height}:Dimensions, rounds:number, doubles:boolean, expanded:boolean, scale:Scale) {
  const pitch=doubles ? 132 : 100
  const rows=2**(rounds-1)
  const treeHeight=Math.max(pitch*rows+16,rounds===1 ? pitch+100 : doubles ? 328 : 270)
  const header=expanded ? Math.max(32,Math.min(72,Math.round(height*.056))) : 38
  const narrow=width<510
  const capacity=Math.min(width/(rounds*252),(height-header)/treeHeight)
  const ideal=Math.max(.025,Math.min(capacity,expanded ? 5 : 1))
  const automatic=ideal<.82 && (narrow || !expanded) ? 1 : ideal
  const col=narrow && rounds>1 && automatic===1
    ? Math.max(240,width-22)
    : Math.max(252,Math.min(398,width/(rounds*automatic)))
  const fit=Math.min(ideal,width/(rounds*col))
  const zoom=scale==='fit' ? fit : scale==='auto' ? automatic : scale
  const columnWidth=Math.floor(col*zoom*100)/100
  return {zoom,fit,header,columnWidth,treeHeight,readable:automatic,
    // Preserve fractional pixels on very large trees without forming a stray scrollbar.
    height:Math.floor(treeHeight*zoom),width:columnWidth*rounds}
}

export function useBracketView(rounds:number,doubles:boolean,expanded:boolean,current:number) {
  const viewport=useRef<HTMLDivElement>(null)
  const [dimensions,setDimensions]=useState({width:900,height:600})
  const [scale,setScale]=useState<Scale>('auto')
  const view=layout(dimensions,rounds,doubles,expanded,scale)
  const center=useRef<{x:number,y:number}|null>(null)
  const {width,height,header}=view
  const focus=useRef(current)
  useLayoutEffect(()=>{
    const node=viewport.current!
    const measure=()=>{
      const width=node.clientWidth,height=node.clientHeight
      if (width && height) setDimensions(old=>old.width===width && old.height===height ? old : {width,height})
    }
    const observer=new ResizeObserver(measure)
    observer.observe(node)
    measure()
    return ()=>observer.disconnect()
  },[])
  useLayoutEffect(()=>{
    setScale('auto')
    center.current=null
    focus.current=current
  },[expanded,current])

  function scrollToRound(index:number) {
    const node=viewport.current!
    const column=node.querySelectorAll<HTMLElement>('.ko-stage')[index]
    const pair=column?.querySelector('.ko-pair')
    if (!pair) return
    const frame=node.getBoundingClientRect()
    node.scrollTo({
      left:node.scrollLeft+column.getBoundingClientRect().left-frame.left,
      top:node.scrollTop+pair.getBoundingClientRect().top-frame.top-node.clientHeight/3
    })
  }
  useLayoutEffect(()=>{
    const node=viewport.current!
    if (center.current) {
      const {x,y}=center.current
      center.current=null
      node.scrollTo(x*width-node.clientWidth/2,y*height-(node.clientHeight-header)/2)
    } else {
      scrollToRound(focus.current)
    }
  },[width,height,header,dimensions,current,expanded,scale])

  function jump(index:number) {
    focus.current=index
    if (view.zoom<.82 || view.columnWidth>dimensions.width+1) {
      setScale(Math.max(1,view.readable))
    } else scrollToRound(index)
  }
  function changeZoom(next:number) {
    const node=viewport.current!
    const value=Math.max(view.fit,Math.min(8,next))
    if (value===view.zoom) return
    center.current={
      x:width<=node.clientWidth ? .5 : (node.scrollLeft+node.clientWidth/2)/width,
      y:height+header<=node.clientHeight ? .5 : (node.scrollTop+(node.clientHeight-header)/2)/height
    }
    setScale(value)
  }

  // Touch and trackpad panning use native scrolling. Delay mouse capture so
  // clicking a fixture still opens its editor, including after a drag.
  const drag=useRef<{id:number,x:number,y:number,left:number,top:number}|null>(null)
  const moved=useRef(false)
  const panning={
    onPointerDown(e:PointerEvent<HTMLDivElement>) {
      moved.current=false
      const node=e.currentTarget
      if(e.button!==0 || e.pointerType==='touch' ||
        (node.scrollWidth<=node.clientWidth && node.scrollHeight<=node.clientHeight))return
      drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:node.scrollLeft,top:node.scrollTop}
    },
    onPointerMove(e:PointerEvent<HTMLDivElement>) {
      const d=drag.current
      if(!d || d.id!==e.pointerId || !(e.buttons&1))return
      const dx=e.clientX-d.x,dy=e.clientY-d.y
      if(!moved.current && Math.hypot(dx,dy)<5)return
      if(!moved.current) {
        e.currentTarget.setPointerCapture(e.pointerId)
        moved.current=true
      }
      e.currentTarget.scrollTo(d.left-dx,d.top-dy)
    },
    onPointerCancel(){drag.current=null},
    onPointerUp(){drag.current=null},
    onClickCapture(e:React.MouseEvent) {
      if(moved.current && e.detail) e.stopPropagation()
      moved.current=false
    }
  }
  const pannable=width>dimensions.width+1 || height+header>dimensions.height+1
  return {viewport,view,panning,pannable,jump,changeZoom,fit:()=>setScale('fit')}
}
