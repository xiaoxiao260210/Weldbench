import json
from pathlib import Path
import subprocess
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from weldbench.folder_picker import pick_folder, _dialog_lock


class FolderPickerTests(unittest.TestCase):
    def test_cancel_is_not_a_path(self):
        with patch('weldbench.folder_picker.subprocess.run',return_value=SimpleNamespace(returncode=0,stdout='null')):
            self.assertEqual(pick_folder('reference'),{'paths':[],'path':None})

    def test_real_selected_directory_and_lock_release(self):
        folder=Path('D:/WeldData/MMA_BVE_130_R1_Q')
        with patch('weldbench.folder_picker.subprocess.run',return_value=SimpleNamespace(returncode=0,stdout=json.dumps(str(folder)))):
            result=pick_folder('run')
            self.assertEqual(result['path'],str(folder.resolve()))
        with patch('weldbench.folder_picker.subprocess.run',side_effect=subprocess.TimeoutExpired('picker',300)):
            with self.assertRaises(ValueError):pick_folder('run')
        self.assertFalse(_dialog_lock.locked())

    def test_multiple_directories_returned_for_both_modes(self):
        paths=[str(p) for p in Path('D:/WeldData').glob('2025*')][:2]
        for kind in ('reference','run'):
            with patch('weldbench.folder_picker.subprocess.run',return_value=SimpleNamespace(returncode=0,stdout=json.dumps(paths))):
                result=pick_folder(kind)
                self.assertEqual(result['paths'],[str(Path(p).resolve()) for p in paths])

    def test_concurrent_dialog_is_rejected(self):
        _dialog_lock.acquire()
        try:
            with self.assertRaises(ValueError):pick_folder('reference')
        finally:_dialog_lock.release()
        with self.assertRaises(ValueError):pick_folder('invalid')
