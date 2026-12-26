import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Tables, TablesInsert } from "@/lib/supabase/types";

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Rounded to 2dp (~1km) per CLAUDE.md section 4, "Charities — Overpass API".
export function cacheKeyFor(lat: number, lng: number): string {
  return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

export async function readCache(cacheKey: string): Promise<Tables<"charities_cache">[] | null> {
  const { data, error } = await supabaseAdmin
    .from("charity_areas")
    .select("fetched_at, charities_cache(*)")
    .eq("cache_key", cacheKey);

  if (error) console.error("[charities] cache read failed:", error.message);
  if (error || data.length === 0) return null;

  const cutoff = Date.now() - CACHE_TTL_MS;
  const isFresh = data.every((link) => new Date(link.fetched_at).getTime() >= cutoff);
  return isFresh ? data.map((link) => link.charities_cache) : null;
}

/**
 * Saves the shops, then links them to this area. Other areas' links are never
 * touched, so a search here can't shrink a neighbour's results.
 */
export async function writeCache(cacheKey: string, shops: TablesInsert<"charities_cache">[]): Promise<void> {
  if (shops.length === 0) return;
  const fetchedAt = new Date().toISOString();

  const { error: shopsError } = await supabaseAdmin
    .from("charities_cache")
    .upsert(shops, { onConflict: "place_id" });
  if (shopsError) {
    console.error("[charities] cache write failed:", shopsError.message);
    return;
  }

  const { error: linksError } = await supabaseAdmin
    .from("charity_areas")
    .upsert(
      shops.map((shop) => ({ cache_key: cacheKey, place_id: shop.place_id, fetched_at: fetchedAt })),
      { onConflict: "cache_key,place_id" },
    );
  if (linksError) {
    console.error("[charities] cache write failed:", linksError.message);
    return;
  }

  // Shops OSM no longer lists here. Left in place, their old fetched_at would
  // also make the whole area look stale on every read.
  const { error: staleError } = await supabaseAdmin
    .from("charity_areas")
    .delete()
    .eq("cache_key", cacheKey)
    .lt("fetched_at", fetchedAt);
  if (staleError) console.error("[charities] cache cleanup failed:", staleError.message);
}

export async function saveAddress(placeId: string, address: string): Promise<void> {
  await supabaseAdmin.from("charities_cache").update({ formatted_address: address }).eq("place_id", placeId);
}

// Batched to keep the request URL a sane length.
export async function readAddresses(placeIds: string[]): Promise<Map<string, string | null>> {
  const addresses = new Map<string, string | null>();
  for (let i = 0; i < placeIds.length; i += 100) {
    const { data } = await supabaseAdmin
      .from("charities_cache")
      .select("place_id, formatted_address")
      .in("place_id", placeIds.slice(i, i + 100));
    for (const row of data ?? []) addresses.set(row.place_id, row.formatted_address);
  }
  return addresses;
}
