// Only the development EXE enables this endpoint. Production/manual servers stop polling.
let previous=null,pending=false,dragging=false,busy=false,notice;
const editing=()=>document.activeElement?.matches('input,textarea,select,[contenteditable="true"]');
addEventListener('pointerdown',()=>dragging=true);
addEventListener('pointerup',()=>dragging=false);
addEventListener('pointercancel',()=>dragging=false);
function reload(){location.reload();}
function showNotice(){
  if(notice)return;
  notice=document.createElement('button');notice.textContent='更新已就绪 · 点击刷新';
  notice.style.cssText='position:fixed;right:18px;bottom:18px;z-index:10000;background:#008c82;color:white;border:0;border-radius:6px;padding:10px 15px;cursor:pointer';
  notice.onclick=reload;document.body.append(notice);
}
async function poll(){
  try{
    const response=await fetch('/api/dev/status',{cache:'no-store'});
    if(!response.ok)return;
    const status=await response.json();
    if(!status.enabled){clearInterval(timer);return;}
    const revision=status.serverId+':'+status.webRevision;
    if(previous&&previous!==revision)pending=true;
    previous=revision;busy=status.draining||status.activeBatches>0||status.activeRequests>0;
    if(pending){if(!busy&&!dragging&&!editing())reload();else showNotice();}
  }catch{/* The managed backend may be restarting. Keep this page until it is ready. */}
}
const timer=setInterval(poll,1500);poll();
