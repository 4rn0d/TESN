"""P2 gate: run the live TESN scripts' planning (tesn_vct_main._build,
tesn_main_event._build) on a recorded vlrggapi fixture, against a fake
ErsatzTV, and compare every step they take with the app's plan.

    npm run planner -- shadow <fixture.json> ref/plan-app.json
    python tools/shadow_scripts.py ref/scripts <fixture.json> ref/plan-app.json

The fake ErsatzTV moves its clock exactly like the app's simulation
(src/planner/build.ts, DEFAULT_SIM), so both sides make their decisions on the
same clock:
  * pad_until_exact with trim: lands on `when`
  * pad_until_exact without trim (whole items): stops WHOLE_ITEM_GAP short
  * add_count: one item of COUNT_MINUTES
The scripts' own clock is frozen at the fixture's capture time; their
vlrggapi calls are answered from the fixture.

Prints one line per channel and exits 1 if any step differs.
"""

import json
import sys
from datetime import datetime, timedelta, timezone

sys.stdout.reconfigure(encoding="utf-8")

from tesn_scripts import load

COUNT_MINUTES = 60      # = DEFAULT_SIM.countMinutes
WHOLE_ITEM_GAP = 60     # seconds, = DEFAULT_SIM.wholeItemGapSeconds
DAYS = 3


def utc(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class FakeErsatzTV:
    """Records the scripted-schedule calls; moves the playout clock (see module doc)."""

    def __init__(self, ctx, tz):
        self.ctx, self.tz, self.steps = ctx, tz, []

    def _ctx(self):
        self.ctx.is_done = self.ctx.current_time >= self.ctx.finish_time
        return self.ctx

    def get_context(self, build_id):
        return self._ctx()

    def pad_until_exact(self, build_id, model):
        kw = model.kwargs
        now, when = self.ctx.current_time, datetime.fromisoformat(kw["when"])
        self.steps.append({"op": "pad", "at": utc(now), "content": kw["content"], "until": utc(when),
                           "fallback": kw["fallback"], "trim": kw["trim"],
                           "stopBeforeEnd": kw["stop_before_end"], "title": kw["custom_title"]})
        if now < when:
            end = when if kw["trim"] else max(now, when - timedelta(seconds=WHOLE_ITEM_GAP))
            self.ctx.current_time = end.astimezone(self.tz)
        return self._ctx()

    def add_count(self, build_id, model):
        kw = model.kwargs
        self.steps.append({"op": "count", "at": utc(self.ctx.current_time), "content": kw["content"],
                           "count": kw["count"]})
        self.ctx.current_time = self.ctx.current_time + timedelta(minutes=COUNT_MINUTES)
        return self._ctx()

    def start_epg_group(self, build_id, model):
        self.steps.append({"op": "epg_start", "at": utc(self.ctx.current_time), "title": model.kwargs["custom_title"]})

    def stop_epg_group(self, build_id):
        self.steps.append({"op": "epg_stop", "at": utc(self.ctx.current_time)})


def api_match(m):
    """The fixture keeps the app's shape; give the scripts vlrggapi's."""
    return {"match_id": m["id"], "unix_timestamp": m["timestamp"], "event_series": m["series"],
            "status": m["status"], "team1": {"name": m["team1"]}, "team2": {"name": m["team2"]}}


def run(mod, fixture, now):
    """The script's _build, on the fixture, from `now` for DAYS days. Returns its steps."""
    models = sys.modules["etv_client.models"]

    class Frozen(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz) if tz else now.replace(tzinfo=None)

    def get(path):
        event_id = int(path.split("event_id=")[1])
        return {"data": {"segments": [api_match(m) for m in fixture["matches"] if m["eventId"] == event_id]}}

    def details(match_id, cache):
        d = fixture["details"].get(str(match_id))
        return {"streams": d["streams"], "bo": d["bo"]} if d else {"streams": [], "bo": None}

    mod.datetime = Frozen
    mod._get = get
    mod.match_details = details
    mod._load_cache = lambda: {}
    mod._save_cache = lambda cache: None
    mod.live_ends = lambda: {}
    mod.export_epg = lambda x: None
    mod.log = lambda msg: None

    tz = mod.LOCAL_TZ
    ctx = models.PlayoutContext()
    ctx.current_time = now.astimezone(tz)
    ctx.finish_time = ctx.current_time + timedelta(days=DAYS)
    ctx.is_done = False
    api = FakeErsatzTV(ctx, tz)
    mod._build(api, ctx, "shadow")
    return api.steps


def describe(s):
    if s is None:
        return "(nothing)"
    rest = {k: v for k, v in s.items() if k not in ("op", "at")}
    return f"{s['at']} {s['op']} " + " ".join(f"{k}={v!r}" for k, v in rest.items())


def main(scripts_dir, fixture_path, app_path):
    with open(fixture_path, encoding="utf-8") as f:
        fixture = json.load(f)
    with open(app_path, encoding="utf-8") as f:
        app = json.load(f)
    mods = load(scripts_dir)
    now = datetime.fromisoformat(fixture["capturedAt"].replace("Z", "+00:00"))
    print(f"fixture captured {fixture['capturedAt']}, {DAYS} days, "
          f"{len(fixture['matches'])} matches, {len(fixture['details'])} with details\n")

    diffs = 0
    for key in ("vct", "main"):
        mod = mods[key]
        number = mods["watch"].CHANNELS[mod.EPG_FILE]
        want = run(mod, fixture, now)
        have = app["channels"].get(str(number), [])
        n = next((i for i, (a, b) in enumerate(zip(want, have)) if a != b), None)
        if n is None and len(want) != len(have):
            n = min(len(want), len(have))
        lives = sum(1 for s in want if s["op"] == "pad" and (s["title"] or "").startswith("LIVE"))
        if n is None:
            print(f"OK   {number} ({mod.__name__.replace('tesn_ref_', '')}): {len(want)} steps, {lives} live")
            continue
        diffs += 1
        print(f"DIFF {number} ({mod.__name__.replace('tesn_ref_', '')}): first difference at step {n + 1} "
              f"of {len(want)} (script) / {len(have)} (app)")
        for i in range(max(0, n - 2), n):
            print(f"       same   {describe(want[i])}")
        print(f"       script {describe(want[n] if n < len(want) else None)}")
        print(f"       app    {describe(have[n] if n < len(have) else None)}")

    print(f"\n{'PASS' if not diffs else 'FAIL'}: {diffs} channel(s) differ")
    sys.exit(1 if diffs else 0)


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("usage: shadow_scripts.py <scripts dir> <fixture.json> <app plan.json>")
    main(sys.argv[1], sys.argv[2], sys.argv[3])
