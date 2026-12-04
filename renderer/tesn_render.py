"""
TESN renderer: ErsatzTV scripted schedule that replays TESN Control's plan.

No planning here. TESN Control computes every step; this script fetches them
and calls the matching etv_client method for each, in order:

  define_content  GET  <app>/api/etv/<channel>/content   -> add_search / add_collection
  build_playout   GET  <app>/api/etv/<channel>/plan?from=<current>&to=<finish>
                  -> pad_until_exact / add_count / start_epg_group / stop_epg_group

App unreachable: replays the last plan saved in /config/tesn/plan_<channel>.json
(steps already in the past are skipped); none saved: fills with the channel's
day grid (saved with the content), so the channel never falls to the slate.

Install (once): copy this file and one wrapper per channel into ErsatzTV's
scripted-schedules scripts folder, e.g. tesn_render_199.py:

    import os, sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from tesn_render import hooks
    define_content, reset_playout, build_playout = hooks("199")

and write /config/tesn/render.json: {"url": "http://<app host>:<port>", "token": "<service token>"}
(TESN Control -> ErsatzTV page shows both). Env TESN_RENDER_URL / TESN_RENDER_TOKEN override it.

Log: /tmp/tesn_render.log (container). Stdlib only + etv_client.
"""

import json
import os
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

try:
    from zoneinfo import ZoneInfo
except Exception:  # no tzdata: times then carry their own offsets
    ZoneInfo = None

STATE_DIR = os.environ.get("TESN_RENDER_DIR", "/config/tesn")
CONFIG_FILE = os.path.join(STATE_DIR, "render.json")
LOG_FILE = "/tmp/tesn_render.log"
CONTENT_TIMEOUT = 5      # seconds; ErsatzTV kills a scripted build after 30 s
PLAN_TIMEOUT = 12
FILLER = "FILLER"
# ErsatzTV filler kind for the breaks: the guide shows them as part of the
# programme before, so it keeps the programme's title until the next one starts.
FILLER_KIND = "PostRoll"


def log(channel, msg):
    line = f"{datetime.now():%Y-%m-%d %H:%M:%S} [tesn-render {channel}] {msg}"
    print(line, flush=True)
    try:
        with open(LOG_FILE, "a") as f:
            f.write(line + "\n")
    except Exception:
        pass


def _load(path, default=None):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return default


def _save(path, data):
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = f"{path}.{os.getpid()}.tmp"
        with open(tmp, "w") as f:
            json.dump(data, f)
        os.replace(tmp, path)
    except Exception:
        pass


def _app():
    cfg = _load(CONFIG_FILE, {}) or {}
    url = os.environ.get("TESN_RENDER_URL") or cfg.get("url") or ""
    token = os.environ.get("TESN_RENDER_TOKEN") or cfg.get("token") or ""
    return url.rstrip("/"), token


def _get(path, timeout):
    url, token = _app()
    if not url:
        raise RuntimeError(f"no app URL ({CONFIG_FILE} or TESN_RENDER_URL)")
    req = urllib.request.Request(url + path, headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def _client_version():
    try:
        from importlib.metadata import version
        return version("etv_client")
    except Exception:
        return "unknown"


def daypart_at(t, dayparts):
    """(pool, fallback, end) of the grid entry at local time t (same rule as the app)."""
    if not dayparts:
        return FILLER, FILLER, t + timedelta(hours=1)
    day_start = min(d["start"] for d in dayparts)
    h = t.hour + (24 if t.hour < day_start else 0)
    day0 = t.replace(hour=0, minute=0, second=0, microsecond=0)
    if t.hour < day_start:
        day0 -= timedelta(days=1)
    for d in dayparts:
        if d["start"] <= h < d["end"]:
            return d["pool"], d["fallback"], day0 + timedelta(hours=d["end"])
    return FILLER, FILLER, t + timedelta(hours=1)


class Renderer:
    def __init__(self, channel):
        self.channel = str(channel)
        self.content = None
        self.declared = set()
        self.tz = None
        self.filler_kind = True  # off after ErsatzTV (or an old etv_client) refuses it

    # ---- helpers ------------------------------------------------------------

    def log(self, msg):
        log(self.channel, msg)

    def now(self, ctx):
        t = ctx.current_time
        if t.tzinfo is None:
            t = t.replace(tzinfo=self.tz or timezone.utc)
        return t.astimezone(self.tz) if self.tz else t

    def finish(self, ctx):
        t = ctx.finish_time
        if t.tzinfo is None:
            t = t.replace(tzinfo=self.tz or timezone.utc)
        return t.astimezone(self.tz) if self.tz else t

    def ctx(self, api, build_id, result):
        from etv_client.models import PlayoutContext
        return result if isinstance(result, PlayoutContext) else api.get_context(build_id)

    def usable(self, key, fallback):
        if key in self.declared:
            return key
        return fallback if fallback in self.declared else None

    def pad(self, api, build_id, content, when, fallback=FILLER, trim=True, stop_before_end=True, title=None):
        from etv_client.models import PlayoutPadUntilExact
        key = self.usable(content, fallback)
        if key is None:
            self.log(f"!! pool {content} not declared and no fallback; skipped")
            return self.ctx(api, build_id, None)
        fb = fallback if fallback in self.declared else key
        if fb == FILLER and key != FILLER and title is None:
            # ErsatzTV's fallback items carry no filler kind, so ads there would air as programmes:
            # stop short instead, and let the FILLER step after it close the gap as a break
            fb = key
        kw = dict(
            content=key,
            when=when.isoformat(),
            fallback=fb,
            trim=trim,
            stop_before_end=stop_before_end,
            custom_title=title,
        )
        # a break (FILLER without a title of its own) belongs to the programme before it
        if key == FILLER and title is None and self.filler_kind:
            try:
                model = PlayoutPadUntilExact(**kw, filler_kind=FILLER_KIND)
                return self.ctx(api, build_id, api.pad_until_exact(build_id, model))
            except Exception as e:
                self.filler_kind = False
                self.log(f"!! filler kind {FILLER_KIND} refused ({e!r}); breaks show as their own guide entries"[:400])
        return self.ctx(api, build_id, api.pad_until_exact(build_id, PlayoutPadUntilExact(**kw)))

    def align(self):
        try:
            return max(0, int((self.content or {}).get("alignMinutes") or 0))
        except (TypeError, ValueError):
            return 0

    @staticmethod
    def next_mark(t, minutes):
        """First mark (:00, :15, ... for 15) at or after local time t."""
        day0 = t.replace(hour=0, minute=0, second=0, microsecond=0)
        step = timedelta(minutes=minutes)
        mark = day0 + step * -(-(t - day0) // step)  # ceil
        return t if mark - t < timedelta(seconds=1) else mark

    def pad_aligned(self, api, build_id, ctx, content, until, fallback, minutes):
        """Whole items until `until`, one at a time, each followed by a break to the next mark.
        What is left before `until` is closed by the plan's FILLER step, as without alignment."""
        from etv_client.models import PlayoutCount
        key = self.usable(content, fallback)
        if key is None:
            return self.pad(api, build_id, content, until, fallback=fallback, trim=False)
        self.log(f"{self.now(ctx):%a %H:%M}-{until:%H:%M} {content}"
                 + (f" (not declared: {key})" if key != content else "") + f" every {minutes} min")
        for _ in range(500):
            now = self.now(ctx)
            if ctx.is_done or now >= until - timedelta(seconds=1):
                break
            if key == FILLER:
                # ads are never programmes: one break, flagged as filler, to the end
                return self.pad(api, build_id, FILLER, until, fallback=FILLER, trim=True)
            try:
                ms = int(api.peek_next(build_id, key).milliseconds)
            except Exception as e:
                if key != fallback and fallback == FILLER:
                    self.log(f"!! {key} has nothing next ({e!r}); break until {until:%H:%M}"[:300])
                    return self.pad(api, build_id, FILLER, until, fallback=FILLER, trim=True)
                if key != fallback and fallback in self.declared:
                    self.log(f"!! {key} has nothing next ({e!r}); using {fallback}"[:300])
                    key = fallback
                    continue
                ms = 0
            if ms <= 0 or now + timedelta(milliseconds=ms) > until:
                self.log(f"   {now:%H:%M} next {key} item ({ms // 60000} min) doesn't fit before {until:%H:%M}")
                # the next item doesn't fit: ErsatzTV's own whole-items pad (fallback included), as before
                return self.pad(api, build_id, key, until, fallback=fallback, trim=False)
            ctx = self.ctx(api, build_id, api.add_count(build_id, PlayoutCount(content=key, count=1)))
            after = self.now(ctx)
            if after <= now:
                break
            ctx = self.break_to_mark(api, build_id, ctx, until, minutes)
        return ctx

    def break_to_mark(self, api, build_id, ctx, limit, minutes):
        """A break (FILLER, flagged as filler) from now to the next mark, never past `limit`."""
        now = self.now(ctx)
        mark = self.next_mark(now, minutes)
        if limit is not None:
            mark = min(mark, limit)
        if mark - now >= timedelta(seconds=1):
            ctx = self.pad(api, build_id, FILLER, mark, fallback=FILLER, trim=True)
        return ctx

    # ---- hooks --------------------------------------------------------------

    def define_content(self, api, context, build_id):
        from etv_client.models import ContentCollection, ContentSearch
        path = os.path.join(STATE_DIR, f"content_{self.channel}.json")
        try:
            self.content = _get(f"/api/etv/{urllib.parse.quote(self.channel)}/content", CONTENT_TIMEOUT)
            _save(path, self.content)
        except Exception as e:
            self.content = _load(path)
            self.log(f"!! content from the app failed ({e!r}); "
                     + ("using the saved copy" if self.content else "nothing saved: FILLER only"))
        self.content = self.content or {"pools": [{"key": FILLER, "kind": "search", "query": "library_id:18", "order": "shuffle"}],
                                        "dayparts": [], "timezone": None}
        tzname = self.content.get("timezone")
        if tzname and ZoneInfo:
            try:
                self.tz = ZoneInfo(tzname)
            except Exception:
                self.tz = None
        for p in self.content["pools"]:
            try:
                if p["kind"] == "collection":
                    api.add_collection(build_id, ContentCollection(key=p["key"], collection=p["query"], order=p["order"]))
                else:
                    api.add_search(build_id, ContentSearch(key=p["key"], query=p["query"], order=p["order"]))
                self.declared.add(p["key"])
            except Exception as e:
                self.log(f"!! content {p['key']} FAILED ({p['query']!r}): {e!r}"[:400])
        self.log(f"content: {len(self.declared)}/{len(self.content['pools'])} pools declared (etv_client {_client_version()})")

    def reset_playout(self, api, context, build_id):
        return None  # start from the current time

    def build_playout(self, api, context, build_id):
        try:
            self._build(api, context, build_id)
        except Exception as e:
            import traceback
            self.log(f"BUILD FAILED: {e!r}\n{traceback.format_exc()}")
            raise

    # ---- build --------------------------------------------------------------

    def _build(self, api, context, build_id):
        ctx = context
        start, fin = self.now(ctx), self.finish(ctx)
        self.log(f"build: {start.isoformat()} -> {fin.isoformat()}")
        path = os.path.join(STATE_DIR, f"plan_{self.channel}.json")
        plan, source = None, "app"
        try:
            q = urllib.parse.urlencode({"from": start.isoformat(), "to": fin.isoformat()})
            plan = _get(f"/api/etv/{urllib.parse.quote(self.channel)}/plan?{q}", PLAN_TIMEOUT)
            _save(path, plan)
        except Exception as e:
            plan, source = _load(path), "saved"
            self.log(f"!! plan from the app failed ({e!r}); "
                     + (f"replaying the saved plan {plan.get('version')}" if plan else "no saved plan: day grid"))
        if plan:
            self.log(f"plan {plan.get('version')} ({source}, {len(plan.get('steps', []))} steps)")
            for w in plan.get("warnings", []):
                self.log(f"   warning: {w}")
            ctx = self.replay(api, build_id, ctx, plan.get("steps", []))
        if not ctx.is_done:
            if plan:
                self.log(f"plan ends at {self.now(ctx):%a %H:%M}: day grid until the finish")
            ctx = self.grid(api, build_id, ctx)
        self.log(f"build done at {self.now(ctx):%a %H:%M}")

    def replay(self, api, build_id, ctx, steps):
        from etv_client.models import ControlStartEpgGroup, PlayoutCount
        # a saved plan starts in the past: resume after the last pad already over
        now = self.now(ctx)
        first = 0
        for i, s in enumerate(steps):
            if s["op"] == "pad" and datetime.fromisoformat(s["until"]) <= now + timedelta(seconds=1):
                first = i + 1
        group_open = False
        prev = None
        rest = steps[first:]
        for i, s in enumerate(rest):
            # past the finish: stop, but still close a "whole items, then FILLER" pair
            # and an open EPG group, as the scripts do
            closing = (s["op"] == "pad" and prev is not None and prev["op"] == "pad"
                       and not prev["trim"] and prev["until"] == s["until"]) or s["op"] == "epg_stop"
            prev = s
            if ctx.is_done and not closing:
                break
            op = s["op"]
            if op == "pad":
                until = datetime.fromisoformat(s["until"])
                if self.now(ctx) >= until - timedelta(seconds=1):
                    continue
                if not s["trim"] and not s.get("title") and self.align():
                    ctx = self.pad_aligned(api, build_id, ctx, s["content"], until, s["fallback"], self.align())
                else:
                    ctx = self.pad(api, build_id, s["content"], until, fallback=s["fallback"], trim=s["trim"],
                                   stop_before_end=s["stopBeforeEnd"], title=s.get("title"))
                fill = s.get("fill")
                if fill and self.now(ctx) < until - timedelta(seconds=30):
                    self.log(f"!! {s['content']} stopped at {self.now(ctx):%a %H:%M} (target {until:%H:%M}); "
                             f"filling with {', '.join(fill['pools'])}")
                    for key in fill["pools"]:
                        if self.now(ctx) >= until - timedelta(seconds=30):
                            break
                        ctx = self.pad(api, build_id, key, until, fallback=key, trim=True, title=fill.get("title"))
            elif op == "count":
                key = self.usable(s["content"], None)
                if key:
                    ctx = self.ctx(api, build_id, api.add_count(build_id, PlayoutCount(content=key, count=s["count"])))
                    if self.align() and not ctx.is_done:
                        # a show (Plat Chat...) ends off the mark: break until the next one, but never
                        # past where the plan's next pad must land (a live start, a show anchor)
                        nxt = next((datetime.fromisoformat(t["until"]) for t in rest[i + 1:] if t["op"] == "pad"), None)
                        ctx = self.break_to_mark(api, build_id, ctx, nxt, self.align())
            elif op == "epg_start":
                api.start_epg_group(build_id, ControlStartEpgGroup(advance=True, custom_title=s["title"]))
                group_open = True
            elif op == "epg_stop":
                if group_open:
                    api.stop_epg_group(build_id)
                    group_open = False
                ctx = self.ctx(api, build_id, None)
        if group_open:
            api.stop_epg_group(build_id)
            ctx = self.ctx(api, build_id, None)
        return ctx

    def grid(self, api, build_id, ctx):
        """The channel's day grid until the finish: whole items, then FILLER to land on each boundary."""
        dayparts = (self.content or {}).get("dayparts") or []
        fin = self.finish(ctx)
        for _ in range(500):
            if ctx.is_done:
                break
            now = self.now(ctx)
            pool, fallback, end = daypart_at(now, dayparts)
            target = min(end, fin)
            if target <= now:
                target = now + timedelta(hours=1)
            if self.align():
                ctx = self.pad_aligned(api, build_id, ctx, pool, target, fallback, self.align())
            else:
                ctx = self.pad(api, build_id, pool, target, fallback=fallback, trim=False)
            if self.now(ctx) < target - timedelta(seconds=1):
                ctx = self.pad(api, build_id, FILLER, target, fallback=FILLER, trim=True)
            if self.now(ctx) <= now:
                self.log(f"!! no progress at {now:%a %H:%M} with {pool}/{fallback}/FILLER; stopping")
                break
        return ctx


def hooks(channel):
    r = Renderer(channel)
    return r.define_content, r.reset_playout, r.build_playout
