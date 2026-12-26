"""Supervise the national graph and one optional digest-pinned regional graph."""
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time


def checked(path, expected):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 8 * 1024**2:
        raise ValueError(f"invalid metadata {path.name}")
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError(f"digest mismatch for {path.name}")
    return json.loads(raw)


def prepare(root, pin):
    if not re.fullmatch('[a-f0-9]{64}', pin):
        raise ValueError('invalid walking region pin')
    base = root / pin
    region = checked(base / 'region.json', pin)
    graph = base / 'graph'
    binding = checked(graph / 'binding.json', region['graphSha256'])
    if binding['sourceSha256'] != region['sourceSha256']:
        raise ValueError('different graph and network snapshots')
    config = checked(graph / 'config.json', binding['configSha256'])
    tiles = checked(graph / 'tiles.json', binding['tilesSha256'])
    if not 0 < len(tiles) <= 1800:
        raise ValueError('invalid graph tile inventory')
    directory = graph / 'tiles'
    total = 0
    for name, digest in tiles.items():
        if not re.fullmatch(r'[012]/(?:[0-9]{3}/){1,2}[0-9]{3}\.gph', name):
            raise ValueError('bad graph tile name')
        tile = directory / name
        total += tile.stat().st_size
        if total > 640 * 1024**2 or tile.resolve() != tile:
            raise ValueError('unexpected graph layout')
        h = hashlib.sha256()
        with tile.open('rb') as src:
            while chunk := src.read(262144):
                h.update(chunk)
        if h.hexdigest() != digest:
            raise ValueError(f'graph tile mismatch {name}')
    if {str(t.relative_to(directory)) for t in directory.rglob('*.gph')} != set(tiles):
        raise ValueError('unlisted graph tiles')
    config['mjolnir']['tile_dir'] = str(directory)
    config['httpd']['service']['listen'] = 'tcp://*:8003'
    # Keep ZeroMQ sockets private to each process. Paths in the immutable input
    # refer to the original standalone service on port 8002.
    return json.dumps(config).replace('ipc:///tmp/', 'ipc:///tmp/walk-')


def main():
    pin = os.environ.get('ROCKEXPLORER_WALKING_REGION_SHA256', '')
    national = ['valhalla_service', '/graph/config.json', '1']
    if not pin:
        os.execvp(national[0], national)
    target = Path('/tmp/walking-config.json')
    target.write_text(prepare(Path('/walking'), pin))
    children = []
    stopping = False

    def stop(*_):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        children.append(subprocess.Popen(national))
        children.append(subprocess.Popen(['valhalla_service', str(target), '1']))
        while not stopping and all(p.poll() is None for p in children):
            time.sleep(0.5)
        return 0 if stopping else 1
    finally:
        for p in children:
            if p.poll() is None:
                p.terminate()
        deadline = time.monotonic() + 6
        for p in children:
            try:
                p.wait(timeout=max(0, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait()


if __name__ == '__main__':
    sys.exit(main())
