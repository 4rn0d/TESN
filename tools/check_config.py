"""P1 gate: rebuild every config constant of the live TESN scripts from a
TESN Control export plus the app's classified events, and compare each with
the scripts' real values.

    npm run config:export -- --json ref/export.json
    npm run config:events -- ref/events.json
    python tools/check_config.py ref/scripts ref/export.json ref/events.json

The scripts list their events by hand; the app finds them in vlrggapi. So the
EVENTS constants are rebuilt from the app's *classified* events: for every
event the scripts carry, the app must decide the same thing (live, tier,
region rank, title, feeds). Events the app carries that the scripts didn't
are listed as INFO (that is the point of discovery), not as differences.

Prints one line per constant and exits 1 if anything differs.
"""

import json
import sys

sys.stdout.reconfigure(encoding="utf-8")

from tesn_scripts import load, tz_name


def resolve_pools(doc):
    """Channels list shared pools by key (doc["pools"]): spell them out, as the scripts had them."""
    library = {p["key"]: p for p in doc.get("pools", [])}
    for c in doc["channels"]:
        c["pools"] = [library[p] if isinstance(p, str) else p for p in c["pools"]]
    return doc


def rebuild(doc, events, mods):
    s, t, w = doc["settings"], doc["timing"], doc["liveWatch"]
    vct_ch = next(c for c in doc["channels"] if c["role"] == "vct")
    main_ch = next(c for c in doc["channels"] if c["role"] == "main_event")
    bo = {int(k): v for k, v in t["boMinutes"].items()}

    # the scripts' events, in script order, as the app resolved them (live only)
    script_ids = [ev["event_id"] for ev in mods["main"].EVENTS]
    script_ids += [ev["event_id"] for ev in mods["vct"].EVENTS if ev["event_id"] not in script_ids]
    resolved = {e["vlrEventId"]: e for e in events if e["live"]}
    carried = [resolved[i] for i in script_ids if i in resolved]

    def feeds_for(ch):
        keys = set(ch["liveKeys"])
        for e in carried:
            fs = [f for f in e["feeds"] if f["liveKey"] in keys]
            if fs:
                yield e, fs

    # the planner declares each carried broadcast's relay search under its live key
    feeds = {f["liveKey"]: f for r in doc["regions"]
             for f in r["broadcasts"] + [b for sub in r.get("subregions", []) for b in sub["broadcasts"]]}
    feeds.update({f["liveKey"]: f for o in doc["eventOverrides"] for f in o["extraFeeds"]})

    def relays(ch, shape):
        return {k: shape(feeds[k]["relaySearch"]) for k in ch["liveKeys"]}

    def dayparts(ch):
        return [(d["start"], d["end"], d["label"]) for d in ch["dayparts"]]

    def daypart_content(ch):
        out = {}
        for d in ch["dayparts"]:
            v = (d["pool"], d["fallback"])
            if out.setdefault(d["label"], v) != v:
                raise SystemExit(f"daypart label {d['label']} maps to two pools on channel {ch['number']}")
        return out

    timing = {
        "PRESHOW_MINUTES": t["preshowMinutes"],
        "BO_MINUTES": bo,
        "OVERRUN_BUFFER": t["overrunBufferMinutes"],
        "RECAP_MINUTES": t["recapMinutes"],
    }
    platchat = next((a for a in vct_ch["anchoredShows"] if a["pool"] == "PLATCHAT"), None)

    # live_watch's TWITCH is a list of title fragments, first match wins. The app
    # knows each block's feed, so it stores the channel on the feed instead. What
    # must not change is the result: the Twitch channel checked for each block.
    twitch = {e["title"] + f["suffix"]: f.get("twitch") for e in carried for f in e["feeds"]}

    return {
        "vct": {
            "VLR_API": s["vlrApiUrl"],
            "LOCAL_TZ": s["timezone"],
            "EVENTS": [{"event_id": e["vlrEventId"], "title": e["title"] + f["suffix"],
                        "live_key": f["liveKey"], "official": f["channels"]}
                       for e, fs in feeds_for(vct_ch) for f in fs],
            **timing,
            "DAYPARTS": dayparts(vct_ch),
            "PLATCHAT_HOUR": int(platchat["time"].split(":")[0]) if platchat else None,
            "CONTENT": {**relays(vct_ch, lambda q: ("search", q, "chronological")),
                        **{p["key"]: (p["kind"], p["query"], p["order"]) for p in vct_ch["pools"]}},
            "DAYPART_CONTENT": daypart_content(vct_ch),
        },
        "main": {
            "VLR_API": s["vlrApiUrl"],
            "LOCAL_TZ": s["timezone"],
            "EVENTS": [{"event_id": e["vlrEventId"], "title": e["title"], "tier": e["tier"],
                        "region_rank": e["regionRank"],
                        "feeds": [{"live_key": f["liveKey"], "suffix": f["suffix"], "channels": f["channels"]}
                                  for f in fs]}
                       for e, fs in feeds_for(main_ch)],
            "VCT_CHANNEL_KEYS": set(vct_ch["liveKeys"]),
            **timing,
            "DAYPARTS": dayparts(main_ch),
            "CONTENT": {**relays(main_ch, lambda q: (q, "chronological")),
                        **{p["key"]: (p["query"], p["order"]) for p in main_ch["pools"]}},
            "DAYPART_CONTENT": daypart_content(main_ch),
        },
        "watch": {
            "ETV": s["ersatztvUrl"],
            "CHANNELS": {mods["vct"].EPG_FILE: vct_ch["number"], mods["main"].EPG_FILE: main_ch["number"]},
            "TWITCH (channel per block title)": twitch,
            "OFFLINE_CHECKS": w["offlineChecks"],
            "MIN_LIVE_MINUTES": w["minLiveMinutes"],
            "TZ": s["timezone"],
        },
        "postgame": (lambda g: {
            "VLR_API": s["vlrApiUrl"],
            "GRAPHICS": g["elements"],
            "LABEL": g["variables"].get("label"),
            "MAX_RESULTS": g["options"].get("maxResults"),
            "SEPARATOR": g["options"].get("separator"),
            "MAX_REFRESH": g["options"].get("maxRefresh"),
        })(next(g for g in doc["graphics"] if g["when"] == "postgame")),
    }


def actual(mod, name, want):
    if name in ("LOCAL_TZ", "TZ"):
        return tz_name(mod)
    if name.startswith("TWITCH"):             # the script's own lookup, per block title
        return {title: mod.twitch_for(title) for title in want}
    return getattr(mod, name)


def main(scripts_dir, export_path, events_path):
    with open(export_path, encoding="utf-8") as f:
        doc = resolve_pools(json.load(f))
    with open(events_path, encoding="utf-8") as f:
        events = json.load(f)
    mods = load(scripts_dir)
    expected = rebuild(doc, events, mods)
    diffs = 0
    for script, consts in expected.items():
        for name, want in consts.items():
            have = actual(mods[script], name, want)
            ok = have == want
            diffs += not ok
            print(f"{'OK  ' if ok else 'DIFF'} {mods[script].__name__.replace('tesn_ref_', ''):9} {name}")
            if not ok:
                print(f"       script: {have!r}\n       export: {want!r}")
    known = {ev["event_id"] for ev in mods["main"].EVENTS} | {ev["event_id"] for ev in mods["vct"].EVENTS}
    for e in events:
        if e["live"] and e["vlrEventId"] not in known:
            print(f"INFO new live event (not in the scripts): {e['vlrEventId']} T{e['tier']} "
                  f"{e['regionName']} · {e['title']} -> {', '.join(f['liveKey'] for f in e['feeds'])}")
    print(f"\n{'PASS' if not diffs else 'FAIL'}: {diffs} difference(s)")
    sys.exit(1 if diffs else 0)


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("usage: check_config.py <scripts dir> <export.json> <events.json>")
    main(sys.argv[1], sys.argv[2], sys.argv[3])
