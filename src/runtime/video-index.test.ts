import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildVideoIndex, parseVideoNfo, titleKey, type VideoIndex } from "./video-index";
import { rewriteXmltv } from "./xmltv";
import type { NetworkPlan } from "@/planner/plan";

// What Youtarr writes beside each video (a movie-style .nfo; <studio> is the channel).
const nfo = (title: string, studio: string, premiered = "2026-12-05") => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<movie>
  <title>${title}</title>
  <plot>Every round of the final.</plot>
  <premiered>${premiered}</premiered>
  <year>2026</year>
  <studio>${studio}</studio>
  <uniqueid type="youtube" default="true">abc123</uniqueid>
</movie>`;

function downloads() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tesn-videos-"));
  const put = (rel: string, body: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  };
  put("Airen/Airen - What Great Valorant ACTUALLY Looks Like - abc/Airen - What Great Valorant ACTUALLY Looks Like [abc].nfo", nfo("What Great Valorant ACTUALLY Looks Like", "Airen"));
  put("Thinking Mans Valorant/x - y/x [y].nfo", nfo("🔥What If Hush ISN&apos;T THAT GOOD?!🔥", "Thinking Man's Valorant", "2026-12-01"));
  // grouped under a __ folder, no <studio>: the channel folder names the show
  put("__Studio/The Vodfathers/v/v.nfo", nfo("Nobody In EMEA Wins A Trophy | The Vodfathers", "").replace("<studio></studio>", ""));
  // same title on two channels: left alone
  put("A/a/a.nfo", nfo("Patch Notes", "A"));
  put("B/b/b.nfo", nfo("Patch Notes", "B"));
  // older, and the same video saved twice: Airen has 2 episodes
  put("Airen/old/old.nfo", nfo("The First One", "Airen", "2025-03-01"));
  put("Airen/old-copy/old.nfo", nfo("The First One", "Airen", "2025-03-01"));
  put("Airen/tvshow.nfo", "<tvshow><title>Airen</title></tvshow>");
  return root;
}

describe("downloaded videos as episodes", () => {
  it("reads each video's title, channel and date from its .nfo", async () => {
    const index = await buildVideoIndex(downloads());
    expect(index.error).toBeNull();
    expect(index.byTitle.get(titleKey("What Great Valorant ACTUALLY Looks Like"))).toEqual({
      show: "Airen",
      title: "What Great Valorant ACTUALLY Looks Like",
      aired: "2026-12-05",
      episode: 2,
    });
    // emoji and case don't matter (ErsatzTV's guide loses emoji)
    expect(index.byTitle.get(titleKey("What If Hush ISN'T THAT GOOD?!"))?.show).toBe("Thinking Man's Valorant");
    expect(index.byTitle.get(titleKey("Nobody In EMEA Wins A Trophy | The Vodfathers"))?.show).toBe("The Vodfathers");
    expect(index.byTitle.has(titleKey("Patch Notes"))).toBe(false);
    expect(index.byTitle.get(titleKey("The First One"))?.episode).toBe(1);
    expect(index.shows).toEqual([
      { name: "A", videos: 1 },
      { name: "Airen", videos: 2 },
      { name: "B", videos: 1 },
      { name: "The Vodfathers", videos: 1 },
      { name: "Thinking Man's Valorant", videos: 1 },
    ]);
    expect(parseVideoNfo("<tvshow><title>Airen</title></tvshow>", "Airen")).toBeNull();
  });

  it("says when the folder isn't there", async () => {
    const index = await buildVideoIndex(path.join(os.tmpdir(), "tesn-no-such-folder"));
    expect(index.error).toMatch(/not found/);
  });

  it("guides a downloaded video as an episode of its channel, and leaves other programmes alone", async () => {
    const index: VideoIndex = await buildVideoIndex(downloads());
    const plan = { tz: "America/Toronto", channels: [{ channel: { number: "101" }, placements: [], segments: [] }] } as unknown as NetworkPlan;
    const source = `<tv>
  <channel id="C101.242.ersatztv.org"><display-name>101 TESN Main Event</display-name></channel>
  <channel id="C5.1.ersatztv.org"><display-name>5 Other</display-name></channel>
  <programme start="20261207214500 -0500" stop="20261207224500 -0500" channel="C101.242.ersatztv.org"><title lang="en">What Great Valorant ACTUALLY Looks Like</title><desc>This match was a movie.</desc><date>2026</date><icon src="http://x/t.jpg"/><previously-shown/></programme>
  <programme start="20261207224500 -0500" stop="20261207230000 -0500" channel="C101.242.ersatztv.org"><title lang="en">Some Movie</title></programme>
  <programme start="20261207214500 -0500" stop="20261207224500 -0500" channel="C5.1.ersatztv.org"><title lang="en">What Great Valorant ACTUALLY Looks Like</title></programme>
</tv>`;
    const { xml, episodes } = rewriteXmltv(source, plan, index);
    expect(episodes).toBe(1);
    const [ep, movie, other] = [...xml.matchAll(/<programme[\s\S]*?<\/programme>/g)].map((m) => m[0]);
    expect(ep).toContain('<title lang="en">Airen</title>\n    <sub-title lang="en">What Great Valorant ACTUALLY Looks Like</sub-title>');
    expect(ep).toContain(
      '<icon src="http://x/t.jpg"/><episode-num system="xmltv_ns">.1.</episode-num>\n    <episode-num system="onscreen">E2</episode-num>\n    <episode-num system="original-air-date">2026-12-05</episode-num>\n    <previously-shown/>',
    );
    expect(ep).toContain("<desc>This match was a movie.</desc>");
    expect(movie).toContain('<title lang="en">Some Movie</title>');
    // not a TESN channel
    expect(other).not.toContain("<sub-title");
  });
});
