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
// Sorted and dimmed with closed places: a courier can't just turn up.
const BY_APPOINTMENT: HoursEvaluation = { hoursStatus: "closed", hoursText: "By appointment" };
const APPOINTMENT_PATTERN = /\bapp(?:oin)?t/i;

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

// Removes public (PH) and/or school (SH) holiday rules from an opening_hours
// value, keeping everything else:
//   "Mo-Fr 09:00-17:00; SH off"  -> "Mo-Fr 09:00-17:00"
//   "Mo-Fr 09:00-17:00; Su,PH off" -> "Mo-Fr 09:00-17:00; Su off"
function withoutHolidayRules(value: string, holidays: "SH" | "PH|SH"): string {
  // A PH that is being kept counts as a day, so "PH,SH off" becomes "PH off".
  // Losing the "off" would leave a bare "PH", which means open all day.
  const day = `(?:Mo|Tu|We|Th|Fr|Sa|Su${holidays === "SH" ? "|PH" : ""})`;
  const afterDay = new RegExp(`(\\b${day})\\s*,\\s*(?:${holidays})\\b`, "gi");
  const beforeDay = new RegExp(`\\b(?:${holidays})\\s*,\\s*(?=(?:(?:PH|SH)\\s*,\\s*)*${day}\\b)`, "gi");
  // "Mo-Fr 09:00-17:00, SH off": here the comma starts a new rule.
  const additionalRule = new RegExp(`,\\s*(?:${holidays})\\b.*$`, "i");
  const holiday = new RegExp(`\\b(?:${holidays})\\b`, "i");

  return value
    .split(";")
    .map((rule) => {
      let result = rule.replace(beforeDay, "");
      // Repeated because "Su,PH,SH" only exposes SH once PH is gone.
      for (let previous = ""; previous !== result; ) {
        previous = result;
        result = result.replace(afterDay, "$1");
      }
      return result.replace(additionalRule, "").trim();
    })
    .filter((rule) => rule && !holiday.test(rule))
    .join("; ");
}

// Checked against now + 30 minutes, the courier arrival buffer from
// CLAUDE.md's "Matching algorithm" step 2.
export function evaluateHours(
  hours: StoredHours | null,
  location: { lat: number; lng: number },
  now: Date = new Date(),
): HoursEvaluation {
  if (!hours) return UNKNOWN_HOURS;

  // If the library can't evaluate a holiday rule (it has no US school-holiday
  // data, so any SH rule throws), drop just those rules and keep the regular
  // hours. SH goes first so a working PH rule survives where possible.
  // Tradeoff: on a holiday whose rule was dropped we can say open when the
  // shop is closed. That beats hiding correct hours the rest of the year.
  const candidates = new Set([
    hours.value,
    withoutHolidayRules(hours.value, "SH"),
    withoutHolidayRules(hours.value, "PH|SH"),
  ]);
  for (const value of candidates) {
    const evaluation = evaluateValue(value, location, now);
    if (evaluation) return evaluation;
  }

  // Malformed opening_hours tag (OSM coverage is patchy and not always
  // well-formed) — unknown rather than guessing.
  return UNKNOWN_HOURS;
}

// The next change can be into an unknown period (midnight before a "PH unknown"
// holiday, say), which isn't an opening. Skip ahead to one the tag states.
// Capped because a tag can alternate closed/unknown forever.
function nextKnownOpening(oh: OpeningHours, from: Date): Date | undefined {
  let change = oh.getNextChange(from);
  for (let i = 0; change && i < 20; i++) {
    if (oh.getState(change)) return change;
    change = oh.getNextChange(change);
  }
  return undefined;
}

/** Null when the library can't parse or evaluate the value. */
function evaluateValue(value: string, location: { lat: number; lng: number }, now: Date): HoursEvaluation | null {
  const checkAt = new Date(now.getTime() + 30 * 60 * 1000);

  try {
    const oh = new OpeningHours(value, {
      lat: location.lat,
      lon: location.lng,
      // No state needed: the library then uses its nationwide US holidays
      // (New Year's, Memorial Day, July 4, Labor Day, Veterans Day,
      // Thanksgiving, Christmas). State lists add days like MLK Day.
      address: { country_code: "us", state: "" },
    });

    // Checked before the state, since mappers write both "by appointment"
    // (evaluates to unknown) and open "by appointment" (evaluates to open).
    if (APPOINTMENT_PATTERN.test(oh.getComment(checkAt) ?? "")) return BY_APPOINTMENT;
    // The tag itself says so, e.g. PH unknown or PH "varies".
    if (oh.getUnknown(checkAt)) return UNKNOWN_HOURS;

    if (oh.getState(checkAt)) {
      return { hoursStatus: "open", hoursText: formatOpenText(oh.getNextChange(checkAt)) };
    }

    const opensAt = nextKnownOpening(oh, checkAt);
    if (!opensAt && APPOINTMENT_PATTERN.test(value)) return BY_APPOINTMENT;
    return { hoursStatus: "closed", hoursText: formatClosedText(opensAt, now) };
  } catch {
    return null;
  }
}
