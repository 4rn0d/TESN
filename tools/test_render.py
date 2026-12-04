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


class FakeAligned(FakeWithContent):
    """Items of ITEM_MINUTES, so programmes end off the quarter hour; records filler kinds."""
    ITEM_MINUTES = 22

    def peek_next(self, build_id, key):
        return type("Peek", (), {"milliseconds": self.ITEM_MINUTES * 60_000})()

    def add_count(self, build_id, model):
        self.steps.append({"op": "count", "at": self.ctx.current_time, "content": model.kwargs["content"]})
        self.ctx.current_time = self.ctx.current_time + timedelta(minutes=self.ITEM_MINUTES * model.kwargs["count"])
        return self._ctx()

    def pad_until_exact(self, build_id, model):
        ctx = super().pad_until_exact(build_id, model)
        self.steps[-1]["fillerKind"] = model.kwargs.get("filler_kind")
        return ctx


def load_renderer(state_dir):
    spec = importlib.util.spec_from_file_location("tesn_render", ROOT / "renderer" / "tesn_render.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.STATE_DIR = state_dir
    mod.log = lambda channel, msg: None
    return mod


def build(mod, number, start, tz, serve, fake=None):
    """One renderer build from `start` for DAYS days; `serve(path)` answers the app calls (raise = unreachable)."""
    mod._get = lambda path, timeout: serve(path)
    ctx = models.PlayoutContext()
    ctx.current_time = start
    ctx.finish_time = start + timedelta(days=DAYS)
    ctx.is_done = False
    api = (fake or FakeWithContent)(ctx, tz)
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

        # 4) programmes start every 15 min: each grid item is followed by a break to the next mark
        with tempfile.TemporaryDirectory() as state:
            mod = load_renderer(state)

            def serve_aligned(p, ch=ch):
                return {**ch["content"], "alignMinutes": 15} if p.endswith("/content") else ch["plan"]

            api4, ctx4 = build(mod, number, start, tz, serve_aligned, FakeAligned)
            steps = api4.steps
            after_break = [b for a, b in zip(steps, steps[1:])
                           if a["op"] == "pad" and a["content"] == "FILLER" and b["op"] == "count"]
            off = [b["at"] for b in after_break if b["at"].astimezone(tz).minute % 15 or b["at"].second]
            unflagged = [s for s in steps if s["op"] == "pad" and s["content"] == "FILLER" and not s["title"]
                         and s.get("fillerKind") != "PostRoll"]
            counts = sum(1 for s in steps if s["op"] == "count")
            # every programme (grid item or anchored show) ending off the mark is followed by a break
            def on_mark(at):
                t = at if isinstance(at, datetime) else datetime.fromisoformat(at.replace("Z", "+00:00"))
                return t.astimezone(tz).minute % 15 == 0 and t.second == 0
            unpadded = [a["content"] for a, b in zip(steps, steps[1:])
                        if a["op"] == "count" and not (b["op"] == "pad" and b["content"] == "FILLER") and not on_mark(b["at"])]
            shows = {s["content"] for s in ch["plan"]["steps"] if s["op"] == "count"}
            shows_padded = all(any(a["op"] == "count" and a["content"] == show and b["op"] == "pad"
                                   and b["content"] == "FILLER" for a, b in zip(steps, steps[1:])) for show in shows)
            # ads never go out as a pool's fallback, where ErsatzTV can't flag them as filler
            fallback_ads = [s["content"] for s in steps if s["op"] == "pad" and s["content"] != "FILLER"
                            and not s["title"] and s["fallback"] == "FILLER"]
            if not ctx4.is_done or not after_break or off or unflagged or unpadded or not shows_padded or fallback_ads:
                failures += 1
                print(f"FAIL {number}: aligned build (done={ctx4.is_done}, after breaks={len(after_break)}, "
                      f"off the mark={off[:3]}, breaks without filler kind={len(unflagged)}, "
                      f"programmes without a break={unpadded[:3]}, shows padded={shows_padded}, "
                      f"ads as fallback={fallback_ads[:3]})")
            else:
                print(f"PASS {number}: every 15 min: {counts} programmes, {len(after_break)} start after a break on the mark")

            # 5) every 15 min with only ads to play (no grid): one flagged break, never ads as programmes
            def serve_ads_only(p, ch=ch):
                return {**ch["content"], "alignMinutes": 15, "dayparts": []} if p.endswith("/content") else {"steps": []}

            api5, ctx5 = build(mod, number, start, tz, serve_ads_only, FakeAligned)
            ad_programmes = [s for s in api5.steps if s["op"] == "count" and s["content"] == "FILLER"]
            unflagged5 = [s for s in api5.steps if s["op"] == "pad" and s.get("fillerKind") != "PostRoll"]
            if not ctx5.is_done or ad_programmes or unflagged5:
                failures += 1
                print(f"FAIL {number}: ads only (done={ctx5.is_done}, ads counted as programmes={len(ad_programmes)}, "
                      f"breaks without filler kind={len(unflagged5)})")
            else:
                print(f"PASS {number}: ads only, every 15 min: {len(api5.steps)} breaks, no ad counted as a programme")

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
