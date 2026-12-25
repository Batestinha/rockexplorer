"""Pause between images if the service supervisor has withdrawn admission."""
import time
from pathlib import Path


def allowed():
    while True:
        try:
            if 0 <= time.time()-Path('/gate/open').stat().st_mtime < 45:
                return True
        except FileNotFoundError:
            pass
        time.sleep(20)
