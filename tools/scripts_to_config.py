"""Turn the live TESN scripts' constants into a TESN Control config document
(JSON, which is also valid YAML) for `npm run config:import`.

    python tools/scripts_to_config.py ref/scripts > ref/import.json

The scripts list events by hand; the app discovers them in vlrggapi and
classifies them by rules. So the scripts' events become:
  * each event's first feed -> the official broadcast of its region
    (region from region_rank, in the plan's order: 1 Americas, 2 EMEA, …)
  * further feeds (e.g. Red Bull) and the scripts' block title -> an override
    for that event only
  * the relay CONTENT entries (named after each live key, one copy per script)
    -> the broadcast's relay search; the channels keep only their other pools
Tier and region are NOT copied: the app's rules must find them on their own,
and tools/check_config.py verifies they do.

Classification rules and region patterns are left out: the app fills in its
defaults (src/config/defaults.ts) on import.

Not imported on purpose (replaced by the app, not config): the vlrggapi details
cache tuning (CACHE_FILE, DETAILS_*, UNKNOWN_TTL), log files, EPG/state file
paths, SHOW_LIBRARIES (already expanded inside the pool queries).
"""

import json
import sys

sys.stdout.reconfigure(encoding="utf-8")

from tesn_scripts import load, tz_name

CHANNEL_NAMES = {"vct": "TESN VCT", "main": "TESN Main Event"}
REGION_BY_RANK = {0: "international", 1: "americas", 2: "emea", 3: "pacific", 4: "china"}

# Not in the scripts: EMEA's official broadcast as recorded in the VCT channel
# plan (§5 rule 10). Added so EMEA events can go live once a relay exists; it
# is not put on any channel (no relay pool yet).
EXTRA_BROADCASTS = {
    "emea": [{"liveKey": "LIVE_EMEA", "suffix": "", "channels": ["twitch.tv/valorant_emea", "youtube.com/@vctemea"],
              "twitch": "valorant_emea", "language": "en", "relaySearch": None,
              "dispatcharrUuid": None, "remoteStreamYaml": None}],
}


def feed(f, twitch, relay):
    return {"liveKey": f["live_key"], "suffix": f["suffix"], "channels": list(f["channels"]),
            "twitch": twitch, "language": "en", "relaySearch": relay,
            "dispatcharrUuid": None, "remoteStreamYaml": None}


def relay_search(key, vct, main_ev):
    """The scripts declare each relay as a CONTENT entry named after its live key,
    once per script. The app keeps it once, on the broadcast: both copies must agree."""
    found = set()
    if key in vct.CONTENT:
        kind, q, order = vct.CONTENT[key]
        found.add((kind, q, order))
    if key in main_ev.CONTENT:
        q, order = main_ev.CONTENT[key]
        found.add(("search", q, order))
    if not found:
        return None
    if len(found) > 1:
        sys.exit(f"relay {key} is declared differently in the two scripts: {found}")
    kind, q, order = found.pop()
    if kind != "search" or order != "chronological":
        sys.exit(f"relay {key}: expected a chronological search, got {kind}/{order}")
    return q


def main(scripts_dir):
    m = load(scripts_dir)
    vct, main_ev, watch, pg = m["vct"], m["main"], m["watch"], m["postgame"]

    urls = {vct.VLR_API, main_ev.VLR_API, pg.VLR_API}
    if len(urls) != 1:
        sys.exit(f"scripts disagree on VLR_API: {urls}")
    for name in ("PRESHOW_MINUTES", "BO_MINUTES", "OVERRUN_BUFFER", "RECAP_MINUTES"):
        if getattr(vct, name) != getattr(main_ev, name):
            sys.exit(f"scripts disagree on {name}")

    def twitch_for(title):
        return next((chan for needle, chan in watch.TWITCH if needle in title), None)

    # VCT's event list must agree with Main Event's (the richer one)
    by_id = {ev["event_id"]: ev for ev in main_ev.EVENTS}
    for ev in vct.EVENTS:
        me = by_id.get(ev["event_id"])
        if me is None:
            sys.exit(f"event {ev['event_id']} is in tesn_vct_main.py but not tesn_main_event.py")
        f = next((f for f in me["feeds"] if f["live_key"] == ev["live_key"]), None)
        if f is None or me["title"] + f["suffix"] != ev["title"] or list(f["channels"]) != list(ev["official"]):
            sys.exit(f"event {ev['event_id']} / {ev['live_key']}: differs between the two scripts")

    regions = {key: [] for key in REGION_BY_RANK.values()}
    overrides = []
    for ev in main_ev.EVENTS:
        region = REGION_BY_RANK.get(ev["region_rank"])
        if region is None:
            sys.exit(f"event {ev['event_id']}: region_rank {ev['region_rank']} has no region")
        first, *extra = ev["feeds"]
        if not any(b["liveKey"] == first["live_key"] for b in regions[region]):
            regions[region].append(feed(first, twitch_for(ev["title"] + first["suffix"]),
                                        relay_search(first["live_key"], vct, main_ev)))
        overrides.append({
            "vlrEventId": ev["event_id"],
            "ignore": False,
            "title": ev["title"],
            "tier": None,
            "region": None,
            "extraFeeds": [feed(f, twitch_for(ev["title"] + f["suffix"]), relay_search(f["live_key"], vct, main_ev))
                           for f in extra],
        })
    for region, feeds in EXTRA_BROADCASTS.items():
        regions[region] += [f for f in feeds if not any(b["liveKey"] == f["liveKey"] for b in regions[region])]

    def number_for(mod):
        n = watch.CHANNELS.get(mod.EPG_FILE)
        if n is None:
            sys.exit(f"{mod.EPG_FILE} not in tesn_live_watch.py CHANNELS")
        return n

    script_keys = [f["live_key"] for ev in main_ev.EVENTS for f in ev["feeds"]]
    vct_keys = [ev["live_key"] for ev in vct.EVENTS]
    if set(vct_keys) != set(main_ev.VCT_CHANNEL_KEYS):
        sys.exit(f"VCT_CHANNEL_KEYS {main_ev.VCT_CHANNEL_KEYS} != tesn_vct_main.py live keys {vct_keys}")

    def dayparts(mod):
        return [{"start": s, "end": e, "label": name,
                 "pool": mod.DAYPART_CONTENT[name][0], "fallback": mod.DAYPART_CONTENT[name][1]}
                for s, e, name in mod.DAYPARTS]

    channels = [
        {
            "number": number_for(main_ev),
            "name": CHANNEL_NAMES["main"],
            "role": "main_event",
            "liveKeys": script_keys,
            "pools": [{"key": k, "kind": "search", "query": q, "order": o}
                      for k, (q, o) in main_ev.CONTENT.items() if k not in script_keys],
            "dayparts": dayparts(main_ev),
            "anchoredShows": [],
        },
        {
            "number": number_for(vct),
            "name": CHANNEL_NAMES["vct"],
            "role": "vct",
            "liveKeys": vct_keys,
            "pools": [{"key": k, "kind": kind, "query": q, "order": o}
                      for k, (kind, q, o) in vct.CONTENT.items() if k not in script_keys],
            "dayparts": dayparts(vct),
            "anchoredShows": [{"pool": "PLATCHAT", "time": f"{vct.PLATCHAT_HOUR:02d}:00",
                               "slidesAfterLive": True}],
        },
    ]

    doc = {
        "version": 2,
        "settings": {
            "vlrApiUrl": vct.VLR_API,
            "ersatztvUrl": watch.ETV,
            "dispatcharrUrl": "",
            # the scripts played grid programmes back to back
            "alignMinutes": 0,
            "timezone": tz_name(vct) or "America/Toronto",
        },
        "timing": {
            "preshowMinutes": vct.PRESHOW_MINUTES,
            "boMinutes": {str(k): v for k, v in vct.BO_MINUTES.items()},
            "overrunBufferMinutes": vct.OVERRUN_BUFFER,
            "recapMinutes": vct.RECAP_MINUTES,
        },
        "liveWatch": {
            "offlineChecks": watch.OFFLINE_CHECKS,
            "minLiveMinutes": watch.MIN_LIVE_MINUTES,
        },
        "regions": [{"key": k, "broadcasts": b} for k, b in regions.items()],
        "eventOverrides": overrides,
        "channels": channels,
        "graphics": [
            {
                "name": "Post Game results",
                "when": "postgame",
                "elements": list(pg.GRAPHICS),
                "variables": {"label": pg.LABEL},
                "options": {"maxResults": pg.MAX_RESULTS, "separator": pg.SEPARATOR,
                            "maxRefresh": pg.MAX_REFRESH},
            }
        ],
    }
    json.dump(doc, sys.stdout, indent=2, ensure_ascii=False)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "ref/scripts")
