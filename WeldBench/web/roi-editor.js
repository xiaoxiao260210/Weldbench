import {drawVerticalImage} from './image-layout.js';
import {imageViewport,canvasViewport,markViewport} from './viewport-link.js';
import {effectiveRoot,rootControls,moveRoot,moveRange,rowActive} from './monitor-regions.js';
export {rootAt} from './monitor-regions.js';

export function screenToImage(point,view){return {x:(point.x-view.x)/view.scale,y:(point.y-view.y)/view.scale};}
export function sectionRowAt(point,view,shape){
  const p=screenToImage(point,view),[h,w]=shape;
  if(p.x<0||p.x>w||p.y<0||p.y>h)return null;
  return Math.max(0,Math.min(h-1,Math.round(p.y)));
}
export function zoomAt(view,point,factor,min,max){
  const p=screenToImage(point,view),scale=Math.max(min,Math.min(max,view.scale*factor));
  return {scale,x:point.x-p.x*scale,y:point.y-p.y*scale};
}
export function moveBoundary(roi,key,distance){
  const gap=.01,bounds={half:[.01,roi.inner-gap],inner:[roi.half+gap,roi.outer-gap],outer:[roi.inner+gap,40]};
  if(!bounds[key]||!Number.isFinite(distance))return roi;
  const [lo,hi]=bounds[key],value=Math.max(lo,Math.min(hi,Math.round(distance*10)/10));
  if(lo>hi)return roi;
  return {...roi,[key]:Math.round(value*1000)/1000};
}
export function hitBoundary(point,view,data,roi,tolerance=9){
  const p=screenToImage(point,view),[h,w]=data.shape;
  if(p.y<0||p.y>h-1)return null;
  const root=effectiveRoot(data,roi,p.y+roi.rootStart);if(root===null)return null;
  let best=null;
  for(const key of ['half','inner','outer'])for(const side of [-1,1]){
    const x=view.x+(root+side*roi[key]/data.scales[0])*view.scale,d=Math.abs(point.x-x);
    if(d<=tolerance&&(!best||d<best.distance))best={key,side,distance:d};
  }
  return best;
}
export function hitRange(point,view,data,roi,tolerance=9){
  if(point.x<view.x-9||point.x>view.x+data.shape[1]*view.scale+9)return null;
  let best=null;
  for(const key of ['first','last']){
    const row=Math.max(0,Math.min(data.shape[0]-1,roi[key]-roi.rootStart));
    const distance=Math.abs(point.y-view.y-row*view.scale);
    if(distance<=tolerance&&(!best||distance<best.distance))best={key,distance};
  }
  return best;
}
const names={half:'焊缝半宽',inner:'板材内距',outer:'板材外距',first:'分析起始行',last:'分析结束行',root:'根线校正'};
const boundaries=()=>['half','inner','outer'].flatMap(key=>[-1,1].map(side=>({key,side})));

export class RoiEditor{
  constructor(canvas,{getROI,onChange,onView,onRow}){
    this.canvas=canvas;this.getROI=getROI;this.onChange=onChange;this.onView=onView;this.onRow=onRow;this.row=null;this.mode='roi';this.roiVisible=true;this.roiOpacity=1;this.data=null;this.view={scale:1,x:0,y:0};this.hover=null;this.gesture=null;
    this.observer=new ResizeObserver(()=>{if(!this.data){this.draw();return;}if(this.fitted)this.fit();else this.draw();});this.observer.observe(canvas);
    canvas.addEventListener('wheel',e=>{if(!this.data)return;e.preventDefault();if(this.gesture)return;this.zoom(Math.exp(-e.deltaY*.002),this.point(e));},{passive:false});
    canvas.addEventListener('pointerdown',e=>this.down(e));canvas.addEventListener('pointermove',e=>this.move(e));
    canvas.addEventListener('pointerup',e=>this.finish(e));canvas.addEventListener('pointercancel',()=>this.cancel());
    canvas.addEventListener('lostpointercapture',()=>{this.gesture=null;});
    canvas.addEventListener('pointerleave',()=>{if(!this.gesture){this.hover=null;this.draw();}});
    canvas.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();this.cancel();}if(e.key==='0')this.fit();});
  }
  point(e){const r=this.canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};}
  setData(data){if(this.data===data){this.draw();return;}const g=this.gesture;this.gesture=null;if(g&&this.canvas.hasPointerCapture(g.pointerId))this.canvas.releasePointerCapture(g.pointerId);this.data=data;this.displayImage=data?.im;this.hover=null;this.fitted=true;if(data)this.fit();else this.draw();}
  setImage(image){this.displayImage=image;this.draw();}
  getViewport(){return this.data?imageViewport(this.view,this.canvas.clientWidth,this.canvas.clientHeight):null;}
  setViewport(view){
    if(!this.data||!view)return;const v=canvasViewport(view,this.canvas.clientWidth,this.canvas.clientHeight);
    v.scale=Math.max(this.baseScale*.5,Math.min(this.baseScale*32,v.scale));
    v.x=this.canvas.clientWidth/2-view.centerCol*v.scale;v.y=this.canvas.clientHeight/2-view.centerRow*v.scale;
    this.view=v;this.fitted=false;this.draw();
  }
  setROIVisibility(visible,opacity=1){this.roiVisible=visible;this.roiOpacity=opacity;this.hover=null;this.canvas.dataset.roi=String(visible&&opacity>0);this.draw();}
  fit(){
    if(!this.data)return;const [h,w]=this.data.shape,W=this.canvas.clientWidth,H=this.canvas.clientHeight;if(!W||!H)return;
    const scale=Math.min((W-32)/w,(H-32)/h);this.baseScale=scale;this.view={scale,x:(W-w*scale)/2,y:(H-h*scale)/2};this.fitted=true;this.draw();
  }
  setMode(mode){this.mode=mode;this.hover=null;this.draw();}
  setRow(row){this.row=this.data&&row!==null?Math.max(0,Math.min(this.data.shape[0]-1,Math.round(row))):null;this.draw();}
  centerRow(){if(!this.data||this.row===null)return;this.view.x=(this.canvas.clientWidth-this.data.shape[1]*this.view.scale)/2;this.view.y=this.canvas.clientHeight/2-this.row*this.view.scale;this.fitted=false;this.draw();}
  zoom(factor,point={x:this.canvas.clientWidth/2,y:this.canvas.clientHeight/2}){
    if(!this.data)return;this.view=zoomAt(this.view,point,factor,this.baseScale*.5,this.baseScale*32);this.fitted=false;this.draw();
  }
  down(e){
    if(!this.data||e.button!==0)return;e.preventDefault();this.canvas.focus({preventScroll:true});const p=this.point(e);
    const boundary=this.mode==='roi'||this.mode.startsWith('root')?this.hit(p):null;
    this.gesture={pointerId:e.pointerId,point:p,view:{...this.view},roi:{...this.getROI()},boundary};this.canvas.setPointerCapture(e.pointerId);this.hover=boundary;this.draw();
  }
  hit(p){
    const roi=this.getROI();
    if(this.mode.startsWith('root')){
      let best=null;rootControls(this.data,roi).forEach(([row],index)=>{
        const local=row-roi.rootStart;if(local<0||local>=this.data.shape[0])return;
        const x=this.view.x+effectiveRoot(this.data,roi,row)*this.view.scale,y=this.view.y+local*this.view.scale,distance=Math.hypot(p.x-x,p.y-y);
        if(distance<=12&&(!best||distance<best.distance))best={key:'root',index,distance};
      });return best;
    }
    const a=this.roiVisible&&this.roiOpacity>0?hitBoundary(p,this.view,this.data,roi):null,b=hitRange(p,this.view,this.data,roi);return b&&(!a||b.distance<=a.distance)?b:a;
  }
  move(e){
    if(!this.data)return;const p=this.point(e),g=this.gesture;
    if(g){
      if(Math.hypot(p.x-g.point.x,p.y-g.point.y)>4)g.moved=true;
      if(!g.moved){this.draw();return;}
      if(g.boundary){
        const local=screenToImage(p,this.view),roi=this.getROI(),root=effectiveRoot(this.data,roi,Math.max(0,Math.min(this.data.shape[0]-1,local.y))+roi.rootStart);
        if(g.boundary.key==='root')this.onChange(moveRoot(this.data,g.roi,g.boundary.index,(p.x-g.point.x)/g.view.scale*this.data.scales[0],this.mode==='root-shift'));
        else if(['first','last'].includes(g.boundary.key))this.onChange(moveRange(roi,g.boundary.key,local.y+roi.rootStart,this.data.height));
        else if(root!==null){const next=moveBoundary(roi,g.boundary.key,(local.x-root)*this.data.scales[0]*g.boundary.side);this.onChange(next);}
      }else{this.view={...g.view,x:g.view.x+p.x-g.point.x,y:g.view.y+p.y-g.point.y};this.fitted=false;}
    }else this.hover=this.mode==='roi'||this.mode.startsWith('root')?this.hit(p):null;
    this.draw();
  }
  finish(e){
    const g=this.gesture;if(!g||g.pointerId!==e.pointerId)return;
    this.move(e);this.gesture=null;if(this.canvas.hasPointerCapture(e.pointerId))this.canvas.releasePointerCapture(e.pointerId);
    if(!g.moved&&!this.mode.startsWith('root')){
      const row=sectionRowAt(this.point(e),this.view,this.data.shape);
      if(row!==null)this.onRow?.(row);
    }this.draw();
  }
  cancel(){
    const g=this.gesture;this.gesture=null;if(g?.boundary)this.onChange(g.roi);if(g)this.view=g.view;
    if(g&&this.canvas.hasPointerCapture(g.pointerId))this.canvas.releasePointerCapture(g.pointerId);this.hover=null;this.draw();
  }
  draw(){
    const c=this.canvas,W=c.clientWidth,H=c.clientHeight;if(!W||!H)return;
    const dpr=Math.min(window.devicePixelRatio||1,2);c.width=Math.round(W*dpr);c.height=Math.round(H*dpr);
    const ctx=c.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);
    if(!this.data){ctx.fillStyle='#91a7b7';ctx.font='12px Segoe UI';ctx.fillText('正在加载焊缝图…',18,30);return;}
    const [h,w]=this.data.shape,v=this.view,roi=this.getROI(),sx=this.data.scales[0];
    ctx.save();ctx.beginPath();ctx.rect(v.x,v.y,w*v.scale,h*v.scale);ctx.clip();drawVerticalImage(ctx,this.displayImage||this.data.im,v.x,v.y,w*v.scale,h*v.scale);
    const first=Math.max(0,roi.first-roi.rootStart),last=Math.max(0,roi.last-roi.rootStart);
    ctx.fillStyle='#081a3f99';ctx.fillRect(v.x,v.y,w*v.scale,first*v.scale);ctx.fillRect(v.x,v.y+(last+1)*v.scale,w*v.scale,(h-last-1)*v.scale);
    const r0=Math.max(0,Math.floor(-v.y/v.scale)),r1=Math.min(h-1,Math.ceil((H-v.y)/v.scale)),step=Math.max(1,Math.ceil((r1-r0)/900));
    const points=[];for(let r=r0;r<=r1;r+=step){const root=effectiveRoot(this.data,roi,r+roi.rootStart);if(root!==null)points.push({r,root});}
    const band=(inner,outer,color)=>{if(points.length<2)return;ctx.fillStyle=color;ctx.beginPath();for(const p of points)ctx.lineTo(v.x+(p.root+inner/sx)*v.scale,v.y+p.r*v.scale);for(const p of [...points].reverse())ctx.lineTo(v.x+(p.root+outer/sx)*v.scale,v.y+p.r*v.scale);ctx.closePath();ctx.fill();};
    ctx.save();ctx.beginPath();
    for(let r=r0;r<=r1;r+=step)if(rowActive(r,roi,this.data.segments))ctx.rect(v.x,v.y+r*v.scale,w*v.scale,step*v.scale);
    ctx.clip();ctx.globalAlpha=this.roiVisible?this.roiOpacity:0;band(-roi.half,roi.half,'#00b5a340');band(-roi.outer,-roi.inner,'#669ef54a');band(roi.inner,roi.outer,'#669ef54a');ctx.restore();
    const line=(offset,color,thickness=1.3)=>{ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=thickness;for(const p of points)ctx.lineTo(v.x+(p.root+offset/sx)*v.scale,v.y+p.r*v.scale);ctx.stroke();};
    line(0,'#ffd05b',1.6);
    const active=this.gesture?.boundary||this.hover;
    ctx.save();ctx.globalAlpha=this.roiVisible?this.roiOpacity:0;
    for(const b of boundaries())line(b.side*roi[b.key],b.key==='half'?'#08d9c2':'#84b7ff',active?.key===b.key?2.5:1.3);
    ctx.restore();ctx.restore();
    for(const key of ['first','last']){
      const row=roi[key]-roi.rootStart,clamped=Math.max(0,Math.min(h-1,row)),y=v.y+clamped*v.scale;
      if(y<0||y>H)continue;
      ctx.strokeStyle='#ffbd66';ctx.lineWidth=active?.key===key?3:1.5;ctx.beginPath();ctx.moveTo(v.x,y);ctx.lineTo(v.x+w*v.scale,y);ctx.stroke();
      ctx.fillStyle='#ffbd66';ctx.fillRect(v.x+w*v.scale/2-5,y-4,10,8);ctx.font='10px Segoe UI';
      ctx.fillText(`${key==='first'?'起':'止'} ${roi[key]}${row!==clamped?'（图外）':''}`,Math.max(8,v.x+5),Math.max(13,Math.min(H-6,y+(key==='first'?15:-7))));
    }
    const anchor=Math.max(0,Math.min(h-1,(H/2-v.y)/v.scale)),root=effectiveRoot(this.data,roi,anchor+roi.rootStart);
    if(this.mode.startsWith('root')){
      const handles=[];rootControls(this.data,roi).forEach(([row,mm],index)=>{
        const r=row-roi.rootStart;if(r<0||r>=h)return;
        const x=v.x+effectiveRoot(this.data,roi,row)*v.scale,y=v.y+r*v.scale;handles.push({index,row,x,y,mm});
        ctx.fillStyle='#ffd05b';ctx.strokeStyle='#163246';ctx.lineWidth=2;ctx.beginPath();ctx.arc(x,y,6,0,Math.PI*2);ctx.fill();ctx.stroke();
      });c.dataset.rootHandles=JSON.stringify(handles);
    }else c.dataset.rootHandles='[]';
    if(this.roiVisible&&this.roiOpacity>0&&root!==null&&!this.mode.startsWith('root')){
      ctx.save();ctx.globalAlpha=this.roiOpacity;
      for(const b of boundaries()){
        const x=v.x+(root+b.side*roi[b.key]/sx)*v.scale,y=v.y+anchor*v.scale;if(x<8||x>W-8||y<8||y>H-8)continue;
        ctx.fillStyle=b.key==='half'?'#08d9c2':'#84b7ff';ctx.strokeStyle='#173347';ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.fill();ctx.stroke();
      }
      ctx.restore();
    }
    if(this.row!==null){
      const y=v.y+this.row*v.scale;
      if(y>=0&&y<=H){
        ctx.beginPath();ctx.moveTo(v.x,y);ctx.lineTo(v.x+w*v.scale,y);ctx.strokeStyle='#152d41';ctx.lineWidth=4;ctx.stroke();ctx.strokeStyle='#ff51a2';ctx.lineWidth=2;ctx.stroke();
        ctx.fillStyle='#ff8bc1';ctx.font='11px Segoe UI';ctx.fillText(`截面 ${this.row+roi.rootStart}`,Math.max(8,v.x+6),Math.max(14,Math.min(H-7,y-7)));
      }
    }
    c.dataset.row=this.row===null?'':String(this.row);
    if(active){
      const text=active.key==='root'?`${this.mode==='root-shift'?'整体横移':'局部校正'} · 较原始 ${rootControls(this.data,roi)[active.index][1].toFixed(3)} mm · Esc 取消`:active.side?`${active.side<0?'左':'右'}侧 · ${names[active.key]} ${roi[active.key].toFixed(2)} mm（两侧对称）`:`${names[active.key]} ${roi[active.key]} · 拖动调整监控范围`;
      ctx.font='11px Segoe UI';const width=ctx.measureText(text).width+18;ctx.fillStyle='#10283ded';ctx.fillRect(9,H-32,Math.min(width,W-18),24);ctx.fillStyle='#e7f4fc';ctx.fillText(text,18,H-16);
    }
    c.style.cursor=active?(active.side||active.key==='root'?'ew-resize':'ns-resize'):this.gesture?'grabbing':'grab';
    c.dataset.zoom=(v.scale/(this.baseScale||1)).toFixed(3);c.dataset.activeBoundary=active?(active.side??'range')+':'+active.key:'';
    const viewport=this.getViewport();markViewport(c,viewport);
    this.onView?.({zoom:v.scale/(this.baseScale||1),active:active?names[active.key]:null,viewport});
  }
}
