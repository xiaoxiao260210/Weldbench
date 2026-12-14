import {imageViewport,canvasViewport,sameViewport,markViewport} from './viewport-link.js';
import {displayRatioMode} from './view-orientation.js';
import {populateImageLayers,layerParams,fetchImageLayer,layerCaption} from './image-layers.js';
import {showHeightLegend} from './height-color.js';
import {CloudView} from './scene.js';
import {drawVerticalImage,rowFromImagePoint} from './image-layout.js';
import {chart,setupCanvas} from './charts.js';

const $=id=>document.getElementById(id);
const context=new URLSearchParams(location.search);
const state={catalog:null,data:null,slice:null,row:0,job:'job_18',images:{},generation:0,sliceGeneration:0,query:null};
let comparisonViewport=null,comparisonViewportSyncing=false;
let cloud=null,compareAbort=null,sliceAbort=null,sliceTimer=null;
const fmt=n=>n===null||n===undefined?'—':n.toFixed(3);

async function api(path,signal){const response=await fetch(path,{signal});const body=await response.json();if(!response.ok)throw new Error(body.error||`HTTP ${response.status}`);return body;}

function makeQuery(){const q=new URLSearchParams({job:state.job,run:$('run').value,align:$('align').value,offset:$('offset').value,start:$('root-start').value,weld:$('weld').value,inner:$('inner').value,outer:$('outer').value});for(const key of ['project','seam','batch'])if(context.has(key))q.set(key,context.get(key));return q;}

function renderJobs(){
  const filter=$('job-filter').value.trim().toLowerCase();
  const jobs=state.catalog.jobs.filter(j=>j.name.toLowerCase().includes(filter));
  $('job-count').textContent=state.catalog.jobs.length;
  $('job-list').replaceChildren(...jobs.map(j=>{
    const button=document.createElement('button');button.className=`job ${j.id===state.job?'active':''} ${j.referenceReady?'':'missing'}`;
    button.textContent=j.name;button.dataset.job=j.id;button.setAttribute('aria-pressed',String(j.id===state.job));
    button.title=j.referenceReady?'打开扫描任务':'缺少基准 TIFF';button.append(document.createElement('i'));
    button.onclick=()=>{state.job=j.id;renderJobs();loadComparison();};return button;
  }));
}

async function loadComparison(){
  const gen=++state.generation;state.sliceGeneration++;clearTimeout(sliceTimer);
  compareAbort?.abort();sliceAbort?.abort();compareAbort=new AbortController();
  $('workspace').hidden=false;$('workspace').setAttribute('aria-busy','true');$('error').hidden=true;
  $('shape-info').textContent='';$('cloud-display').disabled=true;$('cloud-ratio').disabled=true;
  $('status').textContent='正在读取与配准…';$('status').className='status';$('job-title').textContent=state.job.replace('job','Job');
  state.query=makeQuery();const query=state.query.toString();
  const record=state.catalog.runs.find(r=>r.id===$('run').value);$('run-time').textContent=record?.time||'';
  try{
    const data=await api(`/api/compare?${query}`,compareAbort.signal);
    const images=await Promise.all(Object.entries(data.images).map(async([key,src])=>{const im=new Image();im.src=src;await im.decode();return [key,im];}));
    if(gen!==state.generation)return;
    comparisonViewport=null;state.data=data;state.images=Object.fromEntries(images);state.layerImages=null;state.slice=null;
    document.querySelector('.source-tag').textContent=data.baseline?.requested>1?`${data.baseline.usable}/${data.baseline.requested} 份平均参考 + 标准根线`:'单样本参考 + 标准根线';
    $('reference-type').textContent=data.baseline?.requested>1?'配准后平均值':'原始样本';
    $('shape-info').textContent=`参考 ${data.shape[1]}×${data.shape[0]} / 实测 ${data.sourceShape[1]}×${data.sourceShape[0]}`;
    const uncertain=!data.mappingVerified ||data.coordinateConfirmed===false||data.baseline?.ready===false||!!data.baseline?.rejected?.length|| ($('align').value!=='raw'&&!data.alignment.image.accepted);
    $('status').textContent=uncertain?'对应关系待复核':'比较已加载';$('status').className=`status ${uncertain?'warn':''}`;
    $('diagnostic-summary').textContent=uncertain?'根线 / 图像对应尚待确认，偏差数值仅作探索；请检查配准详情。':'已加载局部形貌；请结合原始与配准后结果排查潜在变化。';
    $('notes').replaceChildren(...data.notes.map(note=>{const li=document.createElement('li');li.textContent=note;return li;}));
    const a=data.alignment;
    $('registration-info').textContent=`图像：${a.image.method} / ${a.image.accepted?'已采用':'未采用'}${a.image.score!==undefined?'，相关系数 '+a.image.score.toFixed(3):''}；ICP：${a.icp.accepted?'已采用':'未采用'}，fitness ${a.icp.fitness?.toFixed(3)??'—'}，RMSE ${fmt(a.icp.rmseMm)} mm。${a.icp.reason||''}`;
    $('transform-info').textContent=`最终平移 X / Y / Z：${a.translationMm.map(v=>v.toFixed(3)).join(' / ')} mm。刚体变换不改变点间距离；母材自身也可能变化，配准残差不等同于工艺变化。`;
    for(const key of ['weld','left','right']){$(`${key}-stat`).innerHTML=`${fmt(data.metrics[key].after.p95)}<em>mm</em>`;$(`${key}-before`).textContent=`配准前 ${fmt(data.metrics[key].before.p95)} mm · ${data.metrics[key].after.count.toLocaleString()} 点` ;}
    $('overlap-stat').textContent=(data.overlap*100).toFixed(1)+'%';
    const oldMetric=$('metric').value;
    $('metric').replaceChildren(...[['deviation','母材 / 焊缝高度偏差'],['crown','相对两侧母材的凸起变化'],...(data.curves.envelopeExcess?[['envelopeExcess','超出参考样本区间的偏差']]:[]),...Object.entries(data.native).map(([id,c])=>[id,`原软件 · ${c.label}`])].map(([v,label])=>new Option(label,v)));
    if([...$('metric').options].some(o=>o.value===oldMetric))$('metric').value=oldMetric;
    $('scan-row').max=$('row-number').max=data.shape[0]-1;
    cloud?.setData(data,state.images);applyCloudRatio();applyCloudTexture();applyComparisonROI();applyComparisonLayer();
    $('data-source').textContent=`${data.reference} / ${state.job} · ${record.serial} · ${data.weldCount} 条配置焊缝`;
    $('workspace').setAttribute('aria-busy','false');
    selectRow(context.has('row')?Number(context.get('row')):Math.floor(data.shape[0]/2));
  }catch(error){
    if(error.name==='AbortError'||gen!==state.generation)return;
    state.data=null;$('workspace').hidden=true;$('error').hidden=false;$('error').textContent=error.message;
    $('status').textContent='当前任务不可比较';$('status').className='status warn';
    $('diagnostic-summary').textContent='未生成比较结果。请检查源文件或参数后重试。';$('notes').replaceChildren();$('registration-info').textContent='';$('transform-info').textContent='';
  }
}

function drawImages(){
  if(!state.data)return;
  const d=state.data;
  for(const key of ['reference','current','original']){
    const canvas=$(key+'-image'),{ctx,w,h}=setupCanvas(canvas),im=state.layerImages?.[key]||state.images[key];if(!im)continue;
    const view=canvas.imageView||{zoom:1,x:0,y:0};
    let scale=Math.min(w/im.height,h/im.width)*view.zoom,dx=(w-im.height*scale)/2+view.x,dy=(h-im.width*scale)/2+view.y;
    if(key!=='original'&&comparisonLinked()){
      if(!comparisonViewport)comparisonViewport=imageViewport({scale,x:dx,y:dy},w,h);
      const linked=canvasViewport(comparisonViewport,w,h);scale=linked.scale;dx=linked.x;dy=linked.y;
      canvas.imageView={zoom:scale/Math.min(w/im.height,h/im.width),x:dx-(w-im.height*scale)/2,y:dy-(h-im.width*scale)/2};
    }
    const dw=im.height*scale,dh=im.width*scale;
    markViewport(canvas,imageViewport({scale,x:dx,y:dy},w,h));
    canvas.imageBounds={x:dx,y:dy,w:dw,h:dh};ctx.save();ctx.translate(dx,dy);drawVerticalImage(ctx,im,0,0,dw,dh);
    const iw=dw,ih=dh;
    if(key==='original'){ctx.restore();canvas.dataset.row=state.row;canvas.dataset.layer=state.layerImages?$('comparison-image-layer').value:'original';continue;}
    if(d.seamRange){const a=Math.max(0,d.seamRange[0])/(d.shape[0]-1)*ih,b=Math.max(0,d.seamRange[1])/(d.shape[0]-1)*ih;ctx.fillStyle='#0b1c4288';ctx.fillRect(0,0,iw,a);ctx.fillRect(0,b,iw,ih-b);}
    const trace=(offset,color,dashed=false)=>{
      ctx.strokeStyle=color;ctx.lineWidth=offset===0?1.6:1;ctx.setLineDash(dashed?[4,3]:[]);ctx.beginPath();let active=false;
      d.rootX.forEach((x,i)=>{if(x===null){active=false;return;}const xx=(x+offset/d.scales[0])/(d.shape[1]-1)*iw,yy=i/Math.max(d.shape[0]-1,1)*ih;if(active)ctx.lineTo(xx,yy);else ctx.moveTo(xx,yy);active=true;});ctx.stroke();ctx.setLineDash([]);
    };
    trace(0,'#ffd05b');ctx.save();ctx.globalAlpha=$('comparison-roi-visible').checked?Number($('comparison-roi-opacity').value)/100:0;for(const v of [-d.roi.weld,d.roi.weld])trace(v,'#08cbbb');for(const v of [-d.roi.inner,-d.roi.outer,d.roi.inner,d.roi.outer])trace(v,'#79a8f5',true);ctx.restore();
    const y=state.row/Math.max(d.shape[0]-1,1)*ih;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(iw,y);ctx.strokeStyle='#152d41';ctx.lineWidth=4;ctx.stroke();ctx.strokeStyle='#ff51a2';ctx.lineWidth=2;ctx.stroke();ctx.restore();
    canvas.dataset.row=state.row;canvas.dataset.layer=state.layerImages?$('comparison-image-layer').value:'original';
  }
  syncCloudViewport();
}

function drawTrend(){
  const d=state.data;if(!d)return;const metric=$('metric').value;
  let series;
  if(metric==='deviation')series=[{label:'焊缝',color:'#049d91',values:d.curves.weld},{label:'左母材',color:'#6485c4',values:d.curves.left},{label:'右母材',color:'#b48856',values:d.curves.right}];
  else if(metric==='crown')series=[{label:'局部凸起变化（试算）',color:'#049d91',values:d.curves.crown}];
  else if(metric==='envelopeExcess')series=[{label:'超出5%–95%参考区间的偏差',color:'#b47724',values:d.curves.envelopeExcess}];
  else series=[{label:d.native[metric].label+'（实测软件）',color:'#049d91',values:d.native[metric].values}];
  chart($('trend-chart'),{x:Array.from({length:d.shape[0]},(_,i)=>i*d.scales[1]),series,cursor:state.row*d.scales[1]});
  $('trend-legend').replaceChildren(...series.map(s=>{const span=document.createElement('span'),i=document.createElement('i');i.style.background=s.color;span.append(i,document.createTextNode(s.label));return span;}));
  const small=document.createElement('small');small.textContent=metric==='deviation'?'行内高度差中位数 / mm':metric==='crown'?'焊缝中值 − 两侧母材中值均值':metric==='envelopeExcess'?'相对参考区间边界 / mm':'基准无此测量曲线 · 保留真实零值';$('trend-legend').append(small);
  $('trend-chart').dataset.row=state.row;
}

function drawSection(){
  const s=state.slice,d=state.data;if(!s||!d)return;
  const root=s.rootX===null?null:s.rootX*d.scales[0];const bands=[];
  if(root!==null){for(const [a,b] of [[-d.roi.outer,-d.roi.inner],[d.roi.inner,d.roi.outer]])bands.push({start:root+a,end:root+b,color:'#edf2fa'});bands.push({start:root-d.roi.weld,end:root+d.roi.weld,color:'#e8f6f1'});}
  chart($('section-chart'),{x:s.x,series:[...(s.referenceLower?[{color:'#b4c9e1',values:s.referenceLower},{color:'#b4c9e1',values:s.referenceUpper}]:[]),{color:'#64748b',values:s.reference},{color:'#089c91',values:s.current}],bands,root});
  $('section-chart').dataset.row=s.row;
}

function selectRow(value){
  if(!state.data)return;
  state.row=Math.max(0,Math.min(state.data.shape[0]-1,Math.round(Number(value)||0)));
  $('scan-row').value=$('row-number').value=state.row;
  $('position-label').textContent=(state.row*state.data.scales[1]).toFixed(2)+' mm';
  const source=state.data.sourceRows[state.row];$('source-row').textContent=`实测行 ${source===null?'无对应':Math.round(source)}`;
  drawImages();drawTrend();cloud?.setRow(state.row);
  state.slice=null;const {ctx,w,h}=setupCanvas($('section-chart'));ctx.fillStyle='#94a3b8';ctx.font='11px Segoe UI';ctx.fillText('读取对应截面…',45,h/2);
  clearTimeout(sliceTimer);sliceAbort?.abort();const gen=++state.sliceGeneration,comparison=state.generation;
  sliceTimer=setTimeout(async()=>{
    sliceAbort=new AbortController();const q=new URLSearchParams(state.query);q.set('row',state.row);
    try{const s=await api('/api/slice?'+q,sliceAbort.signal);if(gen!==state.sliceGeneration||comparison!==state.generation)return;state.slice=s;drawSection();cloud?.setRow(s.row,s);}
    catch(e){if(e.name!=='AbortError'&&gen===state.sliceGeneration){const {ctx,h}=setupCanvas($('section-chart'));ctx.fillStyle='#ab6650';ctx.fillText(e.message,30,h/2);}}
  },50);
}

let comparisonLayerGeneration=0;
async function applyComparisonLayer(){
  const gen=++comparisonLayerGeneration,d=state.data,key=$('comparison-image-layer').value,note=$('comparison-layer-note');
  state.layerImages=null;state.layerInfo=null;if(!d)return;cloud?.setTextureImages(state.images);drawImages();updateTextureCaption();
  if(key==='original'){note.textContent='滚轮缩放 · 拖动平移 · 点击定位；像素等比例';return;}note.textContent='正在计算导数图…';
  try{
    const pairs=await Promise.all(['reference','current','original'].map(async view=>{const q=new URLSearchParams(state.query);for(const [k,v]of Object.entries({...layerParams(key),view}))q.set(k,v);return [view,await fetchImageLayer('/api/image-layer?'+q)];}));
    if(gen!==comparisonLayerGeneration||state.data!==d)return;const images=Object.fromEntries(pairs.map(([k,v])=>[k,v.image]));cloud?.setTextureImages(images,key);state.layerImages=images;state.layerInfo=pairs.find(([k])=>k==='current')[1].info;updateTextureCaption();note.textContent=layerCaption(pairs.find(([k])=>k==='current')[1].info)+' · 逐图色标，颜色勿跨图比值';drawImages();
  }catch(error){if(gen!==comparisonLayerGeneration||state.data!==d)return;$('comparison-image-layer').value='original';updateTextureCaption();note.textContent=error.message;}
}
function applyComparisonROI(){cloud?.setROIVisibility($('comparison-roi-visible').checked,Number($('comparison-roi-opacity').value)/100);drawImages();}
function comparisonLinked(){return $('cloud-ratio').value==='image'&&$('cloud-viewport-link').checked;}
function syncCloudViewport(force=false){
  if(comparisonViewportSyncing||!comparisonLinked()||!state.data||cloud?.ratioMode!=='image'||!comparisonViewport)return;
  if(!force&&sameViewport(comparisonViewport,cloud.imageViewport.state))return;
  cloud.setImageViewport(comparisonViewport);
}
function applyComparisonViewport(view,fromCloud=false){
  if(!state.data||!comparisonLinked()||!view)return;
  const c=$('reference-image'),base=Math.min(c.clientWidth/state.data.shape[1],c.clientHeight/state.data.shape[0]);
  const applied={...view,spanRows:Math.max(c.clientHeight/(base*16),Math.min(c.clientHeight/(base*.5),view.spanRows))};
  comparisonViewportSyncing=true;
  try{comparisonViewport=applied;drawImages();if(!fromCloud||!sameViewport(view,applied))cloud?.setImageViewport(applied);}finally{comparisonViewportSyncing=false;}
}
function receiveComparisonViewport(view){applyComparisonViewport(view,true);}
function applyCloudRatio(){const input=$('cloud-ratio'),link=$('cloud-viewport-link');input.disabled=!cloud||!state.data;link.disabled=input.disabled||input.value!=='image';cloud?.setViewportLinked(link.checked);cloud?.setRatioMode(input.value);}
function updateTextureCaption(){
  const name=$('comparison-image-layer').selectedOptions[0]?.textContent||'强度原图';
  $('cloud-texture-legend').textContent=state.layerImages?'同步二维：'+name+' · '+layerCaption(state.layerInfo)+' · 逐图色标':'同步二维：强度原图（实测已投影到基准坐标）· 颜色不代表高度偏差';
}
function applyCloudTexture(){
  const input=$('cloud-display');input.disabled=!cloud||!state.data;
  try{cloud?.setDisplayMode(input.value);}
  catch(error){input.value='deviation';cloud?.setDisplayMode('deviation');$('error').hidden=false;$('error').textContent='表面着色不可用：'+error.message;}
  updateTextureCaption();$('cloud-color-legend').hidden=input.value!=='deviation';$('cloud-texture-legend').hidden=input.value!=='texture';
  showHeightLegend($('cloud-height-legend'),cloud?.heightRange,input.value==='height');
  try{localStorage.setItem('weldbench.detail.display3d',input.value);}catch{}
}
function wire(){
  try{$('cloud-ratio').value=displayRatioMode(localStorage.getItem('weldbench.detail.ratio3d'));}catch{}
  try{$('cloud-viewport-link').checked=localStorage.getItem('weldbench.detail.viewportLinked')!=='false';}catch{}
  $('cloud-viewport-link').onchange=()=>{comparisonViewport=null;cloud?.setViewportLinked($('cloud-viewport-link').checked);drawImages();syncCloudViewport(true);try{localStorage.setItem('weldbench.detail.viewportLinked',String($('cloud-viewport-link').checked));}catch{}};
  $('cloud-ratio').onchange=()=>{const c=$('reference-image'),b=c.imageBounds;if($('cloud-ratio').value==='image'&&b&&state.data)comparisonViewport=imageViewport({x:b.x,y:b.y,scale:b.h/state.data.shape[0]},c.clientWidth,c.clientHeight);applyCloudRatio();drawImages();syncCloudViewport(true);try{localStorage.setItem('weldbench.detail.ratio3d',$('cloud-ratio').value);}catch{}};

  populateImageLayers($('comparison-image-layer'));
  try{const pref=JSON.parse(localStorage.getItem('weldbench.detail.roiView')||'{}');$('comparison-roi-visible').checked=pref.visible!==false;$('comparison-roi-opacity').value=pref.opacity??100;$('comparison-image-layer').value=localStorage.getItem('weldbench.detail.imageLayer')||'original';}catch{}
  $('comparison-image-layer').onchange=()=>{$('cloud-display').value='texture';applyCloudTexture();try{localStorage.setItem('weldbench.detail.imageLayer',$('comparison-image-layer').value);}catch{}applyComparisonLayer();};
  const roiChanged=()=>{applyComparisonROI();try{localStorage.setItem('weldbench.detail.roiView',JSON.stringify({visible:$('comparison-roi-visible').checked,opacity:Number($('comparison-roi-opacity').value)}));}catch{}};
  $('comparison-roi-visible').onchange=roiChanged;$('comparison-roi-opacity').oninput=roiChanged;

  try{$('cloud-display').value=localStorage.getItem('weldbench.detail.display3d')??(localStorage.getItem('weldbench.detail.texture3d')==='true'?'texture':'deviation');}catch{}
  $('cloud-display').onchange=applyCloudTexture;
  for(const key of ['reference','current','original']){
    const c=$(key+'-image');let drag=null;
    c.onwheel=e=>{e.preventDefault();
      if(key!=='original'&&comparisonLinked()&&comparisonViewport){
        const r=c.getBoundingClientRect(),old=canvasViewport(comparisonViewport,r.width,r.height),x=e.clientX-r.left,y=e.clientY-r.top;
        const base=Math.min(r.width/state.data.shape[1],r.height/state.data.shape[0]),scale=Math.max(base*.5,Math.min(base*16,old.scale*Math.exp(-e.deltaY*.002)));
        applyComparisonViewport(imageViewport({scale,x:x-(x-old.x)/old.scale*scale,y:y-(y-old.y)/old.scale*scale},r.width,r.height));return;
      }
      const v=c.imageView||{zoom:1,x:0,y:0};v.zoom=Math.max(1,Math.min(16,v.zoom*Math.exp(-e.deltaY*.002)));c.imageView=v;drawImages();};
    c.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,moved:false};c.setPointerCapture(e.pointerId);};
    c.onpointermove=e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>4)drag.moved=true;if(!drag.moved)return;
      if(key!=='original'&&comparisonLinked()&&comparisonViewport){const v=canvasViewport(comparisonViewport,c.clientWidth,c.clientHeight);applyComparisonViewport(imageViewport({...v,x:v.x+dx,y:v.y+dy},c.clientWidth,c.clientHeight));}
      else{const v=c.imageView||{zoom:1,x:0,y:0};v.x+=dx;v.y+=dy;c.imageView=v;drawImages();}
      drag.x=e.clientX;drag.y=e.clientY;};
    c.onpointerup=()=>{c.wasDragged=drag?.moved;drag=null;};
  }
  $('image-fit').onclick=()=>{comparisonViewport=null;for(const key of ['reference','current','original'])$(key+'-image').imageView=null;drawImages();syncCloudViewport(true);};
  $('run').onchange=loadComparison;$('align').onchange=loadComparison;
  $('apply').onclick=()=>{document.querySelector('.settings').open=false;loadComparison();};
  $('job-filter').oninput=renderJobs;
  $('scan-row').oninput=e=>selectRow(e.target.value);$('row-number').oninput=e=>{if(e.target.value!=='')selectRow(e.target.value);};
  $('metric').onchange=drawTrend;
  for(const key of ['reference','current'])$(key+'-image').onclick=e=>{if(!state.data||e.currentTarget.wasDragged)return;const r=e.currentTarget.getBoundingClientRect(),row=rowFromImagePoint(e.clientX-r.left,e.clientY-r.top,e.currentTarget.imageBounds,state.data.shape[0]);if(row!==null)selectRow(row);};
  $('trend-chart').onclick=e=>{if(!state.data)return;const r=e.currentTarget.getBoundingClientRect(),b=e.currentTarget.plotBounds;if(b)selectRow(((e.clientX-r.left-b.left)/(b.right-b.left))*(state.data.shape[0]-1));};
  $('reset-view').onclick=()=>{cloud?.reset();if(comparisonLinked()){comparisonViewport=null;for(const key of ['reference','current'])$(key+'-image').imageView=null;drawImages();syncCloudViewport(true);}};$('cloud-toggle').onclick=e=>{if(cloud)e.target.textContent=cloud.toggle()?'叠加':'仅实测';};
  new ResizeObserver(()=>{drawImages();drawTrend();drawSection();}).observe($('workspace'));
}

async function boot(){
  try{cloud=new CloudView($('scene'),selectRow,receiveComparisonViewport);}catch(e){$('scene').textContent='Three.js 无法创建 WebGL 上下文：'+e.message;}
  wire();
  try{state.catalog=await api('/api/catalog?'+context);$('reference-name').textContent=state.catalog.reference;
    $('run').replaceChildren(...state.catalog.runs.map(r=>new Option(r.serial,r.id)));
    if(!state.catalog.runs.length)throw new Error('数据目录中没有带日期的实测记录');
    if(!state.catalog.jobs.some(j=>j.id===state.job))state.job=state.catalog.jobs[0]?.id;
    if(context.has('project')){
      const p=await api('/api/project?id='+context.get('project'));let seams=p.seams;
      if(context.has('batch'))seams=p.batches.find(b=>b.id===context.get('batch')).snapshot;
      const s=seams.find(s=>s.id===context.get('seam'));state.job=s.job;
      if(context.has('run'))$('run').value=context.get('run');
      $('align').value=s.align;$('offset').value=s.offset;$('root-start').value=s.rootStart;$('weld').value=s.half;$('inner').value=s.inner;$('outer').value=s.outer;
      document.querySelector('.settings').hidden=true;$('align').disabled=true;
      $('job-list').hidden=true;$('job-filter').hidden=true;
      $('data-source').textContent=s.label;
      document.querySelector('.top-title').textContent=s.label+' · 历史配置复核';
      document.querySelector('.part-image').src='/api/task-image?'+context;
    }else renderJobs();await loadComparison();
  }catch(e){$('workspace').hidden=true;$('error').hidden=false;$('error').textContent=e.message;$('status').textContent='数据加载失败';}
}
boot();
