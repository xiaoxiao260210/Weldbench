"""Build a robust reference surface and empirical sample envelope in anchor coordinates."""
from dataclasses import dataclass
from pathlib import Path
import warnings
import numpy as np
from .data import Scan,read_image
from .registration import image_registration,rigid_icp,project_scan
from .rootline import corrected_root_at


def source_files(folder,job):
    jobs={p.name.lower():p for p in Path(folder).iterdir() if p.is_dir()}
    if job.lower() not in jobs:raise FileNotFoundError('基准样本没有该 Job')
    p=jobs[job.lower()]
    for prefix in ('cam_corr_ref_','ref_'):
        paths=tuple(p/f'{prefix}{name}.tif' for name in ('intensity','profile'))
        if all(x.is_file() for x in paths):return paths,True
    paths=tuple(p/f'{name}.png' for name in ('intensity','profile'))
    if (p/'results.csv').is_file() and all(x.is_file() for x in paths):return paths,False
    raise FileNotFoundError('缺少基准 TIFF 或现场原始 PNG/results.csv；未使用转换 PNG')


def load_source(folder,job,offset):
    paths,tiff=source_files(folder,job)
    arrays=[read_image(p,offset if tiff else 0) for p in paths]
    if arrays[0].shape!=arrays[1].shape:raise ValueError('基准图像与轮廓尺寸不同')
    return Scan(*arrays,{},paths[0].name)


def aggregate_surfaces(surfaces):
    stack=np.stack(surfaces)
    if len(surfaces)==1:
        # No sample envelope exists for one reference. Avoid a per-pixel
        # quantile pass so baseline previews remain interactive.
        mean=stack[0].copy();empty=np.full(mean.shape,np.nan)
        return mean,empty,empty.copy(),np.isfinite(mean).astype(np.int64)
    with warnings.catch_warnings():
        warnings.simplefilter('ignore',RuntimeWarning)
        lower,upper=np.nanquantile(stack,[.05,.95],axis=0)
        mean=np.nanmean(stack,axis=0)
    count=np.sum(np.isfinite(stack),axis=0)
    lower[count<2]=np.nan;upper[count<2]=np.nan
    return mean,lower,upper,count


def envelope_excess(current,lower,upper):
    valid=np.isfinite(current)&np.isfinite(lower)&np.isfinite(upper)
    return np.where(valid,np.where(current<lower,current-lower,np.where(current>upper,current-upper,0)),np.nan)


def build_reference(folders,job,cfg,offset,start,inner,outer,corrections=()):
    accepted=[];rejected=[];scans=[]
    for folder in folders:
        try:scans.append((folder,load_source(folder,job,offset)))
        except (ValueError,FileNotFoundError) as exc:rejected.append(dict(path=folder,reason=str(exc)))
    if not scans:raise ValueError('所有参考样本均无法读取：'+str(rejected))
    anchor_path,anchor=scans[0];sx,sy,sz=cfg['scales'];shape=anchor.profile.shape
    z=np.where(anchor.profile>0,anchor.profile*sz,np.nan)
    if not np.any(np.isfinite(z)):raise ValueError('基准没有有效高度')
    surfaces=[z];intensities=[np.where(np.isfinite(z),anchor.intensity,np.nan)];accepted.append(dict(path=anchor_path,anchor=True))
    roots=corrected_root_at(cfg,np.arange(shape[0])+start,corrections)
    for folder,scan in scans[1:]:
        try:
            transform,im=image_registration(anchor.intensity,scan.intensity,sx,sy)
            if not im['accepted']:raise ValueError('图像配准未采用')
            current=np.where(scan.profile>0,scan.profile*sz,np.nan)
            transform,icp=rigid_icp(z,current,roots,cfg['scales'],transform,inner,outer)
            if not icp['accepted']:raise ValueError('参考样本 ICP 未采用')
            aligned,aligned_i,_=project_scan(current,scan.intensity,transform,shape,sx,sy)
            overlap=np.sum(np.isfinite(z)&np.isfinite(aligned))/max(np.sum(np.isfinite(z)),1)
            if overlap<.5:raise ValueError('参考样本有效重叠不足50%')
            surfaces.append(aligned);intensities.append(aligned_i);accepted.append(dict(path=folder,anchor=False,overlap=float(overlap),matrix=transform.tolist()))
        except ValueError as exc:rejected.append(dict(path=folder,reason=str(exc)))
    mean,lower,upper,count=aggregate_surfaces(surfaces)
    with warnings.catch_warnings():
        warnings.simplefilter('ignore',RuntimeWarning)
        mean_image=np.nanmean(np.stack(intensities),axis=0)
    reference=anchor if len(folders)==1 else Scan(mean_image,mean/sz,{},anchor.name)
    return dict(scan=reference,lower=lower,upper=upper,count=count,
        info=dict(requested=len(folders),accepted=accepted,rejected=rejected,usable=len(surfaces),
            ready=len(folders)==1 or len(surfaces)>=2,anchor=anchor_path,
            method='逐像素平均值；5%–95%经验样本区间，至少2个有效样本',
            image='二维强度与三维型面均使用对齐后有效样本平均值；不填补缺失测量'))
