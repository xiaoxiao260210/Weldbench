// Assessment calculations shared by the UI and focused regression tests.
export function groupsFor(batch,totalRuns,region='weld'){
  return batch.snapshot.filter(s=>s.status==='confirmed').map(s=>{
    const rs=batch.results.filter(r=>r.seam===s.id);
    const valid=rs.filter(r=>['within','suspect'].includes(r.state)&&Number.isFinite(r.metrics?.[region]?.p95));
    const values=rs.map(r=>r.metrics?.[region]?.p95).filter(Number.isFinite);
    const usable=valid.map(r=>r.metrics[region].p95);
    return {s,rs,valid,max:values.length?Math.max(...values):null,
      spread:usable.length>=2?Math.max(...usable)-Math.min(...usable):null,
      stable:totalRuns>=2&&rs.length===totalRuns&&valid.length===totalRuns&&rs.every(r=>r.state==='within')};
  });
}
export function selectGroups(groups,{query='',state='all',sort='largest'}={}){
  const filtered=groups.filter(g=>g.s.label.toLowerCase().includes(query.trim().toLowerCase())&&
    (state==='all'||(state==='stable'?g.stable:g.rs.some(r=>r.state===state))));
  const key=sort.startsWith('spread')?'spread':'max',ascending=['smallest','spread-low'].includes(sort);
  return filtered.sort((a,b)=>{
    if(a[key]===null)return b[key]===null?0:1;
    if(b[key]===null)return -1;
    return ascending?a[key]-b[key]:b[key]-a[key];
  });
}
