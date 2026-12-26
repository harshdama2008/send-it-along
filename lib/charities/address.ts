import "server-only";
import { reverseGeocode } from "@/lib/places/provider";
import { saveAddress } from "@/lib/charities/cache";

const STATE_ZIP_PATTERN = /^[A-Z]{2} \d{5}(?:-\d{4})?$/;
// A house number first, allowing grid styles like "W1234".
const STREET_PATTERN = /^[NSEW]?\d/i;

/**
 * Trims a formatted address to "street, city, ST 12345", the shape
 * parseFormattedAddress (lib/dispatch.ts) needs for a quote, or returns null
 * if any part is missing. OSM often has only some of them ("4451 Central
 * Avenue, 28205"), and Geoapify can put the shop's name first ("YMCA, 7480
 * Lee Highway, Fairlawn, VA 24141, United States of America").
 */
export function usableAddress(formatted: string | null | undefined): string | null {
  const parts = (formatted ?? "").split(",").map((part) => part.trim());
  const stateZipIndex = parts.findIndex((part) => STATE_ZIP_PATTERN.test(part));
  if (stateZipIndex < 2) return null;

  const [street, city, stateZip] = parts.slice(stateZipIndex - 2, stateZipIndex + 1);
  return STREET_PATTERN.test(street) && city ? `${street}, ${city}, ${stateZip}` : null;
}

/**
 * The charity's usable address, reverse-geocoded from its coordinates if OSM
 * didn't have one. The answer is cached either way ("" meaning none was
 * found), so each charity is only looked up once per cache refresh at most.
 */
export async function resolveAddress(charity: {
  place_id: string;
  formatted_address?: string | null;
  lat: number;
  lng: number;
}): Promise<string | null> {
  const known = usableAddress(charity.formatted_address);
  if (known || charity.formatted_address === "") return known;

  let found: string | null;
  try {
    found = usableAddress((await reverseGeocode(charity.lat, charity.lng))?.formattedAddress);
  } catch (error) {
    // Not cached: a failed request says nothing about the address.
    console.error("[charities] reverse geocode failed:", error instanceof Error ? error.message : error);
    return null;
  }

  await saveAddress(charity.place_id, found ?? "");
  return found;
}
