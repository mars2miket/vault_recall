// Vault Recall — notify-review-admin Edge Function.
//
// Called by the submitter right after a pending_assignment submission.
// Verifies the caller JWT, confirms (service role) the request exists, is
// pending_assignment, and belongs to the caller, then emails the review
// admin through Resend. The submission stands even if this fails; the
// client reports the failure honestly.
//
// Secrets: REVIEW_ADMIN_EMAIL (required), EMAIL_API_KEY (required),
// EMAIL_FROM_ADDRESS (optional). SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "content-type": "application/json" },
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const resendKey = Deno.env.get("EMAIL_API_KEY") ?? "";
  const adminEmail = (Deno.env.get("REVIEW_ADMIN_EMAIL") ?? "").trim();
  const fromEmail = Deno.env.get("EMAIL_FROM_ADDRESS") ??
    "Vault Recall <onboarding@resend.dev>";
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Notification is not configured on the server." }, 500);
  }
  if (!resendKey) {
    return json({ error: "EMAIL_API_KEY secret is not set in Supabase." }, 500);
  }
  if (!adminEmail) {
    return json(
      { error: "REVIEW_ADMIN_EMAIL secret is not set in Supabase." },
      500,
    );
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const token = (req.headers.get("Authorization") ?? "").replace(
    /^Bearer\s+/i,
    "",
  );
  if (!token) return json({ error: "Sign in required." }, 401);
  const { data: callerData, error: callerError } = await admin.auth.getUser(
    token,
  );
  const caller = callerData?.user;
  if (callerError || !caller) return json({ error: "Sign in required." }, 401);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  const requestId = String(body.request_id ?? "").trim();
  if (!requestId) return json({ error: "request_id is required." }, 400);

  const { data: request, error: requestError } = await admin
    .from("deck_review_requests")
    .select("id, deck_name, status, requester_id, submitted_at")
    .eq("id", requestId)
    .maybeSingle();
  if (requestError) return json({ error: requestError.message }, 500);
  if (!request) return json({ error: "Review request not found." }, 404);
  if (request.requester_id !== caller.id) {
    return json({ error: "Only the submitter can trigger this notice." }, 403);
  }
  if (request.status !== "pending_assignment") {
    return json({ error: "This deck is not waiting for assignment." }, 409);
  }

  const deckName = String(request.deck_name ?? "Untitled deck");
  const subject = `Vault Recall: assign a reviewer — ${deckName}`;
  // Deep link: opens the review sheet directly on the Assignment queue
  // after sign-in (handled in js/main.js).
  const queueUrl =
    "https://mars2miket.github.io/vault_recall/#/review-queue";
  const html = [
    `<p>A deck was submitted for governed review and needs a reviewer assigned.</p>`,
    `<p><strong>Deck:</strong> ${escapeHtml(deckName)}</p>`,
    `<p>Open <a href="${queueUrl}">Vault Recall</a> to assign a qualified reviewer.</p>`,
  ].join("\n");
  const text = [
    "A deck was submitted for governed review and needs a reviewer assigned.",
    "",
    `Deck: ${deckName}`,
    "",
    `Open Vault Recall to assign a qualified reviewer: ${queueUrl}`,
  ].join("\n");

  const resendRes = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ from: fromEmail, to: [adminEmail], subject, html, text }),
  });
  if (!resendRes.ok) {
    const detail = await resendRes.text().catch(() => "");
    return json(
      {
        error: "Admin notification email failed to send." +
          (detail ? ` (${detail.slice(0, 200)})` : ""),
      },
      502,
    );
  }

  return json({ status: "notified", request_id: requestId });
});
