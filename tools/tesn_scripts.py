"""Load the live TESN scripts (tesn_vct_main.py, tesn_main_event.py,
tesn_live_watch.py, tesn_postgame.py) as modules, without ErsatzTV.

`etv_client` only exists inside the ErsatzTV image, so it is stubbed: the
scripts only use it inside functions, never at import time. Nothing in the
scripts runs on import (their CLI code is behind `if __name__ == "__main__"`).
"""

import importlib.util
import sys
import types
from pathlib import Path

SCRIPTS = {
    "vct": "tesn_vct_main.py",
    "main": "tesn_main_event.py",
    "watch": "tesn_live_watch.py",
    "postgame": "tesn_postgame.py",
}


def _stub_etv_client():
    if "etv_client" in sys.modules:
        return
    pkg = types.ModuleType("etv_client")
    models = types.ModuleType("etv_client.models")

    class _Model:
        def __init__(self, *a, **kw):
            self.args, self.kwargs = a, kw

    for name in ("ContentCollection", "ContentSearch", "ControlStartEpgGroup", "PlayoutContext",
                 "PlayoutCount", "PlayoutPadUntilExact", "ControlGraphicsOn", "ControlGraphicsOff",
                 "ContentCreatePlaylist", "PlaylistItem"):
        setattr(models, name, type(name, (_Model,), {}))
    pkg.models = models
    sys.modules["etv_client"] = pkg
    sys.modules["etv_client.models"] = models


def load(scripts_dir):
    """{"vct": module, "main": module, "watch": module, "postgame": module}"""
    _stub_etv_client()
    out = {}
    for key, name in SCRIPTS.items():
        path = Path(scripts_dir) / name
        if not path.exists():
            sys.exit(f"missing {path}")
        spec = importlib.util.spec_from_file_location(f"tesn_ref_{key}", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        out[key] = mod
    return out


def tz_name(mod):
    tz = getattr(mod, "LOCAL_TZ", None) or getattr(mod, "TZ", None)
    return getattr(tz, "key", None)
