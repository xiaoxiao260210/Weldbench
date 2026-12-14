from pathlib import Path
from types import SimpleNamespace
import unittest
import numpy as np
from weldbench.analysis import Analyzer
from weldbench.data import Scan


class ContinuousRangeTests(unittest.TestCase):
    def test_real_values_in_xml_gaps_remain_in_curves_without_filling_missing_measurements(self):
        h,w=15,40
        cfg=dict(scales=[1.,1.,.01],height=h,width=w,welds=1,
                 roots=np.column_stack((np.full(h,20.),np.arange(h))),
                 segments=[dict(start=1,end=3,weld=0),dict(start=4,end=8,weld=-1),dict(start=9,end=12,weld=0)])
        image=np.arange(h*w,dtype=np.float32).reshape(h,w)+1000
        reference=np.full((h,w),1000.);current=reference+10
        reference[6]=0;current[6]=0
        scans={'reference':Scan(image,reference,{},'reference'),
               'run':Scan(image,current,{'width':dict(label='原始宽度',values=np.arange(h,dtype=float))},'run')}
        dataset=SimpleNamespace(reference=Path('reference'),runs={'run':Path('run')},config=lambda job:cfg,
                                scan=lambda job,run,offset=0:scans[run])
        a=Analyzer(dataset)
        args=dict(offset=0,align='raw',first=1,last=12,weld_id=0,weld=2,inner=5,outer=8)
        continuous=a.compare('job','run',**args)
        legacy=a.compare('job','run',**args,range_mode='segments')
        for row in [4,5,7,8]:
            self.assertIsNotNone(continuous['payload']['curves']['weld'][row])
            self.assertEqual(continuous['payload']['native']['width']['values'][row],row)
            self.assertIsNone(legacy['payload']['curves']['weld'][row])
            self.assertIsNone(legacy['payload']['native']['width']['values'][row])
        for row in [0,6,13,14]:self.assertIsNone(continuous['payload']['curves']['weld'][row])
        self.assertIsNone(continuous['payload']['native']['width']['values'][6])
        self.assertGreater(continuous['payload']['metrics']['weld']['after']['count'],legacy['payload']['metrics']['weld']['after']['count'])
        self.assertEqual(continuous['payload']['rangeMode'],'continuous')
        self.assertEqual(legacy['payload']['rangeMode'],'segments')
        self.assertIs(a.compare('job','run',**args,range_mode='segments'),legacy)
