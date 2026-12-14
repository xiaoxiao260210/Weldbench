"""Source-format adapter. No source files are written or resized for analysis."""
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
import csv
import re
import xml.etree.ElementTree as ET

import cv2
import numpy as np


METRICS = {
    '120001': '焊缝宽度', '120019': '左侧咬边深度',
    '120020': '右侧咬边深度', '120003': '焊缝偏移', '120024': '余高',
}


def read_image(path, offset=0):
    if not path.is_file():
        raise FileNotFoundError(f'缺少源文件：{path.name}')
    raw = cv2.imdecode(np.fromfile(str(path), dtype=np.uint8), cv2.IMREAD_UNCHANGED)
    if raw is None or raw.ndim != 2 or raw.dtype != np.uint16:
        raise ValueError(f'{path.name} 必须是 16 位单通道图像')
    return raw.astype(np.float32) - offset


def read_curves(path):
    """Locale-independent semicolon/decimal-comma reader; zero remains zero."""
    with path.open(encoding='utf-8-sig', newline='') as f:
        reader = csv.reader(f, delimiter=';')
        headers = next(reader)
        rows = list(reader)
    # This exporter uses German number formatting: 1.000 is line 1000,
    # while 5,532608 is a measured decimal. Dots are grouping separators.
    values = np.asarray([[float(v.strip().replace('.', '').replace(',', '.')) for v in r] for r in rows])
    if len(values) == 0 or values.shape[1] != len(headers):
        raise ValueError('测量结果为空或列数不一致')
    if not np.array_equal(values[:, 0], np.arange(len(values))):
        raise ValueError('测量结果行号不连续，不能建立扫描对应关系')
    curves = {}
    for col, header in enumerate(headers[1:], 1):
        found = re.search(r'\[(\d+)\]', header)
        key = found.group(1) if found else header
        curves[key] = {'label': METRICS.get(key, header), 'values': values[:, col]}
    return curves


def root_at(roots, rows):
    """No stretching or extrapolation: roots columns are X pixel / scan line."""
    return np.interp(rows, roots[:, 1], roots[:, 0], left=np.nan, right=np.nan)


@dataclass
class Scan:
    intensity: np.ndarray
    profile: np.ndarray
    curves: dict
    name: str


class Dataset:
    def __init__(self, root, reference):
        self.root = Path(root).resolve()
        self.reference = self.root / reference
        if not self.reference.is_dir():
            raise FileNotFoundError(f'基准目录不存在：{self.reference}')
        self.jobs = {p.name.lower(): p for p in self.reference.iterdir()
                     if p.is_dir() and re.fullmatch(r'job_\d+', p.name, re.I)}
        self.runs = {p.name: p for p in sorted(self.root.iterdir())
                     if p.is_dir() and re.match(r'^\d{4}-\d{2}-\d{2}_', p.name)}

    def resolve(self, job, run=None):
        if job.lower() not in self.jobs:
            raise ValueError('未知 Job')
        if run is None:
            return self.jobs[job.lower()]
        if run not in self.runs:
            raise ValueError('未知实测记录')
        matches = {p.name.lower(): p for p in self.runs[run].iterdir() if p.is_dir()}
        if job.lower() not in matches:
            raise FileNotFoundError('本次实测没有该 Job')
        return matches[job.lower()]

    def reference_files(self, job):
        folder = self.resolve(job)
        for prefix in ('cam_corr_ref_', 'ref_'):
            paths = tuple(folder / f'{prefix}{name}.tif' for name in ('intensity', 'profile'))
            if all(p.is_file() for p in paths):
                return paths
        raise FileNotFoundError('此 Job 缺少基准 TIFF；未使用转换 PNG 替代')

    @lru_cache(maxsize=64)
    def config(self, job):
        folder = self.resolve(job)
        tree = ET.parse(folder / f'{folder.name}.xml').getroot()[0]
        sensor = {e.tag: e.findtext('val') for e in tree.findall('./children/Sensor/Properties/children/*')}
        general = {e.tag: e.findtext('val') for e in tree.findall('./children/allgemein/Properties/children/*')}
        scales = [float(sensor['scale_x']), float(general['distance_trigger']), float(sensor['scale_z'])]
        if not all(np.isfinite(s) and s > 0 for s in scales):
            raise ValueError('缺少有效的物理坐标分辨率')
        roots = np.loadtxt(folder / 'rootspline.rs', delimiter=';')
        if roots.ndim != 2 or roots.shape[1] != 2 or not np.all(np.isfinite(roots)) or np.any(np.diff(roots[:, 1]) <= 0):
            raise ValueError('根线格式无效或行坐标不递增')
        segments = []
        for seg in tree.findall('./children/Segmente/children/*'):
            v = {e.tag: e.findtext('val') for e in seg.findall('./children/allgemein/Properties/children/*')}
            segments.append({'start': int(v['start_index']), 'end': int(v['end_index']),
                             'weld': int(v['Naht_index']), 'type': int(v['segment_typ'])})
        return {'scales': scales, 'roots': roots, 'segments': segments,
                'height': int(sensor['dataHeight']), 'width': int(sensor['dataWidht']),
                'welds': len(tree.findall('./children/Nahtbereiche/children/*'))}

    @lru_cache(maxsize=8)
    def scan(self, job, run, offset=32768):
        if run == 'reference':
            intensity, profile = self.reference_files(job)
            result = Scan(read_image(intensity, offset), read_image(profile, offset), {}, intensity.name)
        else:
            folder = self.resolve(job, run)
            result = Scan(read_image(folder/'intensity.png'), read_image(folder/'profile.png'),
                          read_curves(folder/'results.csv'), 'intensity.png / profile.png')
            if any(len(c['values']) != result.profile.shape[0] for c in result.curves.values()):
                raise ValueError('测量曲线与实测扫描行数不一致')
        if result.intensity.shape != result.profile.shape:
            raise ValueError('二维图和轮廓图尺寸不一致')
        return result

    def catalog(self):
        jobs = []
        for key, folder in sorted(self.jobs.items()):
            try:
                self.reference_files(key)
                ready = True
            except FileNotFoundError:
                ready = False
            jobs.append({'id': key, 'name': folder.name, 'referenceReady': ready,
                         'runs': [n for n in self.runs if (self.runs[n]/folder.name).is_dir()]})
        return {'reference': self.reference.name, 'dataRoot': str(self.root), 'jobs': jobs,
                'runs': [{'id': n, 'serial': n.rsplit('_', 1)[-1],
                          'time': n[:19].replace('_', ' ', 1)} for n in self.runs]}
