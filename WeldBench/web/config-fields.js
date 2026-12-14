// These are project settings. File metadata is rendered separately, without inputs.
export const fieldDefinitions=[
  ['first','分析起始行','number','crop','XML 分段推导'],
  ['last','分析结束行','number','crop','XML 分段推导'],
  ['half','焊缝半宽 / mm','number','roi','软件初始值'],
  ['inner','左右板材内距 / mm','number','roi','软件初始值'],
  ['outer','左右板材外距 / mm','number','roi','软件初始值'],
  ['align','配准方法','align','rules','软件初始值'],
  ['threshold','焊缝 P95 筛查阈值 / mm','number','rules','软件初始值，非源文件工艺标准'],
  ['plateThreshold','板材 P95 筛查阈值 / mm','number','rules','软件初始值，非源文件工艺标准'],
  ['rootStart','图像第0行对应根线行','number','import','导入假设，待核实'],
  ['offset','TIFF 零偏','offset','import','导入假设，待核实'],
];
export function fieldProvenance(definition,value,defaults){
  const [key,,,group,origin]=definition;
  if(!defaults||!(key in defaults))return {changed:false,text:'正在读取初始设置…',group};
  const initial=defaults[key],changed=key==='align'?value!==initial:value===''||Number(value)!==initial;
  const label=key==='align'?{icp:'图像 + 刚体 ICP',image:'图像刚体配准',raw:'未配准'}[initial]:initial;
  return {changed,text:`初始：${label} · ${origin}`,group};
}
