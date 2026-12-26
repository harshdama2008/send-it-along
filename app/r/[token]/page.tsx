import { notFound } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  formatCategoryList,
  formatPriceCents,
  formatReceiptDate,
  formatTimeOfDay,
  SIZE_LABELS,
} from "@/lib/donation-format";
import type { DonationCategory, DonationSize } from "@/lib/donation-store";

export default async function ReceiptPage({ params }: PageProps<"/r/[token]">) {
  const { token } = await params;

  const { data: donation } = await supabaseAdmin
    .from("donations")
    .select(
      "status, charity_name, charity_address, categories, size, photo_url, quote_amount_cents, delivered_at",
    )
    .eq("receipt_token", token)
    .maybeSingle();

  if (!donation) notFound();

  const itemsPhrase = formatCategoryList(donation.categories as DonationCategory[]);
  const sizeLabel = donation.size ? SIZE_LABELS[donation.size as DonationSize] : null;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col bg-bg px-5 py-10">
      <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-muted">
        Send It Along
      </p>
      <h1 className="mt-2 text-[21px] font-semibold leading-[1.25] tracking-[-0.025em] text-ink">
        Donation receipt
      </h1>

      {donation.status !== "delivered" || !donation.delivered_at ? (
        <p className="mt-5 text-sm text-muted">
          This pickup hasn&apos;t been dropped off yet — check back once it&apos;s delivered.
        </p>
      ) : (
        <>
          <p className="mt-1.5 text-[13px] text-muted">
            Dropped off {formatTimeOfDay(donation.delivered_at)} on{" "}
            {formatReceiptDate(donation.delivered_at)}
          </p>

          <div className="mt-7 rounded-[14px] border border-border bg-surface p-[15px]">
            <div className="flex justify-between gap-4 py-[7px] text-[13px]">
              <span className="flex-none text-muted">Went to</span>
              <span className="text-right text-ink">
                {donation.charity_name ?? "A nearby charity"}
                {donation.charity_address ? (
                  <>
                    <br />
                    <span className="text-muted">{donation.charity_address}</span>
                  </>
                ) : null}
              </span>
            </div>
            <div className="flex justify-between gap-4 py-[7px] text-[13px]">
              <span className="text-muted">Items</span>
              <span className="text-ink">{itemsPhrase || "—"}</span>
            </div>
            <div className="flex justify-between gap-4 py-[7px] text-[13px]">
              <span className="text-muted">Amount</span>
              <span className="text-ink">{sizeLabel ?? "—"}</span>
            </div>
            <div className="flex justify-between gap-4 py-[7px] text-[13px]">
              <span className="text-muted">Paid</span>
              <span className="text-ink">
                {donation.quote_amount_cents != null
                  ? formatPriceCents(donation.quote_amount_cents)
                  : "—"}
              </span>
            </div>
          </div>

          {donation.photo_url ? (
            <div className="mt-5 overflow-hidden rounded-[14px] border border-border">
              {/* eslint-disable-next-line @next/next/no-img-element -- remote Supabase Storage URL, no image domain configured */}
              <img
                src={donation.photo_url}
                alt="The pile that was donated"
                className="max-h-[280px] w-full object-cover"
              />
            </div>
          ) : null}

          <p className="mt-5 text-[12.5px] leading-[1.55] text-dim">
            This receipt records what was given, where it went, and when — it does not state a
            value for the donated goods. Only you can determine their fair market value for tax
            purposes.
          </p>
        </>
      )}
    </div>
  );
}
