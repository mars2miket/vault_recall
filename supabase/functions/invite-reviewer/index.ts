// Vault Recall — invite-reviewer Edge Function.
//
// Admin-only: the caller must be signed in AND listed in
// public.reviewer_invite_admins (checked with the service role).
// Creates the reviewer account if needed, records their qualification
// in public.deck_reviewers, and emails a set-password link through
// Resend. Existing accounts get a password-reset link instead, so the
// same flow works for re-invites and testing.
//
// Record type: the admin picks Test (default) or Production in the
// invite form. It is validated here, stamped on the invite row, and
// inherited by the assignment and final decision. Production
// requires an explicit subject area and qualification basis; the
// client toggle alone is never trusted. Every invite also writes an
// append-only decision-log row (invite_created / invite_resent).
//
// Secrets (Supabase dashboard -> Edge Functions -> Secrets):
//   EMAIL_API_KEY   (required)
//   EMAIL_FROM_ADDRESS (optional; default onboarding@resend.dev, which
//                      Resend only delivers to the Resend account
//                      owner's email until a domain is verified)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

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

function clean(value: unknown, max = 300): string {
  return String(value ?? "").trim().slice(0, max);
}

const SAFE_FIELD = /^[\p{L}\p{N}][\p{L}\p{N} .,'&()\/-]{0,499}$/u;
function isSafeField(value: string): boolean {
  return SAFE_FIELD.test(value) && !/[<>]/.test(value);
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
  const fromEmail = Deno.env.get("EMAIL_FROM_ADDRESS") ??
    "Vault Recall <onboarding@resend.dev>";
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Invite is not configured on the server." }, 500);
  }
  if (!resendKey) {
    return json(
      { error: "EMAIL_API_KEY secret is not set in Supabase." },
      500,
    );
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Caller must be a signed-in invite admin.
  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Sign in required." }, 401);
  const { data: callerData, error: callerError } = await admin.auth.getUser(
    token,
  );
  const caller = callerData?.user;
  if (callerError || !caller) return json({ error: "Sign in required." }, 401);

  const { data: adminRow, error: adminError } = await admin
    .from("reviewer_invite_admins")
    .select("user_id")
    .eq("user_id", caller.id)
    .maybeSingle();
  if (adminError) return json({ error: adminError.message }, 500);
  if (!adminRow) {
    return json({ error: "Only an invite admin can invite reviewers." }, 403);
  }

  // 2. Validate input.
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  const email = clean(body.email, 254).toLowerCase();
  const subjectScope = clean(body.subject_scope, 80) || "testing";
  const qualificationBasis = clean(body.qualification_basis, 500);
  const deckName = clean(body.deck_name, 200);
  const redirectTo = clean(body.redirect_to, 500);
  const recordType = clean(body.record_type, 20).toLowerCase() || "test";
  if (recordType !== "test" && recordType !== "production") {
    return json({ error: "Record type must be test or production." }, 400);
  }
  if (recordType === "production") {
    // A production record counts publicly, so it needs a real
    // subject area (not the testing default) and a qualification
    // basis, checked server-side regardless of the client.
    if (!subjectScope || subjectScope.toLowerCase() === "testing") {
      return json(
        { error: "Production invites need a subject area." },
        400,
      );
    }
    if (!qualificationBasis) {
      return json(
        { error: "Production invites need a qualification basis." },
        400,
      );
    }
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: "Enter a valid reviewer email." }, 400);
  }
  if (email === (caller.email ?? "").toLowerCase()) {
    return json({ error: "You cannot invite yourself as reviewer." }, 400);
  }
  if (!qualificationBasis) {
    return json({ error: "Qualification basis is required." }, 400);
  }
  if (!isSafeField(subjectScope)) {
    return json({ error: "Subject scope contains illegal characters. Use letters, numbers, spaces, and basic punctuation only." }, 400);
  }
  if (!isSafeField(qualificationBasis)) {
    return json({ error: "Qualification basis contains illegal characters. Use letters, numbers, spaces, and basic punctuation only." }, 400);
  }
  if (!/^https?:\/\//.test(redirectTo)) {
    return json({ error: "A valid redirect URL is required." }, 400);
  }

  // 3. Create the account (invite link) or find it (recovery link).
  let reviewerId: string | null = null;
  let accountName = "";
  let actionLink: string | null = null;
  let status = "invited";

  const invite = await admin.auth.admin.generateLink({
    type: "invite",
    email,
    options: { redirectTo },
  });
  if (!invite.error && invite.data?.user && invite.data?.properties?.action_link) {
    reviewerId = invite.data.user.id;
    actionLink = invite.data.properties.action_link;
  } else {
    // Most likely the account already exists. Find it, then send a
    // password-reset link so they can set or reset their password.
    status = "existing";
    for (let page = 1; page <= 10 && !reviewerId; page++) {
      const { data: list, error: listError } = await admin.auth.admin
        .listUsers({ page, perPage: 200 });
      if (listError) return json({ error: listError.message }, 500);
      const found = (list?.users ?? []).find(
        (u) => (u.email ?? "").toLowerCase() === email,
      );
      if (found) {
        reviewerId = found.id;
        const meta = found.user_metadata ?? {};
        accountName = clean(meta.display_name ?? meta.full_name ?? meta.name, 120);
      }
      if (!list?.users?.length) break;
    }
    if (!reviewerId) {
      return json(
        { error: invite.error?.message ?? "Could not create the reviewer account." },
        400,
      );
    }
    const recovery = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
      options: { redirectTo },
    });
    if (recovery.error || !recovery.data?.properties?.action_link) {
      return json(
        { error: recovery.error?.message ?? "Could not create a sign-in link." },
        500,
      );
    }
    actionLink = recovery.data.properties.action_link;
  }

  // 4. Record the reviewer qualification (merge subject scopes).
  const { data: existingReviewer } = await admin
    .from("deck_reviewers")
    .select("subject_scopes, display_name")
    .eq("user_id", reviewerId)
    .maybeSingle();
  const scopes = Array.from(
    new Set([...(existingReviewer?.subject_scopes ?? []).filter((x: string) => isSafeField(clean(x, 80))), subjectScope]),
  );
  // The inviter never sets or overwrites a reviewer's name. Keep the
  // existing reviewer name, else the account's own name, else the
  // email prefix as a placeholder until the reviewer sets their own.
  const displayName =
    clean(existingReviewer?.display_name, 120) ||
    accountName ||
    email.split("@")[0];
  const { error: upsertError } = await admin.from("deck_reviewers").upsert({
    user_id: reviewerId,
    display_name: displayName,
    qualification_basis: qualificationBasis,
    subject_scopes: scopes,
    is_active: true,
    updated_at: new Date().toISOString(),
  });
  if (upsertError) return json({ error: upsertError.message }, 500);

  // 4b. Record the invite for admin tracking, stamped with the
  // record type, and append the decision-log row. A tracking failure
  // must not block the invite itself, but it is logged loudly; a
  // decision-log failure is returned so the admin knows the trusted
  // record has a gap.
  async function recordInvite(
    inviteStatus: string,
  ): Promise<string | null> {
    const { data: prior } = await admin
      .from("reviewer_invites")
      .select("id")
      .eq("reviewer_id", reviewerId)
      .limit(1);
    const isResend = !!(prior && prior.length);
    const { data, error } = await admin.from("reviewer_invites").insert({
      email,
      deck_name: deckName || null,
      subject_scope: subjectScope,
      qualification_basis: qualificationBasis,
      reviewer_id: reviewerId,
      invited_by: caller.id,
      status: inviteStatus,
      record_type: recordType,
      sent_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).select("id").single();
    if (error) {
      console.error("Invite tracking insert failed:", error.message);
      return error.message;
    }
    const { error: logError } = await admin.rpc("log_decision", {
      p_actor_id: caller.id,
      p_actor_role: "admin",
      p_action: isResend ? "invite_resent" : "invite_created",
      p_record_type: recordType,
      p_deck_name: deckName || null,
      p_invite_id: data?.id ?? null,
      p_reviewer_id: reviewerId,
      p_comment: inviteStatus === "failed"
        ? "Invite email failed to send"
        : null,
      p_subject_scope: subjectScope,
      p_qualification_basis: qualificationBasis,
      p_evidence: { email, invite_status: inviteStatus },
    });
    if (logError) {
      console.error("Decision log insert failed:", logError.message);
      return logError.message;
    }
    return null;
  }

  // 5. Send the custom invite email through Resend.
  const deckLine = deckName
    ? `You have been invited to review ${deckName}.`
    : "You have been invited to review a deck.";
  const subject = deckName
    ? `Vault Recall: review request — ${deckName}`
    : "Vault Recall: you are invited to review a deck";
  const html = [
    `<p>Hi ${escapeHtml(displayName)},</p>`,
    `<p>${escapeHtml(deckLine)}</p>`,
    `<p><a href="${escapeHtml(actionLink)}">Sign in to Vault Recall to review</a></p>`,
    `<p>This link expires in about an hour, please use it soon.</p>`,
  ].join("\n");
  const text = [
    `Hi ${displayName},`,
    "",
    deckLine,
    "",
    "Sign in to Vault Recall to review:",
    actionLink,
    "",
    "This link expires in about an hour, please use it soon.",
  ].join("\n");

  const resendRes = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ from: fromEmail, to: [email], subject, html, text }),
  });
  if (!resendRes.ok) {
    await recordInvite("failed");
    const detail = await resendRes.text().catch(() => "");
    return json(
      {
        error:
          "Reviewer account is ready, but the email failed to send. " +
          "Check the Resend sender/domain setup." +
          (detail ? ` (${detail.slice(0, 200)})` : ""),
        reviewer_id: reviewerId,
        status,
      },
      502,
    );
  }

  const recordError = await recordInvite("sent");
  if (recordError) {
    return json(
      {
        error:
          "Invite email sent, but recording it failed: " + recordError,
        reviewer_id: reviewerId,
        status,
        record_type: recordType,
      },
      500,
    );
  }
  return json({ reviewer_id: reviewerId, status, email, record_type: recordType });
});
