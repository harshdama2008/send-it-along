import "server-only";
import type { DonationCategory } from "@/lib/donation-store";

// The override table from CLAUDE.md section 4 ("Accepted categories"), also
// used to resolve a shop to its organisation for dedupe.
export type ChainDefinition = {
  organisation: string;
  match: RegExp;
  acceptedCategories: DonationCategory[];
};

export const DEFAULT_ACCEPTED_CATEGORIES: DonationCategory[] = ["clothing_shoes", "books", "bedding"];

export const CHAIN_DEFINITIONS: ChainDefinition[] = [
  {
    organisation: "Goodwill",
    match: /goodwill/i,
    acceptedCategories: ["clothing_shoes", "books", "utensils", "bedding", "toys", "electronics"],
  },
  {
    organisation: "Salvation Army",
    match: /salvation army/i,
    acceptedCategories: ["clothing_shoes", "books", "utensils", "bedding", "toys", "small_furniture"],
  },
  {
    organisation: "Habitat ReStore",
    match: /habitat/i,
    acceptedCategories: ["utensils", "electronics", "small_furniture"],
  },
  {
    organisation: "Vietnam Veterans",
    match: /vietnam veterans/i,
    acceptedCategories: ["clothing_shoes", "books", "bedding"],
  },
  {
    organisation: "Savers",
    match: /savers|value village/i,
    acceptedCategories: ["clothing_shoes", "books", "utensils", "bedding", "toys"],
  },
];

export function matchChain(name: string, brand: string | null): ChainDefinition | null {
  const haystack = `${name} ${brand ?? ""}`;
  return CHAIN_DEFINITIONS.find((chain) => chain.match.test(haystack)) ?? null;
}

/** The name used for dedupe ("never three Goodwills") and stored as `organisation`. */
export function organisationNameFor(name: string, brand: string | null): string {
  return matchChain(name, brand)?.organisation ?? brand ?? name;
}

export function acceptedCategoriesFor(name: string, brand: string | null): DonationCategory[] {
  return matchChain(name, brand)?.acceptedCategories ?? DEFAULT_ACCEPTED_CATEGORIES;
}
