import io
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import Mock,patch

from weldbench.dev_runtime import DevRuntime,source_revision,validate_python,drain_from_stdin
from weldbench.devhost import load_config,Supervisor


class DevelopmentTests(unittest.TestCase):
    def test_source_changes_are_detected_without_watching_bytecode(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);p=root/'backend.py';p.write_text('answer=1')
            first=source_revision(root,'*.py')
            cache=root/'__pycache__';cache.mkdir();(cache/'ignored.py').write_text('ignore=True')
            self.assertEqual(first,source_revision(root,'*.py'))
            p.write_text('answer=23');self.assertNotEqual(first,source_revision(root,'*.py'))
            validate_python(root);self.assertEqual(list(root.glob('*.pyc')),[])
            p.write_text('def broken(')
            with self.assertRaises(SyntaxError):validate_python(root)

    def test_shutdown_and_parent_exit_both_request_graceful_drain(self):
        for text in ('stop\n',''):
            runtime=DevRuntime();server=Mock()
            drain_from_stdin(server,runtime,io.StringIO(text))
            self.assertTrue(runtime.draining.is_set());server.shutdown.assert_called_once()

    def test_request_count_unwinds_even_on_failure_and_live_updates_can_be_disabled(self):
        runtime=DevRuntime();projects=Mock(lock=threading.Lock(),active={'running'})
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);(root/'web').mkdir()
            runtime.enabled=True
            with self.assertRaises(ValueError):
                with runtime.request():
                    self.assertEqual(runtime.status(root,projects)['activeBatches'],1)
                    raise ValueError('request failed')
            self.assertEqual(runtime.requests,0)
            runtime.live_update=False;self.assertFalse(runtime.status(root,projects)['enabled'])

    def test_invalid_python_does_not_stop_running_worker(self):
        status=Mock();host=Supervisor(dict(port=8766),status);host.process=Mock()
        with patch('weldbench.devhost.validate_python',side_effect=SyntaxError('unfinished edit')):
            host.request_restart()
        host.process.stdin.write.assert_not_called();self.assertFalse(host.restart)

    def test_config_defaults_and_validation(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);self.assertTrue(load_config(root)['autoReload'])
            for value in ({'port':80},{'autoReload':'yes'}):
                (root/'WeldBench.launcher.json').write_text(json.dumps(value))
                with self.assertRaises(ValueError):load_config(root)


if __name__=='__main__':unittest.main()
