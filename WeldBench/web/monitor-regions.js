export function rootAt(roots,row){
  if(!roots?.length||row<roots[0][1]||row>roots.at(-1)[1])return null;
  let lo=0,hi=roots.length-1;
  while(lo<hi){const mid=(lo+hi)>>1;if(roots[mid][1]<row)lo=mid+1;else hi=mid;}
  if(lo===0)return roots[0][0];const a=roots[lo-1],b=roots[lo];
  return a[0]+(b[0]-a[0])*(row-a[1])/(b[1]-a[1]);
}

export function correctionAt(points,row){
  if(!points?.length)return 0;
  if(row<=points[0][0])return points[0][1];if(row>=points.at(-1)[0])return points.at(-1)[1];
  let lo=0,hi=points.length-1;while(lo<hi){const m=(lo+hi)>>1;if(points[m][0]<row)lo=m+1;else hi=m;}
  const a=points[lo-1],b=points[lo];return a[1]+(b[1]-a[1])*(row-a[0])/(b[0]-a[0]);
}
export function effectiveRoot(data,roi,row){
  const original=rootAt(data.roots,row);return original===null?null:original+correctionAt(roi.rootCorrections,row)/data.scales[0];
}
export function rootControls(data,roi){
  if(roi.rootCorrections?.length)return roi.rootCorrections;
  const first=data.roots[0][1],last=data.roots.at(-1)[1];
  const lo=Math.max(first,roi.rootStart),hi=Math.min(last,roi.rootStart+data.shape[0]-1);
  const rows=[first,last];if(lo<=hi)for(let i=0;i<=8;i++)rows.push(Math.round(lo+(hi-lo)*i/8));
  return [...new Set(rows)].sort((a,b)=>a-b).map(row=>[row,0]);
}
export function moveRoot(data,roi,index,deltaMm,whole=false){
  const controls=rootControls(data,roi),limit=(data.width||data.shape[1])*data.scales[0];
  if(!Number.isFinite(deltaMm)||!controls[index])return roi;
  const indices=whole?controls.map((_,i)=>i):[index];
  const lo=Math.max(...indices.map(i=>-limit-controls[i][1])),hi=Math.min(...indices.map(i=>limit-controls[i][1]));
  const delta=Math.max(lo,Math.min(hi,deltaMm));
  return {...roi,rootCorrections:controls.map(([row,mm],i)=>[row,indices.includes(i)?Math.round((mm+delta)*10000)/10000:mm])};
}

export function moveRange(roi,key,globalRow,height){
  const row=Math.max(0,Math.min(height-1,Math.round(globalRow)));
  return {...roi,[key]:key==='first'?Math.min(row,roi.last):Math.max(row,roi.first)};
}
export function rowActive(row,roi,segments=[]){
  const global=row+roi.rootStart;
  return global>=roi.first&&global<=roi.last&&(roi.rangeMode!=='segments'||!segments.length||segments.some(s=>global>=s.start&&global<=s.end));
}
export function rangeFromBoundary(roi,segment,edge){
  return edge==='first'?{...roi,first:segment.start,last:roi.last<segment.start?segment.end:roi.last}:{...roi,last:segment.end,first:roi.first>segment.end?segment.start:roi.first};
}
export function classifyRegion(row,col,root,roi,sx,segments=[]){
  if(root===null||!Number.isFinite(root)||!rowActive(row,roi,segments))return 'outside';
  const distance=(col-root)*sx;
  if(Math.abs(distance)<=roi.half)return 'weld';
  if(distance>=-roi.outer&&distance<=-roi.inner)return 'left';
  if(distance>=roi.inner&&distance<=roi.outer)return 'right';
  return 'outside';
}
