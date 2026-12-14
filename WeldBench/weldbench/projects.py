"""Versioned local projects, seam confirmation and asynchronous batch analysis."""
from copy import deepcopy
from datetime import datetime
import json
from pathlib import Path
import threading
from uuid import uuid4
import os
import numpy as np
from .data import Dataset
from .analysis import Analyzer, preview, finite_list
from .rootline import validate_corrections

class ProjectDataset(Dataset):
    def __init__(self, reference, folders, references=None, configuration=None):
        from functools import lru_cache
        from .reference_batch import build_reference,source_files,load_source
        self.references=references or [str(Path(reference).resolve())]
        metadata=Path(configuration or reference).resolve()
        self.metadata=Dataset(metadata.parent,metadata.name)
        super().__init__(Path(reference).resolve().parent,Path(reference).name)
        self.jobs=self.metadata.jobs
        self.runs={f'run_{i+1}':Path(p).resolve() for i,p in enumerate(folders)}
        if not self.jobs:raise ValueError('基准配置目录中没有 Job')
        if not self.runs or any(not p.is_dir() for p in self.runs.values()):raise ValueError('请加载存在的实测文件夹')
        self.reference_batch=lru_cache(maxsize=3)(lambda job,offset,start,inner,outer,corrections=():build_reference(self.references,job,self.config(job),offset,start,inner,outer,corrections))
    def config(self,job):return self.metadata.config(job)
    def reference_files(self,job):
        from .reference_batch import source_files
        for folder in self.references:
            try:return source_files(folder,job)[0]
            except FileNotFoundError:pass
        raise FileNotFoundError('该 Job 所有基准样本均缺少原始文件')
    def catalog(self):
        c=super().catalog()
        c['reference']=self.reference.name if len(self.references)==1 else f'参考批次（{len(self.references)}份样本）'
        c['references']=self.references
        for r in c['runs']:r.update(serial=self.runs[r['id']].name,time='',path=str(self.runs[r['id']]))
        return c


def now():return datetime.now().isoformat(timespec='seconds')

def seam_defaults(segments):
    return dict(first=min(s['start'] for s in segments),last=max(s['end'] for s in segments),
                rootStart=0,half=3.,inner=5.,outer=10.,offset=32768,align='icp',threshold=1.,plateThreshold=1.,rangeMode='continuous')

def unique_folders(values):
    paths={}
    for value in values:
        if str(value).strip():
            path=str(Path(value).resolve());paths.setdefault(os.path.normcase(path),path)
    return list(paths.values())

class Projects:
    def __init__(self,folder,default_reference=None):
        self.default_reference=default_reference;self.folder=Path(folder);self.folder.mkdir(parents=True,exist_ok=True)
        self.lock=threading.RLock();self.compute=threading.Lock();self.active=set();self.contexts={}
    def path(self,pid):
        if len(pid)!=32 or any(c not in '0123456789abcdef' for c in pid):raise ValueError('无效项目 ID')
        return self.folder/(pid+'.json')
    def get(self,pid):
        with self.lock:return json.loads(self.path(pid).read_text(encoding='utf-8'))
    def write(self,p):
        with self.lock:
            path=self.path(p['id']);temp=path.with_suffix('.tmp')
            temp.write_text(json.dumps(p,ensure_ascii=False,allow_nan=False),encoding='utf-8');temp.replace(path)
    def listing(self):
        return [{k:p[k] for k in ('id','name','updated','version')} for p in sorted((json.loads(f.read_text(encoding='utf-8')) for f in self.folder.glob('*.json')),key=lambda p:p['updated'],reverse=True)]
    def deleted(self):
        folder=self.folder/'.trash'
        if not folder.exists():return []
        return [{k:p[k] for k in ('id','name','updated','version')} for p in
                (json.loads(f.read_text(encoding='utf-8')) for f in folder.glob('*.json'))]
    def delete(self,pid):
        with self.lock:
            p=self.get(pid)
            if pid in self.active or any(b['status']=='running' for b in p['batches']):
                raise ValueError('项目正在分析，请等待任务完成后再删除')
            folder=self.folder/'.trash';folder.mkdir(exist_ok=True)
            target=folder/self.path(pid).name
            if target.exists():raise ValueError('最近删除中已有同一项目，请先恢复处理')
            self.path(pid).replace(target);self.contexts.pop(pid,None)
            return {'id':pid,'name':p['name']}
    def restore(self,pid):
        with self.lock:
            target=self.path(pid);source=self.folder/'.trash'/target.name
            if target.exists():raise ValueError('项目已存在，不能覆盖')
            source.replace(target);return self.get(pid)
    def draft(self,body=None):
        path=self.folder/'new-project.draft'
        with self.lock:
            if body is not None:
                data={k:body.get(k,[] if k!='name' else '') for k in ('name','references','folders')}
                temp=path.with_suffix('.tmp');temp.write_text(json.dumps(data,ensure_ascii=False),encoding='utf-8');temp.replace(path)
            return json.loads(path.read_text(encoding='utf-8')) if path.exists() else dict(name='',references=[],folders=[])
    def context(self,p):
        if p['id'] not in self.contexts:
            d=ProjectDataset(p['reference'],p['folders'],p.get('references'),p.get('configurationReference'));self.contexts[p['id']]=(d,Analyzer(d))
        return self.contexts[p['id']]
    def create(self,body):
        name=str(body.get('name','')).strip()
        if not name or len(name)>120:raise ValueError('请输入 1–120 字项目名称')
        folders=unique_folders(body.get('folders',[]))
        references=unique_folders(body.get('references',[body.get('reference','')]))
        if not references or any(not Path(x).is_dir() for x in references):raise ValueError('请选择存在的基准文件夹')
        if set(map(os.path.normcase,references))&set(map(os.path.normcase,folders)):raise ValueError('基准与实测不能使用同一文件夹')
        candidates=references+([self.default_reference] if self.default_reference else [])
        configuration=next((x for x in candidates if any(Path(x).glob('*/rootspline.rs'))),None)
        if not configuration:raise ValueError('参考样本中缺少根线/XML配置，请同时选择一份包含标准配置的基准目录')
        d=ProjectDataset(references[0],folders,references,configuration);seams=[]
        for job in sorted(d.jobs,key=lambda s:int(s.split('_')[1])):
            cfg=d.config(job)
            for weld in range(cfg['welds']):
                segs=[s for s in cfg['segments'] if s['weld']==weld]
                if not segs:continue
                seams.append(dict(id=f'{job}_w{weld}',job=job,weld=weld,label=f'{d.jobs[job].name} · 焊缝 {weld+1}',segments=segs,
                    **seam_defaults(segs),coordinateConfirmed=False,status='pending',reason=''))
        if not seams:raise ValueError('未识别焊缝配置')
        p=dict(id=uuid4().hex,name=name,reference=str(d.reference),references=references,configurationReference=configuration,folders=folders,version=1,updated=now(),seams=seams,batches=[])
        self.write(p);self.contexts[p['id']]=(d,Analyzer(d));return p
    def update_seam(self,pid,sid,body):
        with self.lock:
            p=self.get(pid);s=next(s for s in p['seams'] if s['id']==sid)
            for k in ('first','last','rootStart','half','inner','outer','offset','align','threshold','plateThreshold','coordinateConfirmed','status','reason','rootCorrections'):
                if k in body:s[k]=body[k]
            for k in ('first','last','rootStart','offset'):s[k]=int(s[k])
            for k in ('half','inner','outer','threshold','plateThreshold'):
                s[k]=float(s[k])
                if not np.isfinite(s[k]):raise ValueError('参数必须为有限值')
            d,_=self.context(p);cfg=d.config(s['job'])
            s['rootCorrections']=validate_corrections(s.get('rootCorrections',[]),cfg)
            if not 0<=s['first']<=s['last']<cfg['height']:raise ValueError('焊缝范围须在 XML 扫描行内')
            if not 0<=s['rootStart']<len(cfg['roots']):raise ValueError('根线起始行越界')
            if not 0<s['half']<s['inner']<s['outer']<=40:raise ValueError('ROI 须满足 0 < 半宽 < 板材内距 < 外距 ≤ 40')
            if min(s['threshold'],s['plateThreshold'])<=0:raise ValueError('筛查阈值必须大于 0')
            if s['offset'] not in (0,32768) or s['align'] not in ('raw','image','icp'):raise ValueError('无效导入或配准设置')
            if s['status'] not in ('pending','confirmed','excluded'):raise ValueError('无效确认状态')
            if s['status']=='excluded' and not str(s['reason']).strip():raise ValueError('排除需要填写原因')
            if s['status']=='confirmed':d.reference_files(s['job'])
            s['coordinateConfirmed']=s['coordinateConfirmed'] is True
            s['rangeMode']='continuous'
            p['version']+=1;p['updated']=now();self.write(p);return p
    def preview(self,pid,sid):
        p=self.get(pid);s=next(s for s in p['seams'] if s['id']==sid);d,_=self.context(p)
        corrections=tuple(map(tuple,s.get('rootCorrections',[])))
        batch=d.reference_batch(s['job'],s['offset'],s['rootStart'],s['inner'],s['outer'],corrections);ref=batch['scan'];cfg=d.config(s['job']);lo,hi=np.percentile(ref.intensity,[1,99])
        z=np.where(ref.profile>0,ref.profile*cfg['scales'][2],np.nan)
        row_step=max(1,int(np.ceil(z.shape[0]/300)));col_step=max(1,int(np.ceil(z.shape[1]/128)))
        surface=dict(heights=finite_list(z[::row_step,::col_step]),rowStep=row_step,colStep=col_step,
                     zCenter=float(np.nanmedian(z)))
        from .reference_batch import source_files
        paths,is_tiff=source_files(batch['info']['anchor'],s['job'])
        source=dict(xmlShape=[cfg['height'],cfg['width']],configuration=str(d.metadata.resolve(s['job'])),
                    rootFile=str(d.metadata.resolve(s['job'])/'rootspline.rs'),files=[str(path) for path in paths],
                    format='16位单通道 TIFF' if is_tiff else '16位单通道 PNG',offsetApplied=s['offset'] if is_tiff else 0)
        return dict(image=preview(ref.intensity,lo,hi),shape=list(ref.profile.shape),scales=cfg['scales'],roots=finite_list(cfg['roots']),rootCorrections=corrections,height=cfg['height'],baseline=batch['info'],surface=surface,segments=s['segments'],source=source,defaults=seam_defaults(s['segments']),rangeMode='continuous')
    def image_layer(self,pid,sid,source,order,direction,mode='derivative'):
        from .image_layers import image_layer
        p=self.get(pid);s=next(s for s in p['seams'] if s['id']==sid);d,_=self.context(p)
        ref=d.reference_batch(s['job'],s['offset'],s['rootStart'],s['inner'],s['outer'],tuple(map(tuple,s.get('rootCorrections',[]))))['scan']
        cfg=d.config(s['job'])
        image=ref.intensity if source=='intensity' else np.where(ref.profile>0,ref.profile*cfg['scales'][2],np.nan)
        return image_layer(image,cfg['scales'],source,order,direction,mode)

    def review(self,pid,bid,sid,run,body):
        conclusion=body.get('conclusion','open');note=str(body.get('note','')).strip()
        if conclusion not in ('open','confirmed-change','no-change','data-issue'):raise ValueError('无效复核结论')
        if len(note)>2000:raise ValueError('复核意见最多2000字')
        if conclusion!='open' and not note:raise ValueError('作出复核结论时请填写依据')
        with self.lock:
            p=self.get(pid);b=next(b for b in p['batches'] if b['id']==bid)
            if not any(r['seam']==sid and r['run']==run for r in b['results']):raise ValueError('该焊缝记录尚无分析结果')
            entry=dict(conclusion=conclusion,note=note,at=now())
            b.setdefault('reviews',{}).setdefault(sid+':'+run,[]).append(entry)
            p['updated']=now();self.write(p);return p
    def result(self,p,s,run,historical=False):
        _,a=self.context(p)
        corrections=tuple(map(tuple,s.get('rootCorrections',[])))
        mode=s.get('rangeMode','segments') if historical else 'continuous'
        with self.compute:r=a.compare(s['job'],run,s['offset'],s['align'],s['rootStart'],s['half'],s['inner'],s['outer'],s['first'],s['last'],s['weld'],corrections,mode)
        payload=dict(r['payload']);payload['coordinateConfirmed']=s['coordinateConfirmed'];payload['notes']=list(payload['notes'])
        if not s['coordinateConfirmed']:payload['notes'].append('参考坐标对应尚未人工确认；当前结果须复核。')
        if len(p.get('references',[]))>1:payload['reference']=f"平均参考（{len(p['references'])}份样本）"
        return dict(r,payload=payload)
    def start(self,pid):
        with self.lock:
            p=self.get(pid)
            if pid in self.active:raise ValueError('该项目已有批量任务')
            if any(s['status']=='pending' for s in p['seams']):raise ValueError('请先确认或排除所有焊缝')
            selected=[s for s in p['seams'] if s['status']=='confirmed']
            if not selected:raise ValueError('至少需要一条已确认焊缝')
            snapshot=[dict(deepcopy(s),rangeMode='continuous') for s in p['seams']]
            b=dict(id=uuid4().hex,version=p['version'],started=now(),status='running',done=0,total=len(selected)*len(p['folders']),results=[],snapshot=snapshot,rangeMode='continuous',error=None)
            p['batches'].append(b);self.write(p);self.active.add(pid)
        work=deepcopy(p);work['seams']=deepcopy(snapshot)
        threading.Thread(target=self.worker,args=(work,b['id']),daemon=True).start();return b
    def worker(self,p,bid):
        try:
            d,_=self.context(p)
            for s in p['seams']:
                if s['status']!='confirmed':continue
                for run in d.runs:
                    e=dict(seam=s['id'],label=s['label'],run=run,runName=d.runs[run].name)
                    try:
                        v=self.result(p,s,run)['payload'];values={k:v['metrics'][k]['after'] for k in ('weld','left','right')};reasons=[]
                        if not s['coordinateConfirmed']:reasons.append('坐标对应未人工确认')
                        if not v['mappingVerified']:reasons.append('TIFF 与 XML 尺寸不同')
                        if v['overlap']<.5:reasons.append('有效覆盖不足 50%')
                        if s['align']=='raw':reasons.append('未执行配准')
                        elif not v['alignment']['image']['accepted']:reasons.append('图像配准未采用')
                        if s['align']=='icp' and not v['alignment']['icp']['accepted']:reasons.append('ICP 未采用')
                        if len(p.get('references',[]))>1 and not v['baseline']['ready']:reasons.append('可靠参考样本不足2份，不能估计批次波动')
                        if len(p.get('references',[]))>1 and v['baseline']['rejected']:reasons.append('部分基准样本未能纳入，请复核参考批次')
                        if any(values[k]['count']<30 for k in values):reasons.append('ROI 有效点不足')
                        decision=v.get('excessMetrics') or values
                        if v.get('excessMetrics') and any(decision[k]['count']<30 for k in decision):reasons.append('参考波动区间覆盖不足')
                        if v.get('excessMetrics') and any(decision[k]['count']/max(values[k]['count'],1)<.5 for k in decision):reasons.append('参考波动区间覆盖不足对应ROI的50%')
                        suspicious=any(decision[k]['p95'] is not None and decision[k]['p95']>s['threshold' if k=='weld' else 'plateThreshold'] for k in values)
                        finite=[(i,abs(x)) for i,x in enumerate(v['curves']['weld']) if x is not None]
                        e.update(state='review' if reasons else 'suspect' if suspicious else 'within',reasons=reasons,metrics=values,overlap=v['overlap'],peakRow=max(finite,key=lambda x:x[1])[0] if finite else None,curves=v['curves'],scales=v['scales'],alignment=v['alignment'],baseline=v.get('baseline'),excessMetrics=v.get('excessMetrics'))
                    except Exception as exc:e.update(state='error',reasons=[str(exc)])
                    with self.lock:
                        current=self.get(p['id']);b=next(b for b in current['batches'] if b['id']==bid);b['results'].append(e);b['done']+=1;self.write(current)
            with self.lock:
                current=self.get(p['id']);b=next(b for b in current['batches'] if b['id']==bid);b.update(status='completed',finished=now());self.write(current)
        except Exception as exc:
            with self.lock:
                current=self.get(p['id']);b=next(b for b in current['batches'] if b['id']==bid);b.update(status='failed',error=str(exc));self.write(current)
        finally:
            with self.lock:self.active.discard(p['id'])
    def recover(self):
        for item in self.listing():
            p=self.get(item['id']);changed=False
            for b in p['batches']:
                if b['status']=='running':b.update(status='interrupted',error='服务重启导致中断；已完成结果保留，请重新运行。');changed=True
            if changed:self.write(p)
