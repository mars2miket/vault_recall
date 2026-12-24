// Vault Recall — notify-privacy-policy Edge Function.
//
// Admin-only: caller must be signed in AND listed in
// public.reviewer_invite_admins (same admin gate as invite-reviewer).
// Emails every Supabase auth user that the Privacy Policy changed,
// through Resend, one email per recipient (no shared To/CC list).
//
// Duplicate prevention: one run row per policy version plus one
// delivery row per recipient per version (see
// sql/privacy-policy-email.sql). A completed version returns
// alreadyNotified and sends nothing. A partial run resumes and
// skips recipients already marked sent.
//
// When the policy changes, bump CURRENT_POLICY_VERSION here together
// with the consent version in the client locales and the other Edge
// Functions, deploy, then click "Email privacy policy update" in
// Admin actions once.
//
// Secrets: EMAIL_API_KEY (required), EMAIL_FROM_ADDRESS (optional),
// same as invite-reviewer. SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from "npm:@supabase/supabase-js@2";

const CURRENT_POLICY_VERSION = "2026-12.4";
const APP_URL = "https://mars2miket.github.io/vault_recall/#/privacy-policy";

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
    return json({ error: "Privacy notification is not configured on the server." }, 500);
  }
  if (!resendKey) {
    return json({ error: "EMAIL_API_KEY secret is not set in Supabase." }, 500);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Caller must be a signed-in admin.
  const token = (req.headers.get("Authorization") ?? "")
    .replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Sign in required." }, 401);
  const { data: callerData, error: callerError } = await admin.auth.getUser(token);
  const caller = callerData?.user;
  if (callerError || !caller) return json({ error: "Sign in required." }, 401);

  const { data: adminRow, error: adminError } = await admin
    .from("reviewer_invite_admins")
    .select("user_id")
    .eq("user_id", caller.id)
    .maybeSingle();
  if (adminError) return json({ error: adminError.message }, 500);
  if (!adminRow) {
    return json(
      { error: "Only an administrator can send the privacy policy notification." },
      403,
    );
  }

  // 2. Version must match the deployed policy version, so a stale
  // client cannot trigger mail for an old or invented version.
  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const version = String(body.policy_version ?? CURRENT_POLICY_VERSION).trim();
  if (version !== CURRENT_POLICY_VERSION) {
    return json(
      {
        error: `Policy version mismatch. Server is on ${CURRENT_POLICY_VERSION}; ` +
          "deploy the updated function before notifying.",
      },
      400,
    );
  }

  // 3. Claim this version. Completed means already notified.
  const { data: existing, error: existingError } = await admin
    .from("privacy_policy_notifications")
    .select("*")
    .eq("policy_version", version)
    .maybeSingle();
  if (existingError) return json({ error: existingError.message }, 500);
  if (existing?.status === "completed") {
    return json({
      alreadyNotified: true,
      policyVersion: version,
      recipientCount: existing.recipient_count,
      sentCount: existing.sent_count,
      failedCount: existing.failed_count,
      completedAt: existing.completed_at,
    });
  }
  if (
    existing?.status === "sending" &&
    Date.now() - new Date(existing.updated_at).getTime() < 10 * 60 * 1000
  ) {
    return json(
      { error: "A privacy notification for this version is already sending." },
      409,
    );
  }
  if (!existing) {
    const { error: claimError } = await admin
      .from("privacy_policy_notifications")
      .insert({
        policy_version: version,
        status: "sending",
        triggered_by: caller.id,
      });
    if (claimError) {
      // Lost a race with a concurrent trigger; that run owns sending.
      return json(
        { error: "A privacy notification for this version is already sending." },
        409,
      );
    }
  } else {
    await admin
      .from("privacy_policy_notifications")
      .update({
        status: "sending",
        triggered_by: caller.id,
        updated_at: new Date().toISOString(),
      })
      .eq("policy_version", version);
  }

  // 4. Every auth user with an email, deduped.
  const recipients = new Map<string, string>(); // user_id -> email
  for (let page = 1; page <= 100; page++) {
    const { data: list, error: listError } = await admin.auth.admin
      .listUsers({ page, perPage: 200 });
    if (listError) return json({ error: listError.message }, 500);
    for (const user of list?.users ?? []) {
      const email = (user.email ?? "").trim().toLowerCase();
      if (email) recipients.set(user.id, email);
    }
    if (!list?.users?.length || list.users.length < 200) break;
  }

  // 5. Skip recipients already sent for this version (resume path).
  const { data: priorDeliveries, error: priorError } = await admin
    .from("privacy_policy_deliveries")
    .select("user_id, status")
    .eq("policy_version", version);
  if (priorError) return json({ error: priorError.message }, 500);
  const alreadySent = new Set(
    (priorDeliveries ?? [])
      .filter((d) => d.status === "sent")
      .map((d) => d.user_id),
  );

  const subject = `Vault Recall Privacy Policy updated (version ${version})`;
  const text = [
    "The Vault Recall Privacy Policy has been updated.",
    "",
    `Current version: ${version}`,
    `Read it here: ${APP_URL}`,
    "",
    "Cloud sync and AI feedback need your acceptance of the current",
    "policy. Your decks, notes, and test results stay on your device",
    "until you agree.",
  ].join("\n");
  const html = [
    "<p>The Vault Recall Privacy Policy has been updated.</p>",
    `<p>Current version: ${version}</p>`,
    `<p><a href="${APP_URL}">Read the Privacy Policy</a></p>`,
    "<p>Cloud sync and AI feedback need your acceptance of the current " +
      "policy. Your decks, notes, and test results stay on your device " +
      "until you agree.</p>",
  ].join("\n");

  let sent = alreadySent.size;
  let failed = 0;
  for (const [userId, email] of recipients) {
    if (alreadySent.has(userId)) continue;
    let errorText: string | null = null;
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ from: fromEmail, to: [email], subject, html, text }),
      });
      if (!res.ok) {
        errorText = (await res.text().catch(() => "")).slice(0, 300) ||
          `Resend HTTP ${res.status}`;
      }
    } catch (e) {
      errorText = e instanceof Error ? e.message : String(e);
    }
    const ok = errorText === null;
    if (ok) sent++;
    else failed++;
    await admin.from("privacy_policy_deliveries").upsert({
      policy_version: version,
      user_id: userId,
      email,
      status: ok ? "sent" : "failed",
      error: errorText,
      sent_at: ok ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    });
  }

  const status = failed === 0 ? "completed" : "partial";
  await admin
    .from("privacy_policy_notifications")
    .update({
      status,
      recipient_count: recipients.size,
      sent_count: sent,
      failed_count: failed,
      completed_at: status === "completed" ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq("policy_version", version);

  return json({
    alreadyNotified: false,
    policyVersion: version,
    status,
    recipientCount: recipients.size,
    sentCount: sent,
    failedCount: failed,
  });
});
