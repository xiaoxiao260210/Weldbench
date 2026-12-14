"""Native folder dialog in a short-lived UI process, separate from HTTP workers."""
import json
from pathlib import Path
import subprocess
import sys
import threading

_dialog_lock=threading.Lock()


def pick_folder(kind,initial=''):
    if kind not in ('reference','run'):raise ValueError('无效文件夹类型')
    if not _dialog_lock.acquire(blocking=False):raise ValueError('文件夹选择窗口已打开，请先完成或取消选择')
    try:
        result=subprocess.run([sys.executable,'-m','weldbench.folder_picker',kind,str(initial)],
            capture_output=True,text=True,encoding='utf-8',timeout=300,
            creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        if result.returncode:raise ValueError('无法打开系统文件夹选择窗口，请重试')
        selected=json.loads(result.stdout)
        if isinstance(selected,str):selected=[selected]
        paths=[]
        for value in selected or []:
            path=Path(value).resolve()
            if not path.is_dir():raise ValueError('选择的文件夹不存在或无法访问')
            if str(path) not in paths:paths.append(str(path))
        return {'paths':paths,'path':paths[0] if paths else None}
    except subprocess.TimeoutExpired:raise ValueError('文件夹选择已超时，请重新选择')
    finally:_dialog_lock.release()


def main():
    from .windows_folders import select_folders
    kind,initial=sys.argv[1:3]
    title='WeldBench - 多选基准文件夹（Ctrl / Shift）' if kind=='reference' else 'WeldBench - 多选实测文件夹（Ctrl / Shift）'
    print(json.dumps(select_folders(title,initial),ensure_ascii=True),flush=True)


if __name__=='__main__':main()
