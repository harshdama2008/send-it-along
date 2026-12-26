import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SIGNING_KEY = "test-signing-key";
const DELIVERY_ID = "del_test_123";

type DonationRow = { status: string; courier_name: string | null };

// vi.hoisted runs before the route is imported, and the route reads
// UBER_WEBHOOK_SKIP_SIGNATURE_CHECK once at import time.
const db = vi.hoisted(() => {
  delete process.env.UBER_WEBHOOK_SKIP_SIGNATURE_CHECK;
  return {
    insertError: null as { code: string; message: string } | null,
    donation: null as DonationRow | null,
    insertEvent: vi.fn(),
    updateDonation: vi.fn(),
    updateFilter: vi.fn(),
  };
});

// A fake covering only the calls the route makes. Any other table or method
// throws, so an unexpected query fails the test.
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: {
    from(table: string) {
      if (table === "webhook_events") {
        return {
          insert: async (row: unknown) => {
            db.insertEvent(row);
            return { error: db.insertError };
          },
        };
      }
      if (table === "donations") {
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: db.donation, error: null }) }),
          }),
          update: (values: unknown) => {
            db.updateDonation(values);
            return {
              eq: async (column: string, value: string) => {
                db.updateFilter(column, value);
                return { error: null };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  },
}));

import { POST } from "./route";

function sign(rawBody: string): string {
  return createHmac("sha256", SIGNING_KEY).update(rawBody, "utf8").digest("hex");
}

function sendEvent(status: string, options: { data?: object; signature?: string } = {}): Promise<Response> {
  const rawBody = JSON.stringify({
    kind: "event.delivery_status",
    delivery_id: DELIVERY_ID,
    status,
    created: "2026-01-15T12:00:00.000Z",
    data: options.data ?? {},
  });

  return POST(
    new Request("http://localhost/api/webhooks/uber", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-uber-signature": options.signature ?? sign(rawBody),
      },
      body: rawBody,
    }),
  );
}

function givenDonation(donation: DonationRow) {
  db.donation = donation;
}

describe("POST /api/webhooks/uber", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("UBER_WEBHOOK_SIGNING_KEY", SIGNING_KEY);
    db.insertError = null;
    db.donation = null;
  });

  it("ignores a duplicate event", async () => {
    // Would be updated if the duplicate weren't caught.
    givenDonation({ status: "dispatched", courier_name: null });
    db.insertError = { code: "23505", message: "duplicate key value violates unique constraint" };

    const response = await sendEvent("pickup_complete");

    expect(response.status).toBe(200);
    expect(db.insertEvent).toHaveBeenCalledTimes(1);
    expect(db.updateDonation).not.toHaveBeenCalled();
  });

  it("does not move a donation backward on an earlier status", async () => {
    givenDonation({ status: "delivered", courier_name: null });

    // The courier name would be saved if the stale event weren't dropped outright.
    const response = await sendEvent("pickup_complete", { data: { courier: { name: "Alex H." } } });

    expect(response.status).toBe(200);
    expect(db.insertEvent).toHaveBeenCalledTimes(1);
    expect(db.updateDonation).not.toHaveBeenCalled();
  });

  it("still updates courier_name on a same-status event", async () => {
    givenDonation({ status: "courier_assigned", courier_name: null });

    const response = await sendEvent("pickup", { data: { courier: { name: "Alex H." } } });

    expect(response.status).toBe(200);
    expect(db.updateDonation).toHaveBeenCalledTimes(1);
    const update = db.updateDonation.mock.calls[0][0];
    expect(update).toHaveProperty("courier_name", "Alex H.");
    expect(update).not.toHaveProperty("status");
    expect(update).not.toHaveProperty("courier_assigned_at");
    expect(db.updateFilter).toHaveBeenCalledWith("uber_delivery_id", DELIVERY_ID);
  });

  it("rejects a bad signature", async () => {
    givenDonation({ status: "dispatched", courier_name: null });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    // Well-formed and the right length, just not the signature of this body.
    const response = await sendEvent("pickup_complete", { signature: sign("a different body") });
    consoleError.mockRestore();

    expect(response.status).toBe(401);
    expect(db.insertEvent).not.toHaveBeenCalled();
    expect(db.updateDonation).not.toHaveBeenCalled();
  });

  it("advances the donation on a later status", async () => {
    givenDonation({ status: "dispatched", courier_name: null });

    const response = await sendEvent("pickup_complete");

    expect(response.status).toBe(200);
    expect(db.insertEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event_id: `${DELIVERY_ID}:pickup_complete:2026-01-15T12:00:00.000Z` }),
    );
    expect(db.updateDonation).toHaveBeenCalledTimes(1);
    const update = db.updateDonation.mock.calls[0][0];
    expect(update.status).toBe("picked_up");
    expect(new Date(update.picked_up_at).getTime()).not.toBeNaN();
    expect(db.updateFilter).toHaveBeenCalledWith("uber_delivery_id", DELIVERY_ID);
  });
});
