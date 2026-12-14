export function populateImageLayers(select){
  select.append(new Option('强度原图','original'));
  select.append(new Option('焊缝边界增强（推荐）','intensity:1:x:edge'));
  for(const [source,label] of [['intensity','强度'],['height','高度']]){
    const group=document.createElement('optgroup');group.label=label+'原始导数（诊断）';
    for(const order of [1,2])for(const direction of ['x','y','xy'])group.append(new Option(`${label} · ${order===1?'一阶':'二阶'} ${direction==='xy'?(order===1?'梯度幅值':'拉普拉斯'):direction.toUpperCase()}`,`${source}:${order}:${direction}`));
    select.append(group);
  }
}
export function layerParams(value){
  if(value==='original')return null;const [source,order,direction,mode='derivative']=value.split(':');
  if(!['intensity','height'].includes(source)||!['1','2'].includes(order)||!['x','y','xy'].includes(direction))throw Error('图像视图无效');
  if(!['derivative','edge'].includes(mode)||mode==='edge'&&value!=='intensity:1:x:edge')throw Error('图像增强模式无效');
  return {source,order,direction,mode};
}
export async function fetchImageLayer(url){
  const response=await fetch(url),data=await response.json();if(!response.ok)throw Error(data.error||'导数图加载失败');
  const image=new Image();image.src=data.image;await image.decode();return {image,info:data};
}
export function layerCaption(info){
  if(!info.range)return '没有足够的连续有效数据，缺测处留空';
  const n=x=>Number(x).toPrecision(3);
  if(info.mode==='edge')return `黑底亮边 · 沿扫描去噪 / X横向增强 · P50–P98 ${n(info.range[0])}～${n(info.range[1])} ${info.unit} · 非自动分割`;
  return `${info.unsigned?'黑低白高':'蓝负·白零·红正'} · ${n(info.range[0])}～${n(info.range[1])} ${info.unit} · P99色标 · 3×3平滑`;
}
