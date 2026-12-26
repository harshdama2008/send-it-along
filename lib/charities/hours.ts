import "server-only";
import OpeningHours from "opening_hours";

// What we persist to `charities_cache.regular_opening_hours`: the raw OSM
// opening_hours tag, or null for the whole column when the shop has no tag.
export type StoredHours = {
  source: "osm";
  value: string;
};

// Anything not marked source "osm" is unknown (null). That includes older
// cache rows with source "fallback", whose value was a guess.
export function parseStoredHours(stored: unknown): StoredHours | null {
  if (!stored || typeof stored !== "object") return null;
  const { source, value } = stored as { source?: unknown; value?: unknown };
  return source === "osm" && typeof value === "string" ? { source, value } : null;
}

export type HoursStatus = "open" | "closed" | "unknown";

export type HoursEvaluation = {
  hoursStatus: HoursStatus;
  hoursText: string;
};

const UNKNOWN_HOURS: HoursEvaluation = { hoursStatus: "unknown", hoursText: "Hours unknown" };

function formatClockTime(date: Date): string {
  let hours = date.getHours();
  const minutes = date.getMinutes();
  const period = hours >= 12 ? "pm" : "am";
  hours = hours % 12 || 12;
  const minutePart = minutes === 0 ? "" : `:${String(minutes).padStart(2, "0")}`;
  return `${hours}${minutePart}${period}`;
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function formatOpenText(closingAt: Date | undefined): string {
  return closingAt ? `Open until ${formatClockTime(closingAt)}` : "Open";
}

function formatClosedText(opensAt: Date | undefined, now: Date): string {
  if (!opensAt) return "Closed";

  const time = formatClockTime(opensAt);
  if (isSameCalendarDay(opensAt, now)) return `Opens ${time} today`;

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (isSameCalendarDay(opensAt, tomorrow)) return `Opens ${time} tomorrow`;

  const weekday = opensAt.toLocaleDateString("en-US", { weekday: "long" });
  return `Opens ${weekday} at ${time}`;
}

// Checked against now + 30 minutes, the courier arrival buffer from
// CLAUDE.md's "Matching algorithm" step 2.
export function evaluateHours(hours: StoredHours | null, now: Date = new Date()): HoursEvaluation {
  if (!hours) return UNKNOWN_HOURS;

  const checkAt = new Date(now.getTime() + 30 * 60 * 1000);

  try {
    const oh = new OpeningHours(hours.value);
    const isOpen = oh.getState(checkAt);
    const nextChange = oh.getNextChange(checkAt);

    return {
      hoursStatus: isOpen ? "open" : "closed",
      hoursText: isOpen ? formatOpenText(nextChange) : formatClosedText(nextChange, now),
    };
  } catch {
    // Malformed opening_hours tag (OSM coverage is patchy and not always
    // well-formed) — unknown rather than guessing.
    return UNKNOWN_HOURS;
  }
}
