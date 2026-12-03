"""P3 offline check: replay the app's renderer plan through the real
renderer/tesn_render.py against the fake ErsatzTV of the P2 gate, and require
exactly the steps the planner simulated (which the P2 gate compared with the
scripts). Then the two fallbacks: app unreachable with a saved plan, and with
nothing saved.

    npm run planner -- render <fixture.json> ref/render-app.json
    python tools/test_render.py ref/render-app.json

Exits 1 on any difference.
"""

import importlib.util
import json
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.stdout.reconfigure(encoding="utf-8")
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

from shadow_scripts import DAYS, FakeErsatzTV, describe  # noqa: E402
from tesn_scripts import _stub_etv_client  # noqa: E402

_stub_etv_client()
models = sys.modules["etv_client.models"]


class FakeWithContent(FakeErsatzTV):
    def __init__(self, ctx, tz):
        super().__init__(ctx, tz)
        self.declared = []

    def add_search(self, build_id, model):
        self.declared.append(model.kwargs["key"])

    def add_collection(self, build_id, model):
        self.declared.append(model.kwargs["key"])


def load_renderer(state_dir):
    spec = importlib.util.spec_from_file_location("tesn_render", ROOT / "renderer" / "tesn_render.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.STATE_DIR = state_dir
    mod.log = lambda channel, msg: None
    return mod


def build(mod, number, start, tz, serve):
    """One renderer build from `start` for DAYS days; `serve(path)` answers the app calls (raise = unreachable)."""
    mod._get = lambda path, timeout: serve(path)
    ctx = models.PlayoutContext()
    ctx.current_time = start
    ctx.finish_time = start + timedelta(days=DAYS)
    ctx.is_done = False
    api = FakeWithContent(ctx, tz)
    define_content, reset_playout, build_playout = mod.hooks(number)
    define_content(api, ctx, "test")
    build_playout(api, ctx, "test")
    return api, ctx


def unreachable(path):
    raise OSError("connection refused")


def main(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    tz = ZoneInfo(data["tz"])
    start = datetime.fromisoformat(data["capturedAt"].replace("Z", "+00:00")).astimezone(tz)
    failures = 0

    for number, ch in data["channels"].items():
        with tempfile.TemporaryDirectory() as state:
            mod = load_renderer(state)

            # 1) app reachable: same steps as the simulated plan
            def serve(p, ch=ch):
                return ch["content"] if p.endswith("/content") else ch["plan"]

            api, ctx = build(mod, number, start, tz, serve)
            want, have = ch["expected"], api.steps
            n = next((i for i, (a, b) in enumerate(zip(want, have)) if a != b), None)
            if n is None and len(want) == len(have):
                print(f"PASS {number}: {len(have)} steps replayed as planned")
            else:
                failures += 1
                n = n if n is not None else min(len(want), len(have))
                print(f"FAIL {number}: step {n + 1} differs\n  plan:     {describe(want[n] if n < len(want) else None)}"
                      f"\n  renderer: {describe(have[n] if n < len(have) else None)}")
            declared = set(api.declared)
            missing = {s["content"] for s in want if s["op"] in ("pad", "count")} - declared
            if missing:
                failures += 1
                print(f"FAIL {number}: pools used but never declared: {sorted(missing)}")

            # 2) app down, plan saved by build 1: a build 5 h later resumes it and reaches the finish
            later = start + timedelta(hours=5)
            api2, ctx2 = build(mod, number, later, tz, unreachable)
            past = [s for s in api2.steps if s["op"] == "pad" and s["until"] <= later.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%SZ")]
            if not ctx2.is_done or past:
                failures += 1
                print(f"FAIL {number}: saved plan replay (done={ctx2.is_done}, pads in the past={len(past)})")
            else:
                print(f"PASS {number}: app down, saved plan resumed from +5 h ({len(api2.steps)} steps)")

        # 3) app down, nothing saved: content from nowhere, FILLER-only grid still reaches the finish
        with tempfile.TemporaryDirectory() as empty:
            mod = load_renderer(empty)
            api3, ctx3 = build(mod, number, start, tz, unreachable)
            if not ctx3.is_done:
                failures += 1
                print(f"FAIL {number}: nothing saved, the build stopped at {ctx3.current_time}")
            else:
                print(f"PASS {number}: app down, nothing saved: filled with {sorted(set(api3.declared))}")

    print("\nP3 renderer check:", "PASS" if not failures else f"FAIL ({failures})")
    return 1 if failures else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1]))
