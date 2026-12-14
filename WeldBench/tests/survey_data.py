"""Read-only real-data survey. Run from project root; does not establish accuracy."""
import os
os.environ.setdefault('OMP_NUM_THREADS','4')
import json
import sys
import time
from collections import Counter
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from weldbench.data import Dataset
from weldbench.analysis import Analyzer


def main():
    dataset=Dataset(r'D:\WeldData','MMA_BVE_130_R1_Q')
    analyzer=Analyzer(dataset);rows=[];started=time.time()
    for run in dataset.runs:
        for job in dataset.catalog()['jobs']:
            if not job['referenceReady']:continue
            try:
                data=analyzer.compare(job['id'],run)['payload']
                json.dumps(data,allow_nan=False)
                rows.append({'run':run,'job':job['id'],'ok':True,
                             'imageAccepted':data['alignment']['image']['accepted'],
                             'icpAccepted':data['alignment']['icp']['accepted'],
                             'overlap':round(data['overlap'],3),'shape':data['shape'],
                             'mappingVerified':data['mappingVerified']})
            except Exception as error:
                rows.append({'run':run,'job':job['id'],'ok':False,'error':str(error)})
            if len(rows)%30==0:print(f'Checked {len(rows)} combinations',flush=True)
    report={'count':len(rows),'seconds':round(time.time()-started,1),
            'passed':sum(r['ok'] for r in rows),
            'imageAccepted':sum(r.get('imageAccepted',False) for r in rows),
            'icpAccepted':sum(r.get('icpAccepted',False) for r in rows),
            'errors':dict(Counter(r['error'] for r in rows if not r['ok'])),'records':rows}
    target=Path('artifacts');target.mkdir(exist_ok=True)
    (target/'data-survey.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({k:v for k,v in report.items() if k!='records'},ensure_ascii=False),flush=True)
    return int(report['passed']!=report['count'])


if __name__=='__main__':sys.exit(main())
