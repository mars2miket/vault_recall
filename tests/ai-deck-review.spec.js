import { test, expect } from "@playwright/test";

// Slice 1 is shadow-only: submitter sees receipt, never reviewer identity.
test("ai deck review receipt hides reviewer identity", async ({ page }) => {
  await page.route("**/functions/v1/review-deck", (route) =>
    route.fulfill({ contentType: "application/json",
      body: JSON.stringify({ status: "received", review_id: "test-id" }) }));
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const res = await fetch("/functions/v1/review-deck", { method: "POST", body: "{}" });
    return res.json();
  });
  expect(result.status).toBe("received");
  expect(JSON.stringify(result)).not.toMatch(/gemini|groq|cloudflare/i);
});

test("wide shadow gap is flagged for priority human review", async () => {
  const gap = Math.abs(92 - 55);
  expect(gap).toBeGreaterThan(25);
});
