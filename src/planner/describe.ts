import type { Game } from "./types";

/**
 * How a match reads in the guide and the timeline. Team names, best-of and
 * stage only: never scores.
 */

const TBD = /^(tbd|tba)?$/i;

/** Neither team known yet (vlr lists "TBD" until the bracket fills in). */
export const teamsUnknown = (g: Game) => TBD.test(g.match.team1.trim()) && TBD.test(g.match.team2.trim());

/** "Cloud9 vs YFP"; with no teams yet, the stage ("Grand Final"), else "TBD". */
export const matchup = (g: Game) => (teamsUnknown(g) ? g.match.series || "TBD" : `${g.match.team1} vs ${g.match.team2}`);

/**
 * "Cloud9 vs YFP · Best of 3 · Upper Semifinals"; with no teams yet,
 * "Grand Final · Best of 5 · teams to be decided".
 */
export function gameLine(g: Game): string {
  const bo = `Best of ${g.bo}`;
  if (teamsUnknown(g)) return [g.match.series, bo, "teams to be decided"].filter(Boolean).join(" · ");
  return [`${g.match.team1} vs ${g.match.team2}`, bo, g.match.series].filter(Boolean).join(" · ");
}

export type GameState = "live" | "done" | "upcoming";

/** vlr's status: LIVE, Completed, Upcoming (anything else counts as upcoming). */
export function gameState(g: Game): GameState {
  const s = g.match.status.trim().toLowerCase();
  return s === "live" ? "live" : s === "completed" ? "done" : "upcoming";
}
