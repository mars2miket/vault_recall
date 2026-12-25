// Vault Recall — notify-privacy-policy Edge Function.
//
// Admin-only: caller must be signed in AND listed in
// public.reviewer_invite_admins (same admin gate as invite-reviewer).
// Emails only the account owner (earth2mike2010@gmail.com) that the Privacy Policy changed,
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

const CURRENT_POLICY_VERSION = "2026-12.5";
const APP_URL = "https://mars2miket.github.io/vault_recall/#/privacy-policy";

const POLICY_TEXT = "Privacy Policy\n\nLast updated: December 25, 2026 \u00b7 Version 2026-12.5\n\n1. Information We Collect and Store\n\nGuests. If you use Vault Recall without signing in, we do not collect or store your decks, notes, or test results. They stay only on your device.\n\nSigned-in users. If you sign in with an invited account, we store your account sign-in information (your email address and an account identifier) and the content you create: decks, notes, and test results. This data is stored in Supabase, our database provider, so it can sync across your devices. When AI feedback is generated for a signed-in quiz, the feedback text and its language are saved in Supabase with that test result so you can review it later and so we can check AI quality. Supabase also logs basic AI usage metadata, such as the time and endpoint, to enforce daily rate limits.\n\nTechnical logs. GitHub Pages, which hosts the website, and Supabase may keep standard server logs, such as IP address and browser type, as part of normal operation. We do not use them to identify or profile you.\n\n2. How We Use Your Information\n\nWe use your cloud-synced data to sync your content across your devices, to operate your account, to generate AI quiz feedback when that feature is used, and to review saved AI feedback for accuracy and quality. We do not use your data for marketing or profiling.\n\n3. AI Features, Google Gemini, Groq, and Cloudflare\n\nSigned-in users only. AI quiz feedback is available only to signed-in users via our server function. Guests do not have access to AI features, so guest content is never sent to Google, Groq, or Cloudflare.\n\nWhat is sent. When you complete a quiz with missed questions while signed in and online, the relevant quiz details\u2014the question prompt, your selected or skipped answer, and the correct answer\u2014are sent through our secure database to Google's Gemini API. Gemini's feedback, together with those quiz details, may then be sent to Groq so a second AI model can score whether the feedback is accurate and grounded. The quiz details, Gemini feedback, and Groq judge result may then be sent to Cloudflare Workers AI for an independent behind-the-scenes quality audit. The feedback and judge score are returned to your browser and saved in Supabase with the test result, including the feedback language. When you submit a deck for review while signed in, the deck's cards are sent to three independent AI providers (Google Gemini, Groq, and Cloudflare Workers AI): one reviews the deck and the other two score that review. A human makes the final decision.\n\nGoogle Gemini Free Tier. We currently use Google's free Gemini API tier. Under Google's terms for unpaid services, Google may use submitted content and responses to improve its products and may have human reviewers read them. Please DO NOT enter personal, confidential, or sensitive information into decks that may be used in quizzes.\n\nAccuracy. AI-generated feedback is optional and may be inaccurate, so please verify it.\n\n4. Data Sharing and Disclosure\n\nWe do not sell, rent, or trade your personal information or content. We share data only with:\n\nSupabase, our database, authentication, and serverless function provider, which stores cloud-synced data and processes AI requests to provide the service; and GitHub Pages, which hosts the website files.\n\nGoogle (Gemini API), Groq, and Cloudflare (Workers AI), only when signed-in users trigger AI quiz feedback or submit a deck for AI panel review, as described in Section 3.\n\nAuthorized auditors. People we grant auditor access may view decision records, including who reviewed or overrode a deck and why. Auditor searches, record views, and exports are logged.\n\nWe may also disclose information if required by law.\n\n5. Data Security\n\nAll connections to the cloud service use HTTPS. Cloud accounts are invite-only, and each account can access only its own data. This is enforced at the database level not just in the app. No system is perfectly secure, and we cannot guarantee absolute security.\n\n6. Data Retention and Your Control\n\nGuest data never leaves your device. You can erase it at any time by clearing your browser's storage.\n\nCloud data (decks, notes, test results including saved AI feedback, and usage logs) is deleted when you request account deletion. We will act on deletion requests within 30 days (automated backups may retain copies for up to 30 days before expiring).\n\nData sent to Google, Groq, or Cloudflare is governed by each provider's terms, and we cannot delete it from their systems.\n\nYou can ask us what data we hold about you or request that it be deleted at any time. You can export all your decks and notes anytime from Settings.\n\nYou can opt out of AI quiz feedback anytime in Settings.\n\n7. Children\n\nVault Recall is not directed at children under 13, and we do not knowingly collect their information.\n\n8. Changes to This Policy\n\nWe will update the \"Last updated\" date and version when this policy changes. If a change materially affects how your data is used, we will notify signed-in users and ask them to accept the updated policy before cloud sync or AI features continue.\n\nContact Us\n\nQuestions, or want your data deleted? Contact earth2mike2010@gmail.com.";
const POLICY_HTML = "<h1>Privacy Policy</h1>\n<p>Last updated: December 25, 2026 \u00b7 Version 2026-12.5</p>\n<h2>1. Information We Collect and Store</h2>\n<p>Guests. If you use Vault Recall without signing in, we do not collect or store your decks, notes, or test results. They stay only on your device.</p>\n<p>Signed-in users. If you sign in with an invited account, we store your account sign-in information (your email address and an account identifier) and the content you create: decks, notes, and test results. This data is stored in Supabase, our database provider, so it can sync across your devices. When AI feedback is generated for a signed-in quiz, the feedback text and its language are saved in Supabase with that test result so you can review it later and so we can check AI quality. Supabase also logs basic AI usage metadata, such as the time and endpoint, to enforce daily rate limits.</p>\n<p>Technical logs. GitHub Pages, which hosts the website, and Supabase may keep standard server logs, such as IP address and browser type, as part of normal operation. We do not use them to identify or profile you.</p>\n<h2>2. How We Use Your Information</h2>\n<p>We use your cloud-synced data to sync your content across your devices, to operate your account, to generate AI quiz feedback when that feature is used, and to review saved AI feedback for accuracy and quality. We do not use your data for marketing or profiling.</p>\n<h2>3. AI Features, Google Gemini, Groq, and Cloudflare</h2>\n<p>Signed-in users only. AI quiz feedback is available only to signed-in users via our server function. Guests do not have access to AI features, so guest content is never sent to Google, Groq, or Cloudflare.</p>\n<p>What is sent. When you complete a quiz with missed questions while signed in and online, the relevant quiz details\u2014the question prompt, your selected or skipped answer, and the correct answer\u2014are sent through our secure database to Google's Gemini API. Gemini's feedback, together with those quiz details, may then be sent to Groq so a second AI model can score whether the feedback is accurate and grounded. The quiz details, Gemini feedback, and Groq judge result may then be sent to Cloudflare Workers AI for an independent behind-the-scenes quality audit. The feedback and judge score are returned to your browser and saved in Supabase with the test result, including the feedback language. When you submit a deck for review while signed in, the deck's cards are sent to three independent AI providers (Google Gemini, Groq, and Cloudflare Workers AI): one reviews the deck and the other two score that review. A human makes the final decision.</p>\n<p>Google Gemini Free Tier. We currently use Google's free Gemini API tier. Under Google's terms for unpaid services, Google may use submitted content and responses to improve its products and may have human reviewers read them. Please DO NOT enter personal, confidential, or sensitive information into decks that may be used in quizzes.</p>\n<p>Accuracy. AI-generated feedback is optional and may be inaccurate, so please verify it.</p>\n<h2>4. Data Sharing and Disclosure</h2>\n<p>We do not sell, rent, or trade your personal information or content. We share data only with:</p>\n<p>Supabase, our database, authentication, and serverless function provider, which stores cloud-synced data and processes AI requests to provide the service; and GitHub Pages, which hosts the website files.</p>\n<p>Google (Gemini API), Groq, and Cloudflare (Workers AI), only when signed-in users trigger AI quiz feedback or submit a deck for AI panel review, as described in Section 3.</p>\n<p>Authorized auditors. People we grant auditor access may view decision records, including who reviewed or overrode a deck and why. Auditor searches, record views, and exports are logged.\n\nWe may also disclose information if required by law.</p>\n<h2>5. Data Security</h2>\n<p>All connections to the cloud service use HTTPS. Cloud accounts are invite-only, and each account can access only its own data. This is enforced at the database level not just in the app. No system is perfectly secure, and we cannot guarantee absolute security.</p>\n<h2>6. Data Retention and Your Control</h2>\n<p>Guest data never leaves your device. You can erase it at any time by clearing your browser's storage.</p>\n<p>Cloud data (decks, notes, test results including saved AI feedback, and usage logs) is deleted when you request account deletion. We will act on deletion requests within 30 days (automated backups may retain copies for up to 30 days before expiring).</p>\n<p>Data sent to Google, Groq, or Cloudflare is governed by each provider's terms, and we cannot delete it from their systems.</p>\n<p>You can ask us what data we hold about you or request that it be deleted at any time. You can export all your decks and notes anytime from Settings.</p>\n<p>You can opt out of AI quiz feedback anytime in Settings.</p>\n<h2>7. Children</h2>\n<p>Vault Recall is not directed at children under 13, and we do not knowingly collect their information.</p>\n<h2>8. Changes to This Policy</h2>\n<p>We will update the \"Last updated\" date and version when this policy changes. If a change materially affects how your data is used, we will notify signed-in users and ask them to accept the updated policy before cloud sync or AI features continue.</p>\n<h2>Contact Us</h2>\n<p>Questions, or want your data deleted? Contact earth2mike2010@gmail.com.</p>";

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

  // 4. Owner only. Resend is unverified and can send only to the
  // account owner; never email any other address from here.
  const OWNER_EMAIL = "earth2mike2010@gmail.com";
  const recipients = new Map<string, string>();
  for (let page = 1; page <= 100; page++) {
    const { data: list, error: listError } = await admin.auth.admin
      .listUsers({ page, perPage: 200 });
    if (listError) return json({ error: listError.message }, 500);
    for (const user of list?.users ?? []) {
      const email = (user.email ?? "").trim().toLowerCase();
      if (email === OWNER_EMAIL) recipients.set(user.id, email);
    }
    if (!list?.users?.length || list.users.length < 200) break;
  }
  if (!recipients.size) {
    return json({ error: "Owner account not found; no email sent." }, 500);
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
    `Read it online: ${APP_URL}`,
    "",
    "Cloud sync and AI feedback need your acceptance of the current",
    "policy. Your decks, notes, and test results stay on your device",
    "until you agree.",
    "",
    "----- Full Privacy Policy -----",
    "",
    POLICY_TEXT,
  ].join("\n");
  const html = [
    "<p>The Vault Recall Privacy Policy has been updated.</p>",
    `<p>Current version: ${version}</p>`,
    `<p><a href="${APP_URL}">Read the Privacy Policy</a></p>`,
    "<p>Cloud sync and AI feedback need your acceptance of the current " +
      "policy. Your decks, notes, and test results stay on your device " +
      "until you agree.</p>",
    "<hr>",
    POLICY_HTML,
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
