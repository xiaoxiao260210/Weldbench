"""Project workflow tests against read-only real data; outputs use temporary storage."""
import tempfile
import unittest
from pathlib import Path
import time
from weldbench.projects import Projects
from weldbench.report import report
import fitz

ROOT=Path(r'D:\WeldData');REF=ROOT/'MMA_BVE_130_R1_Q'

class ProjectTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(dir="artifacts");self.store=Projects(self.tmp.name)
        self.p=self.store.create(dict(name='验证项目',reference=str(REF),folders=[str(p) for p in ROOT.glob('2025*')]))
    def tearDown(self):self.tmp.cleanup()
    def test_gate_and_validation_atomic(self):
        p=self.p
        self.assertGreater(len(p['seams']),50)
        with self.assertRaises(ValueError):self.store.start(p['id'])
        s=p['seams'][0]
        with self.assertRaises(ValueError):self.store.update_seam(p['id'],s['id'],dict(status='excluded',reason=''))
        self.assertEqual(self.store.get(p['id'])['version'],1)
        with self.assertRaises(ValueError):self.store.update_seam(p['id'],s['id'],dict(half=30))
        with self.assertRaises(ValueError):self.store.path('../escape')
        self.assertEqual(Projects(self.tmp.name).get(p['id'])['name'],'验证项目')
    def test_batch_snapshot_report(self):
        p=self.p
        for s in p['seams']:
            s.update(status='confirmed' if s['job']=='job_27' else 'excluded',reason='本轮测试排除其他焊缝')
            if s['job']=='job_27':s['rootCorrections']=[[0,.1]]
        self.store.write(p);b=self.store.start(p['id'])
        # A later edit must not leak into the running task or its snapshot.
        s=next(s for s in p['seams'] if s['job']=='job_27')
        self.store.update_seam(p['id'],s['id'],dict(threshold=2.,rootCorrections=[[0,.2]]))
        deadline=time.time()+60
        while time.time()<deadline:
            p=self.store.get(p['id']);b=p['batches'][0]
            if b['status']!='running':break
            time.sleep(.1)
        self.assertEqual(b['status'],'completed');self.assertEqual(b['done'],3)
        self.assertEqual(next(s for s in b['snapshot'] if s['job']=='job_27')['threshold'],1.)
        self.assertEqual(next(s for s in b['snapshot'] if s['job']=='job_27')['rootCorrections'],[[0,.1]])
        self.assertEqual(b['rangeMode'],'continuous')
        self.assertTrue(all(s['rangeMode']=='continuous' for s in b['snapshot']))
        self.assertTrue(all(r['state']=='review' for r in b['results']))
        self.assertTrue(all(r['metrics']['weld']['count']>0 for r in b['results']))
        self.assertTrue(all(all(v is None for v in r['curves']['weld'][:19]) for r in b['results']))
        r=b['results'][0];original_state=r['state'];original_version=p['version']
        with self.assertRaises(ValueError):self.store.review(p['id'],b['id'],r['seam'],r['run'],dict(conclusion='no-change',note=''))
        self.store.review(p['id'],b['id'],r['seam'],r['run'],dict(conclusion='data-issue',note='坐标仍需核实，暂停工艺判断。'))
        p=self.store.review(p['id'],b['id'],r['seam'],r['run'],dict(conclusion='open',note='等待配套基准数据'))
        p=Projects(self.tmp.name).get(p['id']);b=p['batches'][0]
        self.assertEqual(p['version'],original_version)
        self.assertEqual(b['results'][0]['state'],original_state)
        self.assertEqual(len(b['reviews'][r['seam']+':'+r['run']]),2)
        pdf=report(p,b);doc=fitz.open(stream=pdf,filetype='pdf');self.assertGreater(len(doc),3)
        text=''.join(page.get_text() for page in doc)
        self.assertIn('WeldBench',text);self.assertIn('Job_27',text)
        self.assertIn('等待配套基准数据',text)
        self.assertIn('项目校正',text)
        self.assertIn('连续分析',text)
        out=Path('artifacts');out.mkdir(exist_ok=True);(out/'phase2-report.pdf').write_bytes(pdf)
        doc[0].get_pixmap(matrix=fitz.Matrix(1.5,1.5)).save(out/'phase2-report-1.png')
        doc[1].get_pixmap(matrix=fitz.Matrix(1.5,1.5)).save(out/'phase2-report-2.png')
    def test_restart_marks_interrupted(self):
        p=self.p;p['batches']=[dict(status='running')];self.store.write(p)
        self.store.recover();self.assertEqual(self.store.get(p['id'])['batches'][0]['status'],'interrupted')

    def test_legacy_history_range_mode_is_not_changed_by_current_continuous_policy(self):
        p=self.p;s=dict(next(s for s in p['seams'] if s['job']=='job_18'),align='raw');s.pop('rangeMode',None)
        legacy=self.store.result(p,s,'run_1',historical=True)
        current=self.store.result(p,s,'run_1')
        self.assertEqual(legacy['payload']['rangeMode'],'segments')
        self.assertEqual(current['payload']['rangeMode'],'continuous')
        self.assertIs(self.store.result(p,s,'run_1',historical=True)['masks'],legacy['masks'])
        new_snapshot=dict(s,rangeMode='continuous')
        self.assertEqual(self.store.result(p,new_snapshot,'run_1',historical=True)['payload']['rangeMode'],'continuous')

    def test_root_correction_analysis_cache_and_history_are_isolated(self):
        import copy
        import numpy as np
        p=self.p;s=next(s for s in p['seams'] if s['job']=='job_18');s['align']='raw'
        original=self.store.result(p,s,'run_1')
        d,a=self.store.context(p);cfg=d.config(s['job']);source=cfg['roots'].copy()
        points=[[float(cfg['roots'][0,1]),.53],[float(cfg['roots'][-1,1]),.53]]
        with self.assertRaises(ValueError):self.store.update_seam(p['id'],s['id'],dict(rootCorrections=[[1,float('nan')]]))
        self.assertEqual(self.store.get(p['id'])['version'],1)
        updated=self.store.update_seam(p['id'],s['id'],dict(rootCorrections=points,align='raw'))
        edited=next(s for s in updated['seams'] if s['job']=='job_18')
        result=self.store.result(updated,edited,'run_1')
        valid=np.isfinite(original['roots'])
        np.testing.assert_allclose(result['roots'][valid]-original['roots'][valid],.53/cfg['scales'][0])
        self.assertFalse(np.array_equal(result['masks']['weld'],original['masks']['weld']))
        self.assertIs(self.store.result(p,s,'run_1')['roots'],original['roots'])
        frozen=copy.deepcopy(edited)
        from unittest.mock import patch
        icp_seam=dict(edited,align='icp')
        with patch('weldbench.analysis.rigid_icp',return_value=(np.eye(4),dict(accepted=True))) as icp:
            self.store.result(updated,icp_seam,'run_1')
        np.testing.assert_equal(icp.call_args.args[2],result['roots'])
        self.store.update_seam(p['id'],s['id'],dict(rootCorrections=[]))
        np.testing.assert_equal(self.store.result(updated,frozen,'run_1')['roots'],result['roots'])
        np.testing.assert_equal(cfg['roots'],source)
        v=self.store.preview(updated['id'],s['id']);self.assertFalse(v['rootCorrections'])
        self.assertFalse(np.any(np.asarray(v['roots'])!=source))

    def test_reference_preview_surface_is_sampled_physical_height(self):
        import numpy as np
        p=self.p;s=next(s for s in p['seams'] if s['job']=='job_11')
        v=self.store.preview(p['id'],s['id']);surface=v['surface']
        d,_=self.store.context(p)
        ref=d.reference_batch(s['job'],s['offset'],s['rootStart'],s['inner'],s['outer'])['scan']
        expected=ref.profile[::surface['rowStep'],::surface['colStep']]*v['scales'][2]
        actual=np.array(surface['heights'],dtype=float)
        self.assertEqual(actual.shape,expected.shape)
        self.assertLessEqual(actual.shape[0],300);self.assertLessEqual(actual.shape[1],128)
        self.assertTrue(np.any(np.isfinite(actual)));self.assertTrue(np.any(~np.isfinite(actual)))
        np.testing.assert_allclose(actual[expected>0],expected[expected>0],atol=.0001)
        self.assertTrue(np.all(np.isnan(actual[expected<=0])))
        self.assertEqual(v['segments'],s['segments'])
        self.assertEqual(v['source']['xmlShape'],[d.config(s['job'])['height'],d.config(s['job'])['width']])
        self.assertEqual(v['source']['rootFile'],str(REF/'Job_11'/'rootspline.rs'))
        self.assertTrue(all(Path(f).is_file() for f in v['source']['files']))
        self.assertEqual(v['defaults']['first'],min(seg['start'] for seg in s['segments']))
        self.assertEqual(v['defaults']['half'],3.)

    def test_measured_preview_labels_actual_png_offset(self):
        runs=sorted(ROOT.glob('2025*'));self.store.default_reference=str(REF)
        p=self.store.create(dict(name='PNG来源验证',references=[str(runs[0])],folders=[str(runs[1])]))
        s=next(s for s in p['seams'] if s['job']=='job_27');v=self.store.preview(p['id'],s['id'])
        self.assertIn('PNG',v['source']['format']);self.assertEqual(v['source']['offsetApplied'],0)
        self.assertEqual(v['defaults']['offset'],32768) # TIFF assumption is not applied to raw PNG.
        self.assertTrue(all(Path(f).suffix=='.png' for f in v['source']['files']))

    def test_delete_restore_preserves_source_files(self):
        p=self.p;source=REF/'Job_18'/'cam_corr_ref_intensity.tif';size=source.stat().st_size
        self.store.delete(p['id'])
        self.assertFalse(self.store.listing());self.assertEqual(self.store.deleted()[0]['id'],p['id'])
        with self.assertRaises(FileNotFoundError):self.store.get(p['id'])
        restored=self.store.restore(p['id'])
        self.assertEqual(restored,p);self.assertFalse(self.store.deleted());self.assertEqual(source.stat().st_size,size)
        self.store.active.add(p['id'])
        try:
            with self.assertRaises(ValueError):self.store.delete(p['id'])
        finally:self.store.active.remove(p['id'])
        with self.assertRaises(ValueError):self.store.delete('../outside')

    def test_measured_reference_batch_and_legacy_configuration(self):
        runs=sorted(ROOT.glob('2025*'));self.store.default_reference=str(REF)
        p=self.store.create(dict(name='平均参考验证',references=[str(p) for p in runs[:2]],folders=[str(runs[2])]))
        self.assertEqual(len(p['references']),2);self.assertEqual(p['configurationReference'],str(REF))
        p=Projects(self.tmp.name).get(p['id'])
        s=next(s for s in p['seams'] if s['job']=='job_27')
        r=self.store.result(p,s,'run_1');v=r['payload']
        self.assertEqual(v['baseline']['usable'],2);self.assertTrue(v['baseline']['ready'])
        self.assertEqual(v['shape'],[1800,512])
        self.assertGreater(v['excessMetrics']['weld']['count'],1000)
        section=self.store.context(p)[1].slice(r,100)
        self.assertEqual(len(section['referenceLower']),512)
        self.assertIn('envelopeExcess',v['curves'])

if __name__=='__main__':unittest.main()

