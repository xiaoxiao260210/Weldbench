"""Comparison in reference TIFF coordinates, with explicit root-line provenance."""
import base64
from functools import lru_cache
import warnings

import cv2
import numpy as np

from .rootline import corrected_root_at
from .registration import image_registration, rigid_icp, project_scan


def finite_list(array, digits=4):
    array=np.asarray(array)
    if array.ndim>1:
        return [finite_list(row,digits) for row in array]
    return [round(float(x),digits) if np.isfinite(x) else None for x in array]


def row_median(array):
    with warnings.catch_warnings():
        warnings.simplefilter('ignore',RuntimeWarning)
        return np.nanmedian(array,axis=1)


def stats(array):
    v=np.asarray(array);v=v[np.isfinite(v)]
    if not len(v):return {'median':None,'p95':None,'rms':None,'count':0}
    return {'median':float(np.median(v)),'p95':float(np.percentile(np.abs(v),95)),
            'rms':float(np.sqrt(np.mean(v*v))),'count':len(v)}


def preview(image, lo, hi):
    valid=np.isfinite(image)
    out=np.clip((np.nan_to_num(image,nan=lo)-lo)*255/max(hi-lo,1),0,255).astype(np.uint8)
    rgb=cv2.cvtColor(out,cv2.COLOR_GRAY2BGRA)
    rgb[:,:,3]=valid.astype(np.uint8)*255
    # Display only: horizontal is scan direction, vertical is transverse direction.
    rgb=np.transpose(rgb,(1,0,2))
    ok,png=cv2.imencode('.png',rgb)
    if not ok:raise ValueError('预览图编码失败')
    return 'data:image/png;base64,'+base64.b64encode(png).decode('ascii')


def region_masks(width, root_x, sx, weld_half, plate_inner, plate_outer):
    distance=(np.arange(width)[None,:]-root_x[:,None])*sx
    return {'weld':np.abs(distance)<=weld_half,
            'left':(distance>=-plate_outer)&(distance<=-plate_inner),
            'right':(distance>=plate_inner)&(distance<=plate_outer)}


def local_crown(z,masks):
    left=row_median(np.where(masks['left'],z,np.nan))
    right=row_median(np.where(masks['right'],z,np.nan))
    weld=row_median(np.where(masks['weld'],z,np.nan))
    return weld-(left+right)/2


class Analyzer:
    def __init__(self,dataset):self.data=dataset

    @lru_cache(maxsize=3)
    def compare(self,job,run,offset=32768,align='icp',start=0,weld=3.,inner=5.,outer=10.,first=None,last=None,weld_id=None,corrections=(),range_mode='continuous'):
        if run not in self.data.runs:
            raise ValueError('未知实测记录')
        if align not in ('raw','image','icp') or offset not in (0,32768):
            raise ValueError('无效配准模式或 TIFF 零偏')
        if range_mode not in ('continuous','segments'):raise ValueError('无效分析范围模式')
        if not all(np.isfinite(v) for v in (weld,inner,outer)) or not 0<weld<inner<outer<=40:
            raise ValueError('ROI 必须满足 0 < 焊缝半宽 < 母材内距 < 母材外距 ≤ 40 mm')
        batch=self.data.reference_batch(job,offset,start,inner,outer,corrections) if hasattr(self.data,'reference_batch') else None
        ref=batch['scan'] if batch else self.data.scan(job,'reference',offset)
        cur=self.data.scan(job,run)
        cfg=self.data.config(job)
        if not 0<=start<len(cfg['roots']):raise ValueError('根线起始行超出范围')
        sx,sy,sz=cfg['scales'];h,w=ref.profile.shape
        roots=corrected_root_at(cfg,np.arange(h)+start,corrections)
        ref_z=np.where(ref.profile>0,ref.profile*sz,np.nan)
        cur_z=np.where(cur.profile>0,cur.profile*sz,np.nan)
        if not np.any(np.isfinite(ref_z)) or not np.any(np.isfinite(cur_z)):
            raise ValueError('轮廓没有有效高度，请检查 TIFF 零偏设置')
        masks=region_masks(w,roots,sx,weld,inner,outer)
        if first is not None:
            if last is None or first>last:raise ValueError('分析起始行须不大于结束行')
            rows=np.arange(h)+start
            active=(rows>=first)&(rows<=last)
            if range_mode=='segments':
                legacy=np.zeros(h,dtype=bool)
                for segment in cfg['segments']:
                    if segment['weld']==weld_id:legacy|=(rows>=segment['start'])&(rows<=segment['end'])
                active&=legacy
            masks={k:mask&active[:,None] for k,mask in masks.items()}
        raw_transform=np.eye(4);raw_transform[1,3]=-start*sy
        matrix=raw_transform.copy()
        image_info={'accepted':False,'method':'未启用'};icp_info={'accepted':False,'method':'未启用'}
        if align!='raw':
            candidate,image_info=image_registration(ref.intensity,cur.intensity,sx,sy)
            if image_info['accepted']:matrix=candidate
        if align=='icp':
            matrix,icp_info=rigid_icp(ref_z,cur_z,roots,cfg['scales'],matrix,inner,outer)
        aligned_z,aligned_i,source_rows=project_scan(cur_z,cur.intensity,matrix,ref_z.shape,sx,sy)
        raw_z,_,_=project_scan(cur_z,cur.intensity,raw_transform,ref_z.shape,sx,sy)
        delta=aligned_z-ref_z;raw_delta=raw_z-ref_z
        notes=['结果用于潜在变化排查，不等同于工艺归因或质量判定。',
               f'TIFF 样本高度零偏 {offset}，现场原始 PNG 不扣零偏；物理分辨率沿用 XML，需与原软件确认。']
        notes.append('范围内连续分析；原始XML分段仅供选取起止边界，缺测不填补。' if range_mode=='continuous' else '历史范围规则：与原始XML分段求交，保留分段间隙。')
        mismatch=(h,w)!=(cfg['height'],cfg['width'])
        if mismatch:
            notes.append(f'TIFF {w}×{h} 与配置 {cfg["width"]}×{cfg["height"]} 不同；根线按起始行 {start} 对应，尚未核实。')
        if np.any(~np.isfinite(roots)):notes.append('根线未覆盖全部 TIFF 行；未覆盖区域不计算 ROI 指标。')
        if align!='raw' and not image_info['accepted']:notes.append('图像配准未得到可信候选；ICP 只能视为局部探索，不能据此确认对应焊缝。')
        if align=='icp' and not icp_info['accepted']:notes.append('ICP 未采用；当前仅保留前级变换。')
        metrics={key:{'before':stats(np.where(mask,raw_delta,np.nan)),
                      'after':stats(np.where(mask,delta,np.nan))} for key,mask in masks.items()}
        excess_metrics=None
        if batch:
            notes.append(batch['info']['image'])
            notes.append(f"参考样本 {batch['info']['usable']}/{batch['info']['requested']} 份可靠对齐；区间为样本经验范围，不是总体置信区间。")
            notes.extend('未纳入参考：'+r['path']+'：'+r['reason'] for r in batch['info']['rejected'])
            if batch['info']['requested']>1:
                from .reference_batch import envelope_excess
                excess=envelope_excess(aligned_z,batch['lower'],batch['upper'])
                excess_metrics={key:stats(np.where(mask,excess,np.nan)) for key,mask in masks.items()}
        curves={key:finite_list(row_median(np.where(mask,delta,np.nan))) for key,mask in masks.items()}
        curves['crown']=finite_list(local_crown(aligned_z,masks)-local_crown(ref_z,masks))
        if excess_metrics:curves['envelopeExcess']=finite_list(row_median(np.where(masks['weld'],excess,np.nan)))
        mapping=row_median(np.where(masks['weld'],source_rows,np.nan))
        source_indices=np.rint(np.nan_to_num(mapping,nan=-1)).astype(int)
        native={}
        for key,c in cur.curves.items():
            values=np.full(h,np.nan)
            valid=(source_indices>=0)&(source_indices<len(c['values']))
            if range_mode=='segments':
                # Preserve the original source-curve filtering for historical batches.
                active=np.zeros(len(c['values']),dtype=bool)
                for s in cfg['segments']:
                    if s['weld']>=0:active[max(s['start'],0):s['end']+1]=True
                valid[valid] &= active[source_indices[valid]]
            values[valid]=c['values'][source_indices[valid]]
            if first is not None:values[~np.any(masks['weld'],axis=1)]=np.nan
            native[key]={'label':c['label'],'values':finite_list(values)}
        intensity_values=ref.intensity[np.isfinite(ref.intensity)]
        lo,hi=np.percentile(intensity_values,[1,99])
        row_step=max(1,int(np.ceil(h/220)));col_step=max(1,int(np.ceil(w/128)))
        rr,cc=np.mgrid[0:h:row_step,0:w:col_step]
        def surface(z):
            zz=z[rr,cc];dd=delta[rr,cc];valid=np.isfinite(zz)
            return {'positions':np.round(np.column_stack((cc[valid]*sx,rr[valid]*sy,zz[valid])),4).ravel().tolist(),
                    'rows':rr[valid].tolist(),'deviations':finite_list(dd[valid])}
        guides=[]
        for dist in [0,-weld,weld,-inner,-outer,inner,outer]:
            cols=np.rint(np.nan_to_num(roots,nan=-1000)+dist/sx).astype(int)
            guide=[]
            for r in range(0,h,max(1,h//250)):
                x=cols[r]
                if 0<=x<w and np.isfinite(ref_z[r,x]):guide.append([x*sx,r*sy,float(ref_z[r,x])+.08])
            guides.append({'offset':dist,'points':guide})
        valid_ref=np.isfinite(ref_z)
        if first is not None:valid_ref &= masks['weld']
        overlap=float(np.sum(valid_ref&np.isfinite(aligned_z))/max(np.sum(valid_ref),1))
        payload={'job':job,'run':run,'reference':self.data.reference.name,
                 'shape':[h,w],'sourceShape':list(cur.profile.shape),'scales':cfg['scales'],
                 'rootStart':start,'rootX':finite_list(roots),'rootCorrections':corrections,'weldCount':cfg['welds'],
                 'seamRange':None if first is None else [first-start,last-start],'rangeMode':range_mode,
                 'roi':{'weld':weld,'inner':inner,'outer':outer},'notes':notes,
                 'mappingVerified':not mismatch,'alignment':{'mode':align,'image':image_info,'icp':icp_info,
                    'matrix':matrix.tolist(),'translationMm':matrix[:3,3].tolist()},
                 'overlap':overlap,'metrics':metrics,'curves':curves,'native':native,
                 'baseline':batch['info'] if batch else None,'excessMetrics':excess_metrics,
                 'sourceRows':finite_list(mapping),'images':{'reference':preview(ref.intensity,lo,hi),
                    'current':preview(aligned_i,lo,hi),'original':preview(cur.intensity,lo,hi)},
                 'surfaces':{'reference':surface(ref_z),'current':surface(aligned_z)},'guides':guides,
                 'zCenter':float(np.nanmedian(ref_z)), 'displayStep':[row_step,col_step]}
        return {'payload':payload,'reference':ref_z,'current':aligned_z,'original':cur_z,'delta':delta,'roots':roots,'masks':masks,'batch':batch,
                'intensities':{'reference':ref.intensity,'current':aligned_i,'original':cur.intensity}}

    def image_layer(self,result,view,source,order,direction,mode='derivative'):
        from .image_layers import image_layer
        if view not in ('reference','current','original'):raise ValueError('图像位置无效')
        image=result['intensities'][view] if source=='intensity' else result[view]
        return image_layer(image,result['payload']['scales'],source,order,direction,mode)

    def slice(self,result,row):
        h,w=result['reference'].shape
        if not 0<=row<h:raise ValueError('截面行超出扫描范围')
        sx=result['payload']['scales'][0]
        root=result['roots'][row]
        batch=result.get('batch')
        return {'row':row,'rootX':float(root) if np.isfinite(root) else None,
                'referenceLower':finite_list(batch['lower'][row]) if batch and batch['info']['requested']>1 else None,
                'referenceUpper':finite_list(batch['upper'][row]) if batch and batch['info']['requested']>1 else None,
                'x':finite_list(np.arange(w)*sx),
                'reference':finite_list(result['reference'][row]),
                'current':finite_list(result['current'][row]),'delta':finite_list(result['delta'][row])}
