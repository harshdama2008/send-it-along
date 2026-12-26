import { NextResponse } from "next/server";
import type { TablesInsert, Tables } from "@/lib/supabase/types";
import type { DonationCategory } from "@/lib/donation-store";
import { fetchCharitiesFromOverpass } from "@/lib/charities/overpass";
import { acceptedCategoriesFor, organisationNameFor } from "@/lib/charities/chains";
import { evaluateHours, parseStoredHours, type HoursStatus, type StoredHours } from "@/lib/charities/hours";
import { haversineMiles } from "@/lib/charities/distance";
import { resolveAddress, usableAddress } from "@/lib/charities/address";
import { cacheKeyFor, readAddresses, readCache, writeCache } from "@/lib/charities/cache";

type CharitiesRequestBody = {
  lat?: number;
  lng?: number;
  categories?: string[];
};

type CharityResult = {
  placeId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  distanceMiles: number;
  hoursStatus: HoursStatus;
  hoursText: string;
};

// Known open first, then unknown, then known closed.
const HOURS_STATUS_RANK: Record<HoursStatus, number> = { open: 0, unknown: 1, closed: 2 };

// Uber won't quote a dropoff further than this from the pickup, in a straight
// line. The Overpass search reaches past it (25km), so the rest is dropped here.
const MAX_DELIVERY_MILES = 10;

// The subset of a charities_cache row this route actually needs — shared
// shape between a fresh cache read (Tables<"charities_cache">, a superset)
// and a just-built insert batch (TablesInsert<"charities_cache">, since
// every field below is always set explicitly before it's used here).
type CandidateCharity = {
  place_id: string;
  name: string;
  organisation?: string | null;
  formatted_address?: string | null;
  lat: number;
  lng: number;
  regular_opening_hours?: Tables<"charities_cache">["regular_opening_hours"];
  accepted_categories?: string[];
};

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as CharitiesRequestBody | null;

  const lat = body?.lat;
  const lng = body?.lng;
  const categories = Array.isArray(body?.categories) ? (body.categories as DonationCategory[]) : [];

  if (typeof lat !== "number" || typeof lng !== "number") {
    return NextResponse.json({ error: "lat and lng are required" }, { status: 400 });
  }

  const cacheKey = cacheKeyFor(lat, lng);

  try {
    let candidates: CandidateCharity[] | null = await readCache(cacheKey);

    if (!candidates) {
      const rawCharities = await fetchCharitiesFromOverpass(lat, lng);
      const fetchedAt = new Date().toISOString();
      // Refreshing from OSM would otherwise wipe addresses already looked up.
      const savedAddresses = await readAddresses(
        rawCharities.filter((raw) => !usableAddress(raw.address)).map((raw) => raw.placeId),
      );

      const rows: TablesInsert<"charities_cache">[] = rawCharities.map((raw) => {
        const hours: StoredHours | null = raw.openingHoursTag
          ? { source: "osm", value: raw.openingHoursTag }
          : null;

        return {
          place_id: raw.placeId,
          name: raw.name,
          organisation: organisationNameFor(raw.name, raw.brand),
          formatted_address: usableAddress(savedAddresses.get(raw.placeId)) ?? raw.address,
          lat: raw.lat,
          lng: raw.lng,
          regular_opening_hours: hours,
          accepted_categories: acceptedCategoriesFor(raw.name, raw.brand),
          cache_key: cacheKey,
          fetched_at: fetchedAt,
        };
      });

      await writeCache(rows);
      candidates = rows;
    }

    const matching = candidates.filter(
      (candidate) =>
        haversineMiles(lat, lng, candidate.lat, candidate.lng) <= MAX_DELIVERY_MILES &&
        (candidate.accepted_categories ?? []).some((category) => categories.includes(category as DonationCategory)),
    );

    const now = new Date();
    const evaluated = matching.map((candidate) => {
      const hours = evaluateHours(parseStoredHours(candidate.regular_opening_hours), candidate, now);
      return {
        organisationKey: (candidate.organisation ?? candidate.name).toLowerCase(),
        distanceMiles: Math.round(haversineMiles(lat, lng, candidate.lat, candidate.lng) * 10) / 10,
        candidate,
        result: {
          placeId: candidate.place_id,
          name: candidate.name,
          lat: candidate.lat,
          lng: candidate.lng,
          hoursStatus: hours.hoursStatus,
          hoursText: hours.hoursText,
        },
      };
    });

    // By hours status, then nearest first (CLAUDE.md "Matching algorithm" step 3).
    evaluated.sort(
      (a, b) =>
        HOURS_STATUS_RANK[a.result.hoursStatus] - HOURS_STATUS_RANK[b.result.hoursStatus] ||
        a.distanceMiles - b.distanceMiles,
    );

    // Best first until there are three, deduped by organisation name so three
    // Goodwills never show up together. A charity with no usable address can't
    // be quoted, so it's skipped and another branch can take its place. Missing
    // addresses are looked up here, not for the whole area, so a big city
    // doesn't cost hundreds of geocoding calls in one request.
    const seen = new Set<string>();
    const charities: CharityResult[] = [];
    for (const item of evaluated) {
      if (charities.length === 3) break;
      if (seen.has(item.organisationKey)) continue;
      const address = await resolveAddress(item.candidate);
      if (!address) continue;
      seen.add(item.organisationKey);
      charities.push({ ...item.result, address, distanceMiles: item.distanceMiles });
    }

    return NextResponse.json({ charities });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not fetch nearby charities" },
      { status: 502 },
    );
  }
}
