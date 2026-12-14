import {sameViewport} from './viewport-link.js';
import {displayRatioMode} from './view-orientation.js';
import {populateImageLayers,layerParams,fetchImageLayer,layerCaption} from './image-layers.js';
import {showHeightLegend} from './height-color.js';
import {clampSectionRow} from './section-marker.js';
import {chart} from './charts.js';
import {rangeFromBoundary} from './monitor-regions.js';
import {fieldDefinitions,fieldProvenance} from './config-fields.js';
import {RoiEditor} from './roi-editor.js';
import {ReferenceView} from './reference-view.js';
import {groupsFor,selectGroups} from './assessment.js';
const $=id=>document.getElementById(id), labels={pending:'待确认',confirmed:'已确认',excluded:'已排除',review:'待复核',suspect:'疑似变化',within:'阈值内',error:'无法分析'};
let project=null,seam=null,preview=null,page='home',batchId=null,poll=null,previewGeneration=0;
let rootCorrections=[],rootUnlocked=false,inspectionRow=null;
let selectedReferences=[],selectedFolders=[],folderStart='';
const num=x=>x==null?'—':x.toFixed(3);
async function api(url,body){const r=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const v=await r.json();if(!r.ok)throw Error(v.error);return v;}
function message(text,good=false){$('message').hidden=false;$('message').textContent=text;$('message').className=good?'good':'';}
function guarded(fn){return async(...args)=>{try{await fn(...args);}catch(e){message(e.message);}};}
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
let projectList=[],openGeneration=0,deleteTarget=null;
let workspace={active:null,projects:{}};
try{workspace=JSON.parse(localStorage.getItem('weldbench.workspace.v1')||'null')||workspace;}catch{}
function uiState(){return project?(workspace.projects[project.id]??={}):null;}
function persistUI(){try{localStorage.setItem('weldbench.workspace.v1',JSON.stringify(workspace));}catch{}}
function remember(){
  if(!project)return;const u=uiState();workspace.active=project.id;
  if(page!=='home')u.page=page;u.seam=seam?.id;u.filter=$('seam-filter').value;u.batch=$('batch-select').value||batchId;
  u.filters=Object.fromEntries(['assessment-query','assessment-state','assessment-region','assessment-sort'].map(id=>[id,$(id).value]));
  persistUI();
}
function captureEditor(){
  if(!project||!seam)return;const u=uiState();u.drafts??={};
  u.drafts[seam.id]={fields:Object.fromEntries(fields.map(([k])=>[k,$('field-'+k).value])),rootCorrections:rootCorrections.map(p=>[...p]),status:$('confirmation').value,coordinate:$('coordinateConfirmed').checked,reason:$('reason').value};remember();renderProgress();
}
function captureReview(){
  if(!project||!$('review-record').value)return;const u=uiState();u.reviews??={};
  u.reviews[($('batch-select').value||'')+'/'+$('review-record').value]={conclusion:$('review-conclusion').value,note:$('review-note').value};persistUI();
}
function captureWorkspace(){if(page==='editor')captureEditor();if(page==='evaluation')captureReview();remember();}
function show(name){
  page=name;for(const n of ['home','editor','batch','evaluation'])$(n+'-page').hidden=n!==name;$('message').hidden=true;
  $('project-nav').hidden=!project;$('resume-bar').hidden=!project||name!=='home';
  if(project){$('resume-name').textContent='当前项目：'+project.name;renderProgress();if(name==='batch')renderBatch();if(name==='evaluation')renderEvaluation();}
  for(const b of document.querySelectorAll('[data-page]'))b.classList.toggle('active',b.dataset.page===name);
  history.replaceState(null,'',project?`?project=${project.id}&page=${name}`:'/');remember();
}
async function refreshProjects(){
  projectList=await api('/api/projects');const value=project?.id||'';
  $('project-switch').replaceChildren(new Option(projectList.length?'选择项目':'暂无已有项目',''),...projectList.map(p=>new Option(p.name+' · '+p.updated.replace('T',' '),p.id)));
  $('project-switch').value=value;
}
async function home(){captureWorkspace();show('home');await refreshProjects();}
async function open(id,targetPage){
  if(project?.id===id){if(page==='home')show(uiState().page||'editor');return;}
  captureWorkspace();const gen=++openGeneration;const next=await api('/api/project?id='+id);if(gen!==openGeneration)return;
  clearTimeout(poll);++previewGeneration;project=next;const u=uiState();seam=null;preview=null;reviewBatch=null;
  $('project-nav').hidden=false;$('project-name').textContent=project.name;$('seam-filter').value=u.filter||'';
  batchId=u.batch||null;$('batch-select').replaceChildren();
  for(const [key,value] of Object.entries(u.filters||{}))if($(key))$(key).value=value;
  $('project-switch').value=id;
  const selected=project.seams.find(s=>s.id===u.seam)||project.seams[0];
  const nextPage=targetPage||u.page||'editor';
  show(nextPage);await selectSeam(selected.id);if(gen!==openGeneration)return;remember();schedule();
}
async function renderManager(){
  await refreshProjects();const deleted=await api('/api/projects/deleted');
  const item=(p,removed=false)=>{
    const row=el('div',undefined,'manager-item'),info=el('div');info.append(el('strong',p.name),el('small',`v${p.version} · ${p.updated}${project?.id===p.id?' · 当前项目':''}`));
    const actions=el('div',undefined,'manager-actions');
    if(removed){const restore=el('button','恢复');restore.onclick=guarded(async()=>{await api('/api/project/restore',{id:p.id});await renderManager();message('项目已恢复。',true);});actions.append(restore);}
    else{
      const enter=el('button','切换');enter.onclick=guarded(async()=>{$('project-manager').close();await open(p.id,page==='home'?undefined:page);});
      const del=el('button','删除','danger');del.onclick=()=>{deleteTarget=p;$('delete-project-name').textContent='确定删除“'+p.name+'”？';$('delete-project-dialog').showModal();};actions.append(enter,del);
    }
    row.append(info,actions);return row;
  };
  $('manager-list').replaceChildren(...(projectList.length?projectList.map(p=>item(p)):[el('p','暂无已有项目。','note')]));
  $('deleted-projects').replaceChildren(...(deleted.length?deleted.map(p=>item(p,true)):[el('p','最近删除为空。','note')]));
}
$('project-switch').onchange=guarded(async e=>{if(e.target.value)await open(e.target.value,page==='home'?undefined:page);});
$('manage-projects').onclick=guarded(async()=>{captureWorkspace();await renderManager();$('project-manager').showModal();});
$('close-manager').onclick=()=>$('project-manager').close();$('cancel-delete').onclick=()=>$('delete-project-dialog').close();
$('confirm-delete').onclick=guarded(async()=>{
  if(!deleteTarget)return;const id=deleteTarget.id;await api('/api/project/delete',{id});$('delete-project-dialog').close();
  if(project?.id===id){++openGeneration;++previewGeneration;clearTimeout(poll);project=null;seam=null;preview=null;workspace.active=null;persistUI();show('home');}
  await renderManager();message('项目已移入最近删除，原始数据保留。',true);
});
document.querySelector('.brand').onclick=guarded(async e=>{e.preventDefault();await home();});
$('new-project').onclick=guarded(home);$('resume-project').onclick=()=>show(uiState()?.page||'editor');
function renderProgress(){const done=project.seams.filter(s=>s.status!=='pending').length;$('progress-label').textContent=`${done} / ${project.seams.length} 条已处理`;}
function renderSeams(){const query=$('seam-filter').value.toLowerCase();$('seams').replaceChildren(...project.seams.filter(s=>s.label.toLowerCase().includes(query)).map(s=>{const b=el('button',s.label,`seam ${s.id===seam?.id?'active':''}`);b.append(el('small',labels[s.status]));b.onclick=guarded(()=>selectSeam(s.id));return b;}));renderProgress();}
const fields=fieldDefinitions;
for(const [key,label,type,group] of fields){const l=el('label'),title=el('span',label);title.id='label-'+key;l.append(title);let input;if(type==='offset'||type==='align'){input=el('select');for(const [v,t] of type==='offset'?[['32768','32768（待核实）'],['0','0']]:[['icp','图像 + 刚体 ICP'],['image','图像刚体配准'],['raw','未配准']])input.append(new Option(t,v));}else{input=el('input');input.type='number';input.step=['first','last','rootStart'].includes(key)?'1':['half','inner','outer'].includes(key)?'any':'0.1';input.required=true;}input.id='field-'+key;input.setAttribute('aria-labelledby','label-'+key);input.setAttribute('aria-describedby','origin-'+key);input.oninput=()=>drawPreview();const hint=el('small',undefined,'field-provenance');hint.id='origin-'+key;l.append(input,hint);$(group==='roi'?'fields':'fields-'+group).append(l);}
async function selectSeam(id){if(seam&&seam.id!==id&&page==='editor')captureEditor();seam=project.seams.find(s=>s.id===id);$('seam-picker').open=false;$('seam-current').textContent=seam.label;renderSeams();$('seam-title').textContent=seam.label;$('source-info').textContent='原始数据保留；监控区域和分析规则保存到当前项目，供后续批量分析使用。';for(const [k] of fields)$('field-'+k).value=seam[k];$('confirmation').value=seam.status;$('coordinateConfirmed').checked=seam.coordinateConfirmed;$('reason').value=seam.reason;const draft=uiState()?.drafts?.[id];if(draft){for(const [k,value] of Object.entries(draft.fields))$('field-'+k).value=value;$('confirmation').value=draft.status;$('coordinateConfirmed').checked=draft.coordinate;$('reason').value=draft.reason;}rootCorrections=(draft?.rootCorrections??seam.rootCorrections??[]).map(p=>[...p]);inspectionRow=uiState()?.sectionRows?.[id]??null;$('reference-display').value=uiState()?.display3d??(uiState()?.texture3d?'texture':'regions');$('reference-image-layer').value=uiState()?.imageLayer||'original';$('reference-ratio').value=displayRatioMode(uiState()?.ratio3d);$('reference-viewport-link').checked=uiState()?.viewportLinked!==false;$('reference-roi-visible').checked=uiState()?.roiView?.visible!==false;$('reference-roi-opacity').value=uiState()?.roiView?.opacity??100;setRootEditing(false);setImportEditing(false);$('advanced-settings').open=false;resetCompactPanels();remember();preview=null;$('preview-note').textContent='正在载入基准…';const gen=++previewGeneration;drawPreview();try{const v=await api(`/api/preview?project=${project.id}&seam=${id}`);const im=new Image();im.src=v.image;await im.decode();if(gen!==previewGeneration)return;preview={...v,im};drawPreview();applyReferenceLayer();$('preview-note').textContent=`基准 ${v.shape[1]}×${v.shape[0]} · XML ${v.height} 行${v.shape[0]!==v.height?' · 尺寸不同，坐标待核实':''}${v.baseline?.requested>1?` · 参考 ${v.baseline.usable}/${v.baseline.requested} 份可用`:''}`;}catch(e){if(gen!==previewGeneration)return;$('preview-note').textContent=e.message+'；可填写原因明确排除。';}}
const getROI=()=>Object.fromEntries(['half','inner','outer','rootStart','first','last'].map(k=>[k,Number($('field-'+k).value)]).concat([['rootCorrections',rootCorrections],['rangeMode','continuous']]));
const changeROI=roi=>{for(const k of ['half','inner','outer','first','last'])$('field-'+k).value=roi[k];rootCorrections=roi.rootCorrections||[];captureEditor();drawPreview();};
let referenceView,referenceViewportSyncing=false;
const roiEditor=new RoiEditor($('preview'),{
  getROI,onChange:changeROI,onRow:selectInspectionRow,
  onView:({zoom,viewport})=>{$('preview-zoom').textContent=Math.round(zoom*100)+'%';syncReferenceViewport(viewport);}
});
try{referenceView=new ReferenceView($('reference-cloud'),{getROI,onChange:changeROI,onRow:selectInspectionRow,onViewport:receiveReferenceViewport,onStatus:text=>$('reference-status').textContent=text});}
catch(e){$('reference-status').textContent='三维视图不可用：'+e.message;}
function drawPreview(){if(!preview)$('reference-layer-note').hidden=true;roiEditor.setData(preview);referenceView?.setData(preview);applyReferenceRatio();applyReferenceROI();applyReferenceTexture();syncInspectionRow();renderRootState();renderConfiguration();syncReferenceViewport();}
populateImageLayers($('reference-image-layer'));
let referenceLayerGeneration=0;
async function applyReferenceLayer(){
  const gen=++referenceLayerGeneration,v=preview,key=$('reference-image-layer').value,note=$('reference-layer-note');
  if(!v){note.hidden=true;return;}referenceView?.setTextureImage(v.im);roiEditor.setImage(v.im);$('preview').dataset.layer='original';
  if(key==='original'){note.hidden=true;return;}
  note.hidden=false;note.textContent='正在计算导数图…';
  const query=new URLSearchParams({project:project.id,seam:seam.id,...layerParams(key)});
  try{const result=await fetchImageLayer('/api/reference-layer?'+query);if(gen!==referenceLayerGeneration||preview!==v)return;referenceView?.setTextureImage(result.image,key);roiEditor.setImage(result.image);$('preview').dataset.layer=key;note.textContent=layerCaption(result.info);}
  catch(error){if(gen!==referenceLayerGeneration||preview!==v)return;$('reference-image-layer').value='original';$('preview').dataset.layer='original';note.textContent=error.message;}
}
$('reference-image-layer').onchange=()=>{$('reference-display').value='texture';applyReferenceTexture();if(project){uiState().imageLayer=$('reference-image-layer').value;uiState().display3d='texture';persistUI();}applyReferenceLayer();};
function applyReferenceROI(){const visible=$('reference-roi-visible').checked,opacity=Number($('reference-roi-opacity').value)/100;roiEditor.setROIVisibility(visible,opacity);referenceView?.setROIVisibility(visible,opacity);}
function rememberReferenceROI(){applyReferenceROI();if(project){uiState().roiView={visible:$('reference-roi-visible').checked,opacity:Number($('reference-roi-opacity').value)};persistUI();}}
$('reference-roi-visible').onchange=rememberReferenceROI;$('reference-roi-opacity').oninput=rememberReferenceROI;
function revealReferenceROI(){if(!$('reference-roi-visible').checked||!Number($('reference-roi-opacity').value)){$('reference-roi-visible').checked=true;$('reference-roi-opacity').value=100;rememberReferenceROI();}}
function syncReferenceViewport(view=roiEditor.getViewport(),force=false){
  if(referenceViewportSyncing||!$('reference-viewport-link').checked||!preview||referenceView?.data!==preview||referenceView?.ratioMode!=='image'||!view)return;
  if(!force&&sameViewport(view,referenceView.imageViewport.state))return;
  referenceViewportSyncing=true;try{referenceView.setImageViewport(view);}finally{referenceViewportSyncing=false;}
}
function receiveReferenceViewport(view){
  if(referenceViewportSyncing||!$('reference-viewport-link').checked||!preview||referenceView?.ratioMode!=='image')return;
  referenceViewportSyncing=true;try{roiEditor.setViewport(view);const applied=roiEditor.getViewport();if(!sameViewport(view,applied))referenceView.setImageViewport(applied);}finally{referenceViewportSyncing=false;}
}
function applyReferenceRatio(){const input=$('reference-ratio'),link=$('reference-viewport-link');input.disabled=!preview||!referenceView;link.disabled=input.disabled||input.value!=='image';referenceView?.setViewportLinked(link.checked);referenceView?.setRatioMode(input.value);}
$('reference-ratio').onchange=()=>{applyReferenceRatio();syncReferenceViewport(undefined,true);if(project){uiState().ratio3d=$('reference-ratio').value;persistUI();}};
$('reference-viewport-link').onchange=()=>{referenceView?.setViewportLinked($('reference-viewport-link').checked);syncReferenceViewport(undefined,true);if(project){uiState().viewportLinked=$('reference-viewport-link').checked;persistUI();}};
function applyReferenceTexture(){
  const input=$('reference-display');input.disabled=!preview||!referenceView;
  try{referenceView?.setDisplayMode(input.value);}
  catch(error){input.value='regions';referenceView?.setDisplayMode('regions');message('表面着色不可用：'+error.message);}
  showHeightLegend($('reference-height-legend'),referenceView?.heightRange,input.value==='height'&&!!preview);
}
$('reference-display').onchange=()=>{applyReferenceTexture();if(project){uiState().display3d=$('reference-display').value;persistUI();}};
function syncInspectionRow(){
  const input=$('preview-section-row');input.disabled=$('preview-section-center').disabled=!preview;
  if(!preview){roiEditor.setRow(null);referenceView?.setRow(null);input.value='';$('preview-section-position').textContent='';return;}
  const h=preview.shape[0],roi=getROI();inspectionRow=clampSectionRow(inspectionRow,h);
  if(inspectionRow===null)inspectionRow=clampSectionRow((clampSectionRow(roi.first-roi.rootStart,h)+clampSectionRow(roi.last-roi.rootStart,h))/2,h);
  input.max=h-1;input.value=inspectionRow;roiEditor.setRow(inspectionRow);referenceView?.setRow(inspectionRow);
  $('preview-section-position').textContent=`根线行 ${inspectionRow+roi.rootStart} · ${(inspectionRow*preview.scales[1]).toFixed(2)} mm`;
}
function selectInspectionRow(row){
  if(!preview)return;inspectionRow=clampSectionRow(row,preview.shape[0]);if(inspectionRow===null)return;
  syncInspectionRow();const u=uiState();u.sectionRows??={};u.sectionRows[seam.id]=inspectionRow;persistUI();
}
$('preview-section-row').oninput=e=>{if(e.target.value!=='')selectInspectionRow(e.target.value);};
$('preview-section-row').onchange=()=>syncInspectionRow();
$('preview-section-center').onclick=()=>roiEditor.centerRow();
function setImportEditing(enabled){
  $('import-fieldset').disabled=!enabled;$('edit-import-settings').setAttribute('aria-pressed',String(enabled));
  $('edit-import-settings').textContent=enabled?'锁定导入参数':'编辑导入参数';$('import-lock-status').textContent=enabled?'编辑中':'已锁定';
}
$('edit-import-settings').onclick=()=>setImportEditing($('import-fieldset').disabled);
function resetCompactPanels(){
  for(const id of ['source-settings','rules-settings','crop-settings'])$(id).open=false;
  $('confirmation-notes').open=$('confirmation').value==='excluded';$('config-scroll').scrollTop=0;
}
function renderCompactSummary(){
  const first=$('field-first').value,last=$('field-last').value,d=preview?.defaults;
  const inherited=d&&Number(first)===d.first&&Number(last)===d.last;
  $('crop-summary').textContent=`${first||'—'}–${last||'—'} · 连续`;
  for(const [id,key] of [['range-start-segment','first'],['range-end-segment','last']]){
    const select=$(id),value=$('field-'+key).value,edge=key==='first'?'start':'end',segments=preview?.segments||[];
    select.replaceChildren(new Option('手动：'+(value||'—'),''),...segments.map((segment,i)=>new Option(`第${i+1}段 · ${segment.start}–${segment.end}`,String(i))));
    const index=segments.findIndex(segment=>segment[edge]===Number(value));select.value=index<0?'':String(index);select.disabled=!segments.length;
  }
  $('crop-summary').classList.toggle('custom-crop',!inherited&&!!d);
  const mode={icp:'图像 + ICP',image:'图像配准',raw:'未配准'}[$('field-align').value];
  $('rules-summary').textContent=`${mode} · ${$('field-threshold').value||'—'} / ${$('field-plateThreshold').value||'—'} mm`;
  $('note-summary').textContent=$('reason').value.trim()?'已填写':'';
  $('reason').required=$('confirmation').value==='excluded';
}
for(const [id,key] of [['range-start-segment','first'],['range-end-segment','last']])$(id).onchange=()=>{if(!preview||$(id).value==='')return;const segment=preview.segments[Number($(id).value)];if(segment)changeROI(rangeFromBoundary(getROI(),segment,key));};
$('confirmation').addEventListener('change',()=>{if($('confirmation').value==='excluded')$('confirmation-notes').open=true;renderCompactSummary();});
$('reason').addEventListener('input',renderCompactSummary);
$('seam-form').addEventListener('invalid',event=>{
  // A collapsed section must open before the browser focuses an invalid input.
  for(let parent=event.target.parentElement;parent&&parent!==$('seam-form');parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;
},true);
let sourcePreview;
function renderConfiguration(){
  for(const definition of fields){
    const key=definition[0],status=fieldProvenance(definition,$('field-'+key).value,preview?.defaults);
    $('origin-'+key).textContent=status.text;$('field-'+key).title=status.text;$('label-'+key).title=status.text;
  }
  renderCompactSummary();
  if(sourcePreview===preview)return;sourcePreview=preview;
  const facts=$('source-facts'),details=$('source-details'),origins=$('setting-origins');facts.replaceChildren();details.replaceChildren();origins.replaceChildren();
  const pair=(host,label,value)=>host.append(el('dt',label),el('dd',value));
  if(!preview){pair(facts,'来源信息','正在读取原始文件…');$('import-source-note').textContent='';return;}
  const v=preview,source=v.source;
  pair(facts,'XML 原始分段',v.segments.map(s=>s.start+'–'+s.end).join('、'));
  pair(facts,'XML 扫描尺寸',`${source.xmlShape[1]} × ${source.xmlShape[0]}`);
  pair(facts,'显示基准尺寸',`${v.shape[1]} × ${v.shape[0]}${v.shape[0]!==source.xmlShape[0]||v.shape[1]!==source.xmlShape[1]?' · 与 XML 不同，待核实':''}`);
  pair(facts,'原始根线',`rootspline.rs · ${v.roots.length} 个点`);
  pair(details,'配置目录',source.configuration);pair(details,'根线文件',source.rootFile);
  pair(details,'首个有效基准文件',source.files.join('\n'));pair(details,'文件格式',source.format);
  pair(details,'XML 分辨率',`横向 ${v.scales[0]} mm/像素；扫描 ${v.scales[1]} mm/行；高度 ${v.scales[2]} mm/编码单位`);
  if(v.baseline?.requested>1)pair(details,'参考样本',`${v.baseline.usable}/${v.baseline.requested} 份可用；${v.baseline.method}`);
  for(const definition of fields)pair(origins,definition[1],fieldProvenance(definition,$('field-'+definition[0]).value,v.defaults).text);
  $('import-source-note').textContent=`当前基准主样本按 ${source.format} 读取，实际应用零偏 ${source.offsetApplied}。原始 PNG 不应用 TIFF 零偏；修改后需保存以更新读取结果。`;
}
function renderRootState(){const changed=rootCorrections.some(p=>p[1]!==0);document.querySelector('.root-toolbar').classList.toggle('editing',rootUnlocked);$('root-state').textContent=(changed?'项目校正根线':'原始根线')+(rootUnlocked?' · 横向拖动黄色控制点，保存后用于分析。':' · 已锁定');}
function setRootEditing(enabled,mode='root'){rootUnlocked=enabled;$('root-edit-toggle').setAttribute('aria-pressed',String(enabled));$('root-edit-toggle').textContent=enabled?'完成校正':'校正根线';$('root-edit-tools').hidden=!enabled;roiEditor.setMode(enabled?mode:'roi');for(const value of ['roi','pan'])$('preview-mode-'+value).setAttribute('aria-pressed',String(!enabled&&value==='roi'));for(const [id,m] of [['root-local','root'],['root-shift','root-shift']])$(id).setAttribute('aria-pressed',String(mode===m));renderRootState();}
$('root-edit-toggle').onclick=()=>setRootEditing(!rootUnlocked);$('root-local').onclick=()=>setRootEditing(true,'root');$('root-shift').onclick=()=>setRootEditing(true,'root-shift');$('root-restore').onclick=()=>{rootCorrections=[];captureEditor();setRootEditing(false);drawPreview();};
for(const mode of ['orbit','roi'])$('reference-mode-'+mode).onclick=()=>{
  if(mode==='roi')revealReferenceROI();referenceView?.setMode(mode);for(const value of ['orbit','roi'])$('reference-mode-'+value).setAttribute('aria-pressed',String(value===mode));
};
$('reference-reset').onclick=()=>{referenceView?.reset();if(referenceView?.ratioMode==='image'&&$('reference-viewport-link').checked){roiEditor.fit();syncReferenceViewport(undefined,true);}};
$('preview-fit').onclick=()=>roiEditor.fit();$('preview-zoom-in').onclick=()=>roiEditor.zoom(1.25);$('preview-zoom-out').onclick=()=>roiEditor.zoom(.8);
for(const mode of ['roi','pan'])$('preview-mode-'+mode).onclick=()=>{
  if(mode==='roi')revealReferenceROI();if(rootUnlocked)setRootEditing(false);roiEditor.setMode(mode);for(const value of ['roi','pan'])$('preview-mode-'+value).setAttribute('aria-pressed',String(value===mode));
};

async function save(next=false){const config={};for(const [k,,type] of fields)config[k]=type==='align'?$('field-'+k).value:Number($('field-'+k).value);config.rootCorrections=rootCorrections.some(p=>p[1]!==0)?rootCorrections:[];config.status=$('confirmation').value;config.coordinateConfirmed=$('coordinateConfirmed').checked;config.reason=$('reason').value;project=await api('/api/seam',{project:project.id,seam:seam.id,config});delete uiState().drafts?.[seam.id];const index=project.seams.findIndex(s=>s.id===seam.id);await selectSeam(next?project.seams[Math.min(index+1,project.seams.length-1)].id:seam.id);$('message').hidden=true;}
function renderBatch(){const counts=Object.fromEntries(['pending','confirmed','excluded'].map(k=>[k,project.seams.filter(s=>s.status===k).length]));$('batch-summary').textContent=`${project.folders.length} 份实测 · ${project.seams.length} 条焊缝：已确认 ${counts.confirmed}，排除 ${counts.excluded}，待确认 ${counts.pending}。`;const running=project.batches.find(b=>b.status==='running');$('start-batch').disabled=!!running||counts.pending>0||!counts.confirmed;const b=project.batches.at(-1);$('batch-progress').replaceChildren();if(b){const progress=el('progress');progress.max=b.total;progress.value=b.done;$('batch-progress').append(progress,el('p',`配置 v${b.version} · ${b.status} · ${b.done} / ${b.total}`));if(b.error)$('batch-progress').append(el('p',b.error));const button=el('button','查看评估结果');button.onclick=()=>{batchId=b.id;show('evaluation');};$('batch-progress').append(button);}}
function detail(r,b){const curve=r.curves?.[$('assessment-region').value]||[];let peak=r.peakRow??0;curve.forEach((v,i)=>{if(v!==null&&(curve[peak]==null||Math.abs(v)>Math.abs(curve[peak])))peak=i;});const q=new URLSearchParams({project:project.id,seam:r.seam,run:r.run,batch:b.id,row:peak});window.open('/detail.html?'+q,'_blank');}
function renderEvaluation(){const selected=batchId||$('batch-select').value;const bs=project.batches.slice().reverse();$('batch-select').replaceChildren(...bs.map(b=>new Option(`v${b.version} · ${b.started} · ${b.status}`,b.id)));if(bs.some(b=>b.id===selected))$('batch-select').value=selected;const b=bs.find(b=>b.id===$('batch-select').value),out=$('assessment');out.replaceChildren();$('report').hidden=!b;if(!b){$('review-panel').hidden=true;out.append(el('p','尚无分析任务，请完成基准配置并启动批量分析。'));return;}$('report').href=`/api/report?project=${project.id}&batch=${b.id}`;if((project.references||[]).length>1)out.append(el('p',`参考批次：${project.references.length} 份样本，配准后取平均型面。筛查使用超出样本5%–95%区间的偏差；下方排名仍显示相对参考均值的P95。`,'note'));out.append(el('p',b.rangeMode==='continuous'?'本次按每条焊缝的起止行连续分析；原始分段仅供选取边界。':'此历史任务沿用当时的原始分段规则；新任务按起止行连续分析。','note'));if(b.version!==project.version)out.append(el('p',`本次结果使用配置 v${b.version}，当前配置已是 v${project.version}。复核与报告使用历史快照。`,'note'));const counts=el('div',undefined,'metrics');for(const state of ['suspect','review','within','error']){const box=el('div',labels[state],'metric-box');box.append(el('b',b.results.filter(r=>r.state===state).length));counts.append(box);}out.append(counts,el('p','阈值内表示当前样本满足筛查条件。待复核与无法分析不参与“较稳定”判断；P95 表示 ROI 中绝对高度差的第 95 百分位。','note'));
const region=$('assessment-region').value,filterState=$('assessment-state').value;
const groups=selectGroups(groupsFor(b,project.folders.length,region),{query:$('assessment-query').value,state:filterState,sort:$('assessment-sort').value});
const selectedIds=new Set(groups.map(g=>g.s.id));const filtered=b.results.filter(r=>selectedIds.has(r.seam)&&(filterState==='all'||filterState==='stable'||r.state===filterState));
if(!groups.length)out.append(el('p','没有符合筛选条件的焊缝。较稳定需至少两份有效记录，所有所选记录均在阈值内且无待复核项。','note'));
const card=el('article',undefined,'panel padded');card.append(el('h2','焊缝 × 实测记录'));const wrap=el('div',undefined,'table-wrap'),table=el('table'),head=el('tr');const runs=[...new Set(b.results.map(r=>r.run))];head.append(el('th','焊缝'));for(const run of runs){const r=b.results.find(r=>r.run===run);head.append(el('th',r.runName.split('_').at(-1)));}table.append(head);for(const {s} of groups){const tr=el('tr');tr.append(el('td',s.label));for(const run of runs){const td=el('td',undefined,'heat'),r=b.results.find(r=>r.seam===s.id&&r.run===run);if(r){const button=el('button',`${labels[r.state]} · ${num(r.metrics?.[region]?.p95)} mm`,r.state);button.title=(r.reasons.join('；')||'点击复核')+(r.baseline?`；参考可用 ${r.baseline.usable}/${r.baseline.requested}；超区间 P95 ${num(r.excessMetrics?.[region]?.p95)} mm`:'');button.onclick=()=>detail(r,b);td.append(button);}else td.textContent='等待处理';tr.append(td);}table.append(tr);}wrap.append(table);card.append(wrap);out.append(card);
const rank=el('article',undefined,'panel padded');rank.append(el('h2','焊缝变化排名与批间波动'));const rt=el('table');const rh=el('tr');for(const title of ['焊缝','最大 P95 / mm','P95 批间极差 / mm','有效 / 全部记录','评估'])rh.append(el('th',title));rt.append(rh);for(const g of groups){const tr=el('tr',undefined,'rank');for(const value of [g.s.label,num(g.max),num(g.spread),`${g.valid.length}/${g.rs.length}`,g.rs.length<project.folders.length?'处理中':g.valid.length!==g.rs.length?'含待复核 / 失败':g.valid.every(r=>r.state==='within')?(g.valid.length>1?'当前样本均在阈值内':'样本不足以评估波动'):'疑似变化'])tr.append(el('td',value));tr.onclick=()=>{const r=g.rs.filter(r=>r.metrics?.[region]?.p95!=null).sort((a,b)=>b.metrics[region].p95-a.metrics[region].p95)[0];if(r)detail(r,b);};rt.append(tr);}const rw=el('div',undefined,'table-wrap');rw.append(rt);rank.append(rw);out.append(rank);
const curves=el('article',undefined,'panel padded');curves.append(el('h2','重点记录 · 沿焊缝变化位置'));const best=filtered.filter(r=>r.metrics?.[region]?.p95!=null).sort((a,z)=>z.metrics[region].p95-a.metrics[region].p95).slice(0,3);for(const r of best){const title=el('button',`${r.label} / ${r.runName.split('_').at(-1)} · ${labels[r.state]} · 打开联动复核`);title.onclick=()=>detail(r,b);curves.append(title);const canvas=el('canvas',undefined,'spark');curves.append(canvas);requestAnimationFrame(()=>{const values=r.curves[region];chart(canvas,{x:values.map((_,i)=>i*r.scales[1]),series:[{color:'#008d84',values}]});});}out.append(curves);renderReview(b);}
function schedule(){clearTimeout(poll);if(!project||!project.batches.some(b=>b.status==='running'))return;poll=setTimeout(guarded(async()=>{const id=project.id;const p=await api('/api/project?id='+id);if(project?.id!==id)return;project=p;renderProgress();if(page==='batch')renderBatch();if(page==='evaluation')renderEvaluation();schedule();}),2000);}
$('create-form').onsubmit=guarded(async e=>{e.preventDefault();if(!selectedReferences.length)throw Error('请先选择基准文件夹');if(!selectedFolders.length)throw Error('请添加至少一份实测文件夹');$('create').disabled=true;try{const p=await api('/api/projects',{name:$('name').value,references:selectedReferences,folders:selectedFolders});await refreshProjects();await open(p.id);}finally{$('create').disabled=false;}});
$('seam-form').onsubmit=guarded(async e=>{e.preventDefault();await save();});$('save-next').onclick=guarded(()=>save(true));$('seam-filter').oninput=()=>{renderSeams();remember();};$('home').onclick=guarded(home);for(const b of document.querySelectorAll('[data-page]'))b.onclick=()=>{captureWorkspace();show(b.dataset.page);};$('start-batch').onclick=guarded(async()=>{await api('/api/batch',{project:project.id});project=await api('/api/project?id='+project.id);renderBatch();schedule();});$('batch-select').onchange=()=>{batchId=$('batch-select').value;renderEvaluation();remember();};

let reviewBatch=null;
function renderReview(b){
  $('review-panel').hidden=!b.results.length;
  if(reviewBatch===b.id&&$('review-record').options.length===b.results.length)return;
  const previous=$('review-record').value;reviewBatch=b.id;
  $('review-record').replaceChildren(...b.results.map(r=>new Option(r.label+' / '+r.runName,r.seam+':'+r.run)));
  if([...$('review-record').options].some(o=>o.value===previous))$('review-record').value=previous;
  loadReview();
}
function loadReview(){
  const b=project.batches.find(b=>b.id===$('batch-select').value);
  const reviews=b?.reviews?.[$('review-record').value]||[],latest=reviews.at(-1);
  const draft=uiState()?.reviews?.[b.id+'/'+$('review-record').value];$('review-conclusion').value=draft?.conclusion||latest?.conclusion||'open';$('review-note').value=draft?.note??latest?.note??'';
  $('review-time').textContent=latest?`最近保存 ${latest.at} · 已记录 ${reviews.length} 次复核`:'尚无人工复核意见';
}
$('review-record').onchange=loadReview;
$('review-form').onsubmit=guarded(async e=>{
  e.preventDefault();const [seam,run]=$('review-record').value.split(':');
  project=await api('/api/review',{project:project.id,batch:$('batch-select').value,seam,run,conclusion:$('review-conclusion').value,note:$('review-note').value});
  delete uiState().reviews?.[$('batch-select').value+'/'+$('review-record').value];persistUI();loadReview();message('人工复核意见已保存，PDF 将包含本次记录。',true);
});
for(const id of ['assessment-state','assessment-region','assessment-sort'])$(id).onchange=()=>{renderEvaluation();remember();};
$('assessment-query').oninput=()=>{renderEvaluation();remember();};


function folderCard(path,onRemove){
  const item=el('div',undefined,'folder-item'),info=el('div');
  info.append(el('strong',path.split(String.fromCharCode(92)).join('/').split('/').filter(Boolean).at(-1)||path),el('small',path));item.append(info);
  if(onRemove){const button=el('button','移除');button.type='button';button.setAttribute('aria-label','移除 '+path);button.onclick=onRemove;item.append(button);}return item;
}
async function saveDraft(){await api('/api/draft',{name:$('name').value,references:selectedReferences,folders:selectedFolders});}
function renderFolders(){
  const render=(id,paths,kind)=>{
    const list=$(id);list.classList.toggle('empty',!paths.length);
    list.replaceChildren(...(paths.length?paths.map(path=>folderCard(path,guarded(async()=>{
      if(kind==='reference')selectedReferences=selectedReferences.filter(p=>p!==path);else selectedFolders=selectedFolders.filter(p=>p!==path);
      renderFolders();await saveDraft();
    }))):[document.createTextNode(kind==='reference'?'尚未选择基准样本，可一次多选多个文件夹':'尚未选择实测数据，可一次多选多个文件夹')]));
  };
  render('reference-selection',selectedReferences,'reference');render('run-selections',selectedFolders,'run');
  $('reference-count').textContent=selectedReferences.length+' 份';$('folder-count').textContent=selectedFolders.length+' 份';
  $('reference-mode').textContent=selectedReferences.length>1?'多样本基准：配准后逐点取平均值，并计算样本波动区间。':'单样本基准：直接使用所选样本。';
}
const folderKey=path=>path.split(String.fromCharCode(92)).join('/').replace(/[/]+$/,'').toLowerCase();
async function chooseFolder(kind){
  const buttons=[$('pick-reference'),$('pick-run')];buttons.forEach(b=>b.disabled=true);$('create').disabled=true;
  $('folder-status').textContent='文件夹选择窗口已打开，按 Ctrl / Shift 可多选，选好后确认。';
  try{
    const target=kind==='reference'?selectedReferences:selectedFolders,other=kind==='reference'?selectedFolders:selectedReferences;
    const result=await api('/api/pick-folder',{kind,initial:folderStart});
    const paths=result.paths||(result.path?[result.path]:[]);
    if(!paths.length){$('folder-status').textContent='已取消选择，已有目录保留。';return;}
    if(paths.some(p=>other.some(x=>folderKey(x)===folderKey(p))))throw Error('基准与实测不能使用同一文件夹，请移除另一侧的重复目录');
    for(const path of paths)if(!target.some(x=>folderKey(x)===folderKey(path)))target.push(path);
    renderFolders();await saveDraft();$('folder-status').textContent=`本次选择 ${paths.length} 个文件夹；可继续多选添加。`;
  }finally{buttons.forEach(b=>b.disabled=false);$('create').disabled=false;}
}
let draftTimer; $('name').oninput=()=>{clearTimeout(draftTimer);draftTimer=setTimeout(guarded(saveDraft),400);};
$('pick-reference').onclick=guarded(()=>chooseFolder('reference'));
$('pick-run').onclick=guarded(()=>chooseFolder('run'));

$('seam-form').addEventListener('input',captureEditor);$('review-form').addEventListener('input',captureReview);window.addEventListener('pagehide',captureWorkspace);
await guarded(async()=>{const defaults=await api('/api/defaults');folderStart=defaults.reference.split(String.fromCharCode(92)).join('/').split('/').slice(0,-1).join('/');const draft=defaults.draft||{};selectedReferences=draft.references||[];selectedFolders=draft.folders||[];$('name').value=draft.name||'';renderFolders();const q=new URLSearchParams(location.search);await refreshProjects();const requested=q.get('project')||workspace.active;if(requested&&projectList.some(p=>p.id===requested)){await open(requested,['home','editor','batch','evaluation'].includes(q.get('page'))?q.get('page'):undefined);}else await home();})();



