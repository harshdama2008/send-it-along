import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";

// Only what /track and /done render. This route has no auth beyond knowing the
// id, so never widen it to "*": the row holds the donor's pickup address.
const CLIENT_FIELDS =
  "status, courier_name, courier_imminent, pickup_lat, pickup_lng, charity_lat, charity_lng, " +
  "charity_name, categories, size, photo_url, quote_amount_cents, delivered_at, receipt_token";

export async function GET(_request: Request, ctx: RouteContext<"/api/donations/[id]">) {
  const { id } = await ctx.params;

  const { data, error } = await supabaseAdmin.from("donations").select(CLIENT_FIELDS).eq("id", id).maybeSingle();

  if (error || !data) {
    return NextResponse.json({ error: "Donation not found" }, { status: 404 });
  }

  return NextResponse.json(data);
}
