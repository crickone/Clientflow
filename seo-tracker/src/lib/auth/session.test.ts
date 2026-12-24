import assert from "node:assert/strict";
import { signSessionToken, verifyAdminPassword, verifySessionToken } from "./session";

async function run() {
  const now = 1_760_000_000_000;
  const secret = "super-secret-signing-key";

  const token = await signSessionToken(now, secret);
  assert.equal(await verifySessionToken(token, now + 1000, secret), true);

  // Tampered payload rejected
  const parts = token.split(".");
  const tampered = `${parts[0]}.${Number(parts[1]) + 1000}.${parts[2]}`;
  assert.equal(await verifySessionToken(tampered, now + 1000, secret), false);

  // Wrong secret rejected
  assert.equal(await verifySessionToken(token, now + 1000, "wrong-secret"), false);

  // Expired token rejected (15 days later)
  const fifteenDaysLater = now + 15 * 24 * 60 * 60 * 1000;
  assert.equal(await verifySessionToken(token, fifteenDaysLater, secret), false);

  // Password check
  const prev = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD = "agency-password-123";
  try {
    assert.equal(await verifyAdminPassword("agency-password-123"), true);
    assert.equal(await verifyAdminPassword("wrong-password"), false);
  } finally {
    if (prev === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prev;
  }

  console.log("session.test.ts passed");
}

run();
