import { NextResponse } from "next/server";
import { Resend } from "resend";
import { supabaseAdmin } from "@/lib/supabase/server";

// Loose but real — good enough to catch typos before we ask Resend to send.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type SendReceiptEmailBody = {
  donationId?: string;
  email?: string;
};

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as SendReceiptEmailBody | null;
  const donationId = body?.donationId;
  const email = body?.email?.trim();

  if (!donationId || !email || !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "A valid donationId and email are required" }, { status: 400 });
  }

  const { data: donation, error: fetchError } = await supabaseAdmin
    .from("donations")
    .select("status, is_demo, charity_name, receipt_token")
    .eq("id", donationId)
    .maybeSingle();

  if (fetchError || !donation) {
    return NextResponse.json({ error: "Donation not found" }, { status: 404 });
  }

  if (donation.status !== "delivered") {
    return NextResponse.json({ error: "This donation hasn't been delivered yet" }, { status: 400 });
  }

  // is_demo gates receipt emails (CLAUDE.md section 7) — otherwise every
  // demo run sends a real email.
  if (donation.is_demo) {
    return NextResponse.json({ sent: false, reason: "demo" });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !fromEmail) {
    console.error("[/api/receipts/email] RESEND_API_KEY or RESEND_FROM_EMAIL is not set");
    return NextResponse.json({ error: "Email isn't configured" }, { status: 500 });
  }

  const receiptUrl = `${process.env.NEXT_PUBLIC_APP_URL}/r/${donation.receipt_token}`;
  const resend = new Resend(apiKey);

  const { error: sendError } = await resend.emails.send({
    from: fromEmail,
    to: email,
    subject: "Your Send It Along receipt",
    html: `
      <p>Your donation was dropped off at ${donation.charity_name ?? "a nearby charity"}.</p>
      <p><a href="${receiptUrl}">View your receipt</a></p>
    `,
  });

  if (sendError) {
    console.error("[/api/receipts/email] Resend error:", sendError.message);
    return NextResponse.json({ error: "Could not send the email" }, { status: 502 });
  }

  return NextResponse.json({ sent: true });
}
