export function setupCanvas(canvas){
  const rect=canvas.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2);
  canvas.width=Math.round(rect.width*dpr);canvas.height=Math.round(rect.height*dpr);
  const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,rect.width,rect.height);
  return {ctx,w:rect.width,h:rect.height};
}

export function chart(canvas,{x,series,cursor=null,bands=[],root=null}){
  const {ctx,w,h}=setupCanvas(canvas);if(!x?.length||!w)return;
  const pad={l:49,r:18,t:15,b:29},pw=w-pad.l-pad.r,ph=h-pad.t-pad.b;
  const values=series.flatMap(s=>s.values.filter(v=>v!==null&&Number.isFinite(v)));
  if(!values.length){ctx.fillStyle='#93a1af';ctx.font='12px Segoe UI';ctx.fillText('此区域暂无可比较数据',pad.l,h/2);return;}
  let ymin=Math.min(...values),ymax=Math.max(...values);const margin=Math.max((ymax-ymin)*.12,.03);ymin-=margin;ymax+=margin;
  const xmin=x[0],xmax=x.at(-1),px=v=>pad.l+(v-xmin)/Math.max(xmax-xmin,1e-9)*pw,py=v=>pad.t+(ymax-v)/(ymax-ymin)*ph;
  canvas.plotBounds= {left:pad.l,right:w-pad.r,xmin,xmax};
  ctx.save();ctx.beginPath();ctx.rect(pad.l,pad.t,pw,ph);ctx.clip();
  for(const b of bands){ctx.fillStyle=b.color;ctx.fillRect(px(b.start),pad.t,px(b.end)-px(b.start),ph);}
  ctx.restore();
  ctx.font='9px Segoe UI';ctx.lineWidth=1;
  for(let i=0;i<=4;i++){
    const y=ymin+(ymax-ymin)*i/4,yp=py(y);ctx.strokeStyle='#edf1f5';ctx.beginPath();ctx.moveTo(pad.l,yp);ctx.lineTo(w-pad.r,yp);ctx.stroke();ctx.fillStyle='#98a4b0';ctx.textAlign='right';ctx.fillText(y.toFixed(2),pad.l-8,yp+3);
  }
  for(let i=0;i<=5;i++){const v=xmin+(xmax-xmin)*i/5;ctx.fillStyle='#98a4b0';ctx.textAlign='center';ctx.fillText(v.toFixed(1),px(v),h-10);}
  ctx.save();ctx.beginPath();ctx.rect(pad.l,pad.t,pw,ph);ctx.clip();
  if(ymin<0&&ymax>0){ctx.strokeStyle='#c4d0da';ctx.setLineDash([3,3]);ctx.beginPath();ctx.moveTo(pad.l,py(0));ctx.lineTo(w-pad.r,py(0));ctx.stroke();ctx.setLineDash([]);}
  for(const s of series){ctx.strokeStyle=s.color;ctx.lineWidth=1.6;ctx.beginPath();let started=false;for(let i=0;i<s.values.length;i++){const v=s.values[i];if(v===null||!Number.isFinite(v)){started=false;continue;}const xx=px(x[i]),yy=py(v);if(started)ctx.lineTo(xx,yy);else ctx.moveTo(xx,yy);started=true;}ctx.stroke();}
  for(const [v,color] of [[cursor,'#334b62'],[root,'#e3a51d']]){if(v===null)continue;ctx.strokeStyle=color;ctx.lineWidth=1;ctx.setLineDash([4,3]);ctx.beginPath();ctx.moveTo(px(v),pad.t);ctx.lineTo(px(v),h-pad.b);ctx.stroke();ctx.setLineDash([]);}
  ctx.restore();
}
