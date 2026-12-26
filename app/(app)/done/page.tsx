"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { Header } from "@/components/header";
import { useDonation, type DonationCategory, type DonationSize } from "@/lib/donation-store";
import {
  formatCategoryPhrase,
  formatPriceCents,
  formatReceiptDate,
  formatTimeOfDay,
  SIZE_LABELS,
} from "@/lib/donation-format";

const LAST_RECEIPT_URL_STORAGE_KEY = "send-it-along:last-receipt-url";

type DonationReceiptRow = {
  charity_name: string | null;
  categories: string[];
  size: string | null;
  photo_url: string | null;
  quote_amount_cents: number | null;
  delivered_at: string | null;
  receipt_token: string;
};

type EmailSendState = "idle" | "sending" | "sent" | "demo" | "error";

export default function DonePage() {
  const router = useRouter();
  const { donation, reset } = useDonation();
  const donationId = donation.donationId;

  const [row, setRow] = useState<DonationReceiptRow | null>(null);
  const [showEmailField, setShowEmailField] = useState(false);
  const [email, setEmail] = useState("");
  const [emailState, setEmailState] = useState<EmailSendState>("idle");
  const [emailError, setEmailError] = useState<string | null>(null);

  useEffect(() => {
    if (!donationId) return;

    let cancelled = false;
    fetch(`/api/donations/${donationId}`)
      .then((res) => (res.ok ? (res.json() as Promise<DonationReceiptRow>) : null))
      .then((data) => {
        if (cancelled || !data) return;
        setRow(data);
        window.localStorage.setItem(LAST_RECEIPT_URL_STORAGE_KEY, `/r/${data.receipt_token}`);
      })
      .catch(() => {
        // The screen still works off client state below if this fails.
      });

    return () => {
      cancelled = true;
    };
  }, [donationId]);

  const categories = (row?.categories ?? donation.categories) as DonationCategory[];
  const size = (row?.size ?? donation.size) as DonationSize | null;
  const itemsPhrase = formatCategoryPhrase(categories);
  const sizeLabel = size ? SIZE_LABELS[size] : null;
  const amountPhrase = sizeLabel ? sizeLabel.charAt(0).toUpperCase() + sizeLabel.slice(1) : "—";
  const paidPhrase = row?.quote_amount_cents != null ? formatPriceCents(row.quote_amount_cents) : "—";
  const droppedOffPhrase = row?.delivered_at
    ? `Dropped off at ${formatTimeOfDay(row.delivered_at)} on ${formatReceiptDate(row.delivered_at)}`
    : "Dropped off today";
  const photoUrl = donation.photo?.previewUrl ?? row?.photo_url ?? null;

  function handleSendAnother() {
    reset();
    router.push("/");
  }

  async function handleEmailSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!donationId || emailState === "sending") return;

    setEmailState("sending");
    setEmailError(null);

    try {
      const res = await fetch("/api/receipts/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ donationId, email }),
      });
      const data = (await res.json().catch(() => ({}))) as { sent?: boolean; reason?: string; error?: string };

      if (!res.ok) {
        setEmailState("error");
        setEmailError(data.error ?? "Could not send the email");
        return;
      }

      setEmailState(data.reason === "demo" ? "demo" : "sent");
    } catch {
      setEmailState("error");
      setEmailError("Could not send the email");
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <Header />

      <div className="flex-1 overflow-y-auto px-5 pb-6">
        <div className="mb-[22px] flex h-14 w-14 items-center justify-center rounded-full border-[1.5px] border-open">
          <Check className="h-6 w-6 text-open" strokeWidth={2.2} />
        </div>

        <h1 className="text-[21px] font-semibold leading-[1.25] tracking-[-0.025em] text-ink">
          Sent along
        </h1>
        <p className="mt-1.5 text-[13px] text-muted">{droppedOffPhrase}</p>

        <div className="mt-7 rounded-[14px] border border-border bg-surface p-[15px]">
          <div className="flex justify-between py-[7px] text-[13px]">
            <span className="text-muted">Went to</span>
            <span className="text-ink">{row?.charity_name ?? donation.charity?.name ?? "A nearby charity"}</span>
          </div>
          <div className="flex justify-between py-[7px] text-[13px]">
            <span className="text-muted">Items</span>
            <span className="text-ink">{itemsPhrase || "—"}</span>
          </div>
          <div className="flex justify-between py-[7px] text-[13px]">
            <span className="text-muted">Amount</span>
            <span className="text-ink">{amountPhrase}</span>
          </div>
          <div className="flex justify-between py-[7px] text-[13px]">
            <span className="text-muted">Paid</span>
            <span className="text-ink">{paidPhrase}</span>
          </div>
        </div>

        <div className="mt-5 flex items-center gap-3">
          <div className="flex h-[60px] w-[60px] flex-none items-center justify-center overflow-hidden rounded-[9px] border border-border bg-surface-2">
            {photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- local blob preview or remote Storage URL, not a static asset
              <img src={photoUrl} alt="The pile you gave away" className="h-full w-full object-cover" />
            ) : (
              <span className="text-[10px] text-dim">photo</span>
            )}
          </div>
          <p className="flex-1 text-[12.5px] leading-[1.5] text-muted">
            Receipt saved on this device.
            <br />
            Yours to keep for your records.
          </p>
        </div>
      </div>

      <div className="flex-none border-t border-border bg-bg px-5 pb-[calc(18px+env(safe-area-inset-bottom))] pt-[18px]">
        {showEmailField ? (
          <form onSubmit={handleEmailSubmit} className="mb-[9px]">
            <div className="flex items-center gap-2.5 rounded-[13px] border border-border bg-surface px-3.5 py-3.5 transition-colors focus-within:border-border-strong">
              <input
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                disabled={emailState === "sending" || emailState === "sent" || emailState === "demo"}
                className="w-full bg-transparent text-[15px] text-ink placeholder:text-dim focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={emailState === "sending" || emailState === "sent" || emailState === "demo"}
                className="flex-none text-[13px] font-semibold text-brand disabled:opacity-60"
              >
                {emailState === "sending" ? "Sending…" : "Send"}
              </button>
            </div>
            {emailState === "sent" ? (
              <p className="mt-1.5 text-xs text-open">Sent — check your inbox.</p>
            ) : emailState === "demo" ? (
              <p className="mt-1.5 text-xs text-muted">Demo · no email sent</p>
            ) : emailState === "error" ? (
              <p className="mt-1.5 text-xs text-destructive">{emailError}</p>
            ) : null}
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setShowEmailField(true)}
            className="mb-[9px] w-full rounded-[14px] border border-border-strong py-4 text-[15px] font-medium text-ink"
          >
            Email me a copy
          </button>
        )}
        <button
          type="button"
          onClick={handleSendAnother}
          className="w-full rounded-[14px] bg-brand py-4 text-[15px] font-semibold tracking-[-0.01em] text-white"
        >
          Send something else
        </button>
      </div>
    </div>
  );
}
