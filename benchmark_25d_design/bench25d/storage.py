from __future__ import annotations
import json
import os
import sqlite3
import tempfile
from pathlib import Path


def atomic_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=path.parent, prefix=path.name + '.', suffix='.tmp')
    try:
        with os.fdopen(fd, 'w') as stream:
            json.dump(value, stream, allow_nan=False, sort_keys=True, indent=2)
            stream.write('\n'); stream.flush(); os.fsync(stream.fileno())
        os.replace(temp, path)
        fd = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def connect(directory):
    db = sqlite3.connect(Path(directory) / 'progress.sqlite')
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('PRAGMA synchronous=FULL')
    db.executescript('''
      CREATE TABLE IF NOT EXISTS trials (
        id TEXT PRIMARY KEY, request TEXT NOT NULL, state TEXT NOT NULL,
        committed_path TEXT, committed_hash TEXT);
      CREATE TABLE IF NOT EXISTS attempts (
        trial TEXT NOT NULL, number INTEGER NOT NULL, state TEXT NOT NULL,
        result_path TEXT, reason TEXT, PRIMARY KEY(trial, number));
    ''')
    return db


class CampaignLock:
    """Kernel lock released on process death; no stale PID guessing."""
    def __init__(self, directory):
        self.path = Path(directory) / '.coordinator.lock'

    def __enter__(self):
        import fcntl
        self.stream = self.path.open('a+')
        try:
            fcntl.flock(self.stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            self.stream.close()
            raise RuntimeError('another coordinator owns this campaign') from None
        return self

    def __exit__(self, *args):
        self.stream.close()
