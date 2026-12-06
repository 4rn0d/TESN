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
import urllib.parse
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


class FakeStable(FakeAligned):
    """Accepts create_playlist (ErsatzTV >= 26.x): records what each wrapper wraps."""

    def create_playlist(self, build_id, model):
        items = model.kwargs["items"]
        self.declared.append(model.kwargs["key"])
        self.wraps = {**getattr(self, "wraps", {}), model.kwargs["key"]: [i.kwargs["content"] for i in items]}


class FakeShows(FakeWithContent):
    """Items of known lengths per pool (ads 30 s, bumpers 15 s, the rest 22 min); EMPTY has
    nothing. Records counts with their filler kind, and graphics on/off."""
    LENGTHS = {"FILLER": 30, "BUMPERS": 15}

    def seconds(self, key):
        return self.LENGTHS.get(key, 22 * 60)

    def peek_next(self, build_id, key):
        if key == "EMPTY":
            raise RuntimeError("no items")
        return type("Peek", (), {"milliseconds": self.seconds(key) * 1000})()

    def add_count(self, build_id, model):
        kw = model.kwargs
        self.steps.append({"op": "count", "at": self.ctx.current_time, "content": kw["content"],
                           "fillerKind": kw.get("filler_kind")})
        self.ctx.current_time = self.ctx.current_time + timedelta(seconds=self.seconds(kw["content"]) * kw["count"])
        return self._ctx()

    def graphics_on(self, build_id, model):
        self.steps.append({"op": "graphics_on", "at": self.ctx.current_time, "elements": model.kwargs["graphics"]})

    def graphics_off(self, build_id, model):
        self.steps.append({"op": "graphics_off", "at": self.ctx.current_time})


def show_run(key, segments, ending="ads", breaks=None, bumper=None, require=False, graphics=None):
    return {"key": key, "title": key.title(), "segments": [{"fallback": "FILLER", "n": 1, **s} for s in segments],
            "breaks": breaks, "ending": ending, "bumper": bumper, "requireItems": require, "graphics": graphics}


def check_shows(mod, number, ch, start, tz):
    """7) custom shows (op "show"): one guide group, breaks of whole ads within their bounds,
    the ending landing on the slot's end (or past it for an overrun), poolHasItems fallbacks."""
    failures = 0
    content = {**ch["content"], "alignMinutes": 0,
               "pools": ch["content"]["pools"] + [{"key": k, "kind": "search", "query": k, "order": "shuffle"}
                                                  for k in ("BUMPERS", "EMPTY")]}
    content_pool = next(p["key"] for p in ch["content"]["pools"] if p["key"] not in ("FILLER",) and not p["key"].startswith("LIVE"))
    t0 = start.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    iso = lambda t: t.isoformat()
    cases = {
        "breaks+bumper": (show_run("DAILY", [{"pool": content_pool, "mode": "fill"}], ending="bumper", bumper="BUMPERS",
                                   breaks={"between": "items", "minSeconds": 60, "maxSeconds": 90},
                                   graphics={"elements": ["text/bug.yml"], "variables": {}}), 3),
        "fallback show": ([show_run("NEEDS_ITEMS", [{"pool": "EMPTY", "mode": "fill"}], require=True),
                           show_run("BEST_OF", [{"pool": content_pool, "mode": "fill"}])], 2),
        "overrun": (show_run("REWIND", [{"pool": "BUMPERS", "mode": "count"}, {"pool": content_pool, "mode": "count", "n": 3},
                                        {"pool": "BUMPERS", "mode": "count"}], ending="overrun"), 1),
    }
    for name, (runs, hours) in cases.items():
        runs = runs if isinstance(runs, list) else [runs]
        until = t0 + timedelta(hours=hours)
        plan = {"version": "test", "steps": [{"op": "show", "until": iso(until), "candidates": runs, "fallback": content_pool}]}

        def serve(p):
            return content if p.endswith("/content") else plan
        with tempfile.TemporaryDirectory() as state:
            m = load_renderer(state)
            api, ctx = build(m, number, t0, tz, serve, FakeShows)
        steps = api.steps
        opened = [i for i, s in enumerate(steps) if s["op"] == "epg_start"]
        closed = [i for i, s in enumerate(steps) if s["op"] == "epg_stop"]
        problems = []
        if len(opened) < 1 or len(closed) < 1 or not opened[0] < closed[0]:
            problems.append("no guide group around the show")
        else:
            inside = steps[opened[0] + 1:closed[0]]
            title = steps[opened[0]]["title"]
            want = [r for r in runs if not (r["requireItems"] and any(s["pool"] == "EMPTY" for s in r["segments"]))][0]
            if title != want["title"]:
                problems.append(f"airs {title!r}, expected {want['title']!r}")
            end = ctx_end = None
            # where the show ends: the first step after the group
            after = steps[closed[0] + 1] if closed[0] + 1 < len(steps) else None
            ctx_end = after["at"] if after else None
            ctx_end = ctx_end if isinstance(ctx_end, datetime) else (datetime.fromisoformat(ctx_end.replace("Z", "+00:00")) if ctx_end else None)
            if name != "overrun" and ctx_end != until:
                problems.append(f"ends at {ctx_end}, not {until}")
            if name == "overrun":
                counted = [s["content"] for s in inside if s["op"] == "count"]
                if counted[:5] != ["BUMPERS", content_pool, content_pool, content_pool, "BUMPERS"] or ctx_end is None or ctx_end <= until:
                    problems.append(f"overrun rundown {counted}, ends {ctx_end} (slot ends {until})")
            if name == "breaks+bumper":
                # breaks: runs of ad counts between programme items, each within 60-90 s
                runs_s, cur, items = [], 0, 0
                for s in inside:
                    if s["op"] == "count" and s["content"] == "FILLER":
                        cur += 30
                        if s.get("fillerKind") != "PostRoll":
                            problems.append("an ad in a break isn't flagged as filler")
                            break
                    elif s["op"] == "count":
                        if cur:
                            runs_s.append(cur)
                        cur = 0
                        items += 1 if s["content"] == content_pool else 0
                bad = [b for b in runs_s if not 60 <= b <= 90]
                if items < 2 or len(runs_s) != items - 1 or bad:
                    problems.append(f"{items} items, breaks {runs_s} (each 60-90 s, between items)")
                last_count = [s for s in inside if s["op"] == "count"][-1]
                if last_count["content"] != "BUMPERS":
                    problems.append("doesn't end on its bumper")
                if [s["op"] for s in inside if s["op"].startswith("graphics")] != ["graphics_on", "graphics_off"]:
                    problems.append("graphics not on then off")
        if problems:
            failures += 1
            print(f"FAIL {number}: show {name}: " + "; ".join(problems))
        else:
            print(f"PASS {number}: show {name}")
    return failures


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

            # 6) stable shuffle: every shuffled pool but FILLER behind a playlist declared after all
            #    pools (their shuffle seeds don't move), and the build only ever uses the wrapper
            api6, ctx6 = build(mod, number, start, tz, serve, FakeStable)
            pools = ch["content"]["pools"]
            shuffled = {p["key"] for p in pools if p["order"] == "shuffle" and p["key"] != "FILLER"}
            wraps = getattr(api6, "wraps", {})
            base = [k for k in api6.declared if k not in wraps]
            used = {s["content"] for s in api6.steps if s["op"] in ("pad", "count")}
            bad = sorted((used & shuffled) | {k for k in used if k.endswith("__PL") and k[:-4] not in shuffled})
            first_wrapper = next((i for i, k in enumerate(api6.declared) if k in wraps), len(api6.declared))
            if (not ctx6.is_done or set(wraps) != {f"{k}__PL" for k in shuffled}
                    or any(v != [k[:-4]] for k, v in wraps.items()) or bad
                    or base != [p["key"] for p in pools] or first_wrapper != len(base)):
                failures += 1
                print(f"FAIL {number}: stable shuffle (done={ctx6.is_done}, wrappers={sorted(wraps)}, "
                      f"plain shuffled pools used={bad}, declared={api6.declared})")
            else:
                print(f"PASS {number}: stable shuffle: {len(wraps)} pools behind playlists, declared after "
                      f"the {len(base)} pools")

            # 7) pool status: the plan request reports what each declared pool had
            #    (TESN Control's Pools page); EMPTY has nothing, BROKEN is refused by ErsatzTV
            class FakeStatus(FakeShows):
                def add_search(self, build_id, model):
                    if model.kwargs["key"] == "BROKEN":
                        raise RuntimeError("bad query")
                    super().add_search(build_id, model)

            asked = []

            def serve_status(p, ch=ch):
                asked.append(p)
                if p.endswith("/content"):
                    extra = [{"key": k, "kind": "search", "query": k, "order": "chronological"} for k in ("EMPTY", "BROKEN")]
                    return {**ch["content"], "pools": ch["content"]["pools"] + extra}
                return ch["plan"]

            build(mod, number, start, tz, serve_status, FakeStatus)
            plan_q = next((urllib.parse.parse_qs(urllib.parse.urlparse(p).query) for p in asked if "/plan?" in p), {})
            reported = dict(e.rsplit(":", 1) for e in (plan_q.get("pools") or [""])[0].split(",") if e)
            want_status = {**{p["key"]: "ok" for p in ch["content"]["pools"]}, "EMPTY": "empty", "BROKEN": "failed"}
            if reported != want_status:
                failures += 1
                diff = {k: (want_status.get(k), reported.get(k)) for k in set(want_status) | set(reported)
                        if want_status.get(k) != reported.get(k)}
                print(f"FAIL {number}: pool status (want, reported): {diff}")
            else:
                print(f"PASS {number}: pool status reported for {len(reported)} pools (EMPTY empty, BROKEN failed)")

        # 3) app down, nothing saved: content from nowhere, FILLER-only grid still reaches the finish
        with tempfile.TemporaryDirectory() as empty:
            mod = load_renderer(empty)
            api3, ctx3 = build(mod, number, start, tz, unreachable)
            if not ctx3.is_done:
                failures += 1
                print(f"FAIL {number}: nothing saved, the build stopped at {ctx3.current_time}")
            else:
                print(f"PASS {number}: app down, nothing saved: filled with {sorted(set(api3.declared))}")

        with tempfile.TemporaryDirectory() as state:
            failures += check_shows(load_renderer(state), number, ch, start, tz)

    print("\nP3 renderer check:", "PASS" if not failures else f"FAIL ({failures})")
    return 1 if failures else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1]))
