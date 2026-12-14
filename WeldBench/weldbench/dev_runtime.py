"""Local development lifecycle; no network control or writes to scan data."""
from contextlib import contextmanager
import hashlib
import os
from pathlib import Path
import threading
from uuid import uuid4


def source_revision(folder, pattern):
    digest=hashlib.sha256()
    for path in sorted(Path(folder).rglob(pattern)):
        if not path.is_file() or '__pycache__' in path.parts:continue
        info=path.stat()
        digest.update(f'{path.relative_to(folder)}:{info.st_mtime_ns}:{info.st_size}'.encode())
    return digest.hexdigest()


def validate_python(folder):
    """Validate without importing replacement code or touching bytecode caches."""
    for path in sorted(Path(folder).rglob('*.py')):
        compile(path.read_bytes(),str(path),'exec')


class DevRuntime:
    def __init__(self):
        self.enabled=False
        self.live_update=True
        self.server_id=os.environ.get('WELDBENCH_DEV_SESSION') or uuid4().hex
        self.draining=threading.Event()
        self.lock=threading.Lock()
        self.requests=0

    @contextmanager
    def request(self):
        with self.lock:self.requests+=1
        try:yield
        finally:
            with self.lock:self.requests-=1

    def status(self,root,projects):
        with projects.lock:batches=len(projects.active)
        with self.lock:requests=max(0,self.requests-1)
        return dict(enabled=self.enabled and self.live_update,serverId=self.server_id,
                    webRevision=source_revision(root/'web','*') if self.enabled else '',
                    draining=self.draining.is_set(),activeBatches=batches,activeRequests=requests)


def drain_from_stdin(server,runtime,stream):
    # EOF also shuts down the owned server if the launcher has gone away.
    for line in stream:
        if line.strip()=='stop':break
    runtime.draining.set()
    server.shutdown()
