"""Host-only pressure admission for a bounded, single-process image worker."""
import json, os, re, subprocess, sys, time
from pathlib import Path


def allowed():
    root=Path('/run/topomare')
    p,t=root/'pressure-state.json',root/'workload-summary/background-throttle.json'
    if any(not 0<=time.time()-f.stat().st_mtime<90 for f in [p,t]):
        return False
    a,b=json.loads(p.read_bytes()),json.loads(t.read_bytes())
    for name in ('rockingest','rockdb','rockexplorer','platform','rockdev'):
        pressure=Path('/sys/fs/cgroup/topomare.slice/topomare-'+name+'.slice/io.pressure').read_text()
        full=re.search(r"full avg10=([\d.]+) avg60=([\d.]+)",pressure)
        if not full or max(map(float,full.groups()))>=5:
            return False
    return (a['availableMiB']>2700 and a['ioFullAvg10']<5 and not a['consecutiveIoSamples']
            and not a['emergencyMode'] and not a['containerEngine']['stalled']
            and not b['starving'] and not b['throttled'])


if __name__=='__main__':
    token=Path(os.environ['RUNTIME_DIRECTORY'])/'open'
    proc=subprocess.Popen(sys.argv[1:])
    try:
        while proc.poll() is None:
            try: ok=allowed() and not (token.parent/'hold').exists()
            except (OSError,ValueError,KeyError):ok=False
            if ok:token.touch()
            else:token.unlink(missing_ok=True)
            try:proc.wait(timeout=15)
            except subprocess.TimeoutExpired:pass
    finally:
        token.unlink(missing_ok=True)
    sys.exit(proc.wait())
