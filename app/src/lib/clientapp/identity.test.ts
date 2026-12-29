// Run: npm test -- src/lib/clientapp/identity.test.ts
//
// Seam tests for the unified Client Identity module:
//  1. Custom-domain tenant check refuses cross-tenant login WITHOUT mutating lastLoginAt.
//  2. Orphaned credential (deleted client row) refuses login + reset AND auto-purges credential.
//  3. Self-service password reset refuses disabled logins (burning token); staff re-invite
//     explicitly reactivates and logs activity.
//  4. Bulk invite & staff invite roll back freshly minted credentials when email delivery fails.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { authDb, controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { activityLog, clientCredentials, clientSessions, clients } = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const {
    authenticateClient,
    bulkInviteClients,
    completeClientPasswordReset,
    consumeClientSwitchHandoff,
    createClientResetToken,
    createClientSwitchHandoff,
    createStaffClientResetLink,
    enableClientLogin,
    getClientLogin,
    inviteOrSendResetLink,
    listLinkedClientAccounts,
    resetClientPassword,
    setClientLoginActive,
    updateClientLoginEmail,
    verifyClientResetToken,
  } = requireLocal("./identity") as typeof import("./identity");

  const slugs = ["identity-seam-a", "identity-seam-b"];
  const emails = [
    "seam-member@local.test",
    "seam-orphan@local.test",
    "seam-disabled@local.test",
    "seam-bulk-ok@local.test",
    "seam-bulk-fail@local.test",
    "seam-multi@local.test",
    "seam-isolated@local.test",
  ];
  const cleanup = () => {
    for (const e of emails) {
      const creds = authDb.select({ id: clientCredentials.id }).from(clientCredentials).where(eq(clientCredentials.email, e)).all();
      for (const c of creds) {
        authDb.delete(clientSessions).where(eq(clientSessions.credentialId, c.id)).run();
      }
      controlSqlite.prepare("DELETE FROM client_credentials WHERE email = ?").run(e);
    }
    for (const s of slugs) {
      controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(s);
      try {
        fs.rmSync(path.join(process.cwd(), "data", "tenants", s), { recursive: true, force: true });
      } catch {
        // best effort
      }
    }
  };
  cleanup();

  const [ta, tb] = slugs.map(
    (s) =>
      (
        controlSqlite
          .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
          .get(s, s, `tenants/${s}/${s}.db`) as { id: number }
      ).id,
  );

  try {
    const tdbA = getTenantDbById(ta);
    getTenantDbById(tb);

    // 1. Custom-domain tenant check refuses cross-tenant login WITHOUT mutating lastLoginAt
    const m1 = tdbA
      .insert(clients)
      .values({ firstName: "Jane", lastName: "Doe", phone: "0851000001", email: "seam-member@local.test" })
      .returning({ id: clients.id })
      .get();
    runWithTenant(ta, () => {
      assert.equal(enableClientLogin(m1.id, "seam-member@local.test", "secret123").ok, true);
    });
    assert.equal(getClientLogin(m1.id, ta)?.lastLoginAt, null);

    const wrongHost = authenticateClient({
      email: "seam-member@local.test",
      password: "secret123",
      hostTenantId: tb,
    });
    assert.deepEqual(wrongHost, { ok: false, reason: "wrong_tenant" });
    assert.equal(
      getClientLogin(m1.id, ta)?.lastLoginAt,
      null,
      "wrong-tenant rejection must NOT stamp lastLoginAt",
    );

    const rightHost = authenticateClient({
      email: "seam-member@local.test",
      password: "secret123",
      hostTenantId: ta,
    });
    assert.equal(rightHost.ok, true);
    assert.ok(getClientLogin(m1.id, ta)?.lastLoginAt !== null, "valid login stamps lastLoginAt");

    // 2. Orphaned credential refuses login AND verify/complete reset, auto-purging credential
    const orphanClient = tdbA
      .insert(clients)
      .values({ firstName: "Ghost", lastName: "Member", phone: "0851000002", email: "seam-orphan@local.test" })
      .returning({ id: clients.id })
      .get();
    runWithTenant(ta, () => {
      assert.equal(enableClientLogin(orphanClient.id, "seam-orphan@local.test", "ghostpass1").ok, true);
    });
    const orphanLogin = getClientLogin(orphanClient.id, ta)!;
    const orphanTok = createClientResetToken(orphanLogin.id);
    tdbA.delete(clients).where(eq(clients.id, orphanClient.id)).run();

    assert.deepEqual(verifyClientResetToken(orphanTok), { status: "invalid" });
    assert.equal(getClientLogin(orphanClient.id, ta), null, "verifyClientResetToken auto-purges orphaned credential");

    // Re-create orphan credential to test authenticateClient orphan purge too
    runWithTenant(ta, () => {
      assert.equal(enableClientLogin(orphanClient.id, "seam-orphan@local.test", "ghostpass1").ok, true);
    });
    const orphanAuth = authenticateClient({ email: "seam-orphan@local.test", password: "ghostpass1" });
    assert.deepEqual(orphanAuth, { ok: false, reason: "orphaned" });
    assert.equal(getClientLogin(orphanClient.id, ta), null, "authenticateClient auto-purges orphaned credential");

    // 3. Disabled login: self-service reset refuses + burns token; staff re-invite reactivates + logs
    const disClient = tdbA
      .insert(clients)
      .values({ firstName: "Disabled", lastName: "User", phone: "0851000003", email: "seam-disabled@local.test" })
      .returning({ id: clients.id })
      .get();
    runWithTenant(ta, () => {
      assert.equal(enableClientLogin(disClient.id, "seam-disabled@local.test", "oldpass123").ok, true);
    });
    const disCredId = getClientLogin(disClient.id, ta)!.id;
    const pendingTok = createClientResetToken(disCredId);
    setClientLoginActive(disClient.id, false, ta);

    assert.deepEqual(verifyClientResetToken(pendingTok), { status: "invalid" });
    const refusedReset = completeClientPasswordReset(pendingTok, "newpass123");
    assert.equal(refusedReset.ok, false);
    assert.equal(getClientLogin(disClient.id, ta)?.isActive, false, "self-service reset never reactivates disabled login");

    const sentEmails: Array<{ to: string; subject: string }> = [];
    const okMail = {
      isReady: () => true,
      send: async (_tid: number, msg: { to: string; subject: string; html: string; fromName: string }) => {
        sentEmails.push({ to: msg.to, subject: msg.subject });
        return { ok: true as const, id: "mock_1" };
      },
    };
    const staffReinvite = await inviteOrSendResetLink({
      tenantId: ta,
      clientId: disClient.id,
      mail: okMail,
    });
    assert.equal(staffReinvite.ok, true);
    assert.equal(staffReinvite.reactivated, true);
    assert.equal(getClientLogin(disClient.id, ta)?.isActive, true, "staff re-invite explicitly reactivates");
    assert.equal(sentEmails.length, 1);
    const logs = tdbA.select().from(activityLog).where(eq(activityLog.type, "client.app_invite")).all();
    assert.ok(logs.some((l) => l.message.includes("reactivated")), "reactivation is recorded in activity log");

    // 4. Bulk invite rolls back newly minted credentials when email delivery fails
    const bulkOk = tdbA
      .insert(clients)
      .values({ firstName: "BulkOk", lastName: "Member", phone: "0851000004", email: "seam-bulk-ok@local.test" })
      .returning({ id: clients.id })
      .get();
    const bulkFail = tdbA
      .insert(clients)
      .values({ firstName: "BulkFail", lastName: "Member", phone: "0851000005", email: "seam-bulk-fail@local.test" })
      .returning({ id: clients.id })
      .get();

    const partialMail = {
      isReady: () => true,
      send: async (_tid: number, msg: { to: string; subject: string; html: string; fromName: string }) => {
        if (msg.to === "seam-bulk-fail@local.test") {
          return { ok: false as const, error: "SMTP down" };
        }
        return { ok: true as const, id: "mock_ok" };
      },
    };
    const bulkRes = await bulkInviteClients({
      tenantId: ta,
      clientIds: [bulkOk.id, bulkFail.id],
      mail: partialMail,
    });
    assert.deepEqual(bulkRes, { ok: true, sent: 1, skipped: 1 });
    assert.ok(getClientLogin(bulkOk.id, ta) !== null, "emailed member keeps credential");
    assert.equal(
      getClientLogin(bulkFail.id, ta),
      null,
      "failed email delivery rolls back freshly minted credential",
    );

    // 5. Multi-business login: one email invited to a second business links their
    //    existing password automatically & appears in listLinkedClientAccounts.
    const tdbB = getTenantDbById(tb);
    const multiA = tdbA
      .insert(clients)
      .values({ firstName: "Chris", lastName: "Multi", phone: "0851000010", email: "seam-multi@local.test" })
      .returning({ id: clients.id })
      .get();
    const multiB = tdbB
      .insert(clients)
      .values({ firstName: "Chris", lastName: "Multi", phone: "0851000010", email: "seam-multi@local.test" })
      .returning({ id: clients.id })
      .get();
    const dupSameTenant = tdbA
      .insert(clients)
      .values({ firstName: "Other", lastName: "Person", phone: "0851000011", email: "seam-multi@local.test" })
      .returning({ id: clients.id })
      .get();

    runWithTenant(ta, () => {
      assert.equal(enableClientLogin(multiA.id, "seam-multi@local.test", "sharedpass1").ok, true);
      // Two distinct people in the SAME tenant still cannot collide on one email
      const sameTenantCollision = enableClientLogin(dupSameTenant.id, "seam-multi@local.test", "otherpass1");
      assert.equal(sameTenantCollision.ok, false, "same-tenant email collision must still be rejected");
    });

    const linkedEmails: Array<{ to: string; subject: string }> = [];
    const linkInviteRes = await inviteOrSendResetLink({
      tenantId: tb,
      clientId: multiB.id,
      mail: {
        isReady: () => true,
        send: async (_tid, msg) => {
          linkedEmails.push({ to: msg.to, subject: msg.subject });
          return { ok: true as const, id: "mock_linked" };
        },
      },
    });
    assert.equal(linkInviteRes.ok, true, "second business can invite same email");
    assert.equal(linkInviteRes.linkedExisting, true, "automatically links existing verified password");
    assert.equal(linkedEmails.length, 1);
    assert.ok(linkedEmails[0].subject.includes("added to your app"), "sends linked welcome email");

    const loginMultiA = authenticateClient({ email: "seam-multi@local.test", password: "sharedpass1", hostTenantId: ta });
    assert.equal(loginMultiA.ok, true);
    const loginMultiB = authenticateClient({ email: "seam-multi@local.test", password: "sharedpass1", hostTenantId: tb });
    assert.equal(loginMultiB.ok, true, "same password unlocks second business immediately");

    if (loginMultiA.ok) {
      const linkedList = listLinkedClientAccounts(loginMultiA.session, null);
      assert.equal(linkedList.length, 2, "switcher lists both linked businesses");
      assert.ok(linkedList.some((a) => a.tenantId === ta && a.isCurrent));
      assert.ok(linkedList.some((a) => a.tenantId === tb && !a.isCurrent));
      assert.equal(
        listLinkedClientAccounts(loginMultiA.session, ta).length,
        2,
        "switcher also works from custom domains via single-use handoff",
      );

      // Single-use cross-domain handoff: valid once, rejects replay & wrong custom host
      const targetB = linkedList.find((a) => a.tenantId === tb)!;
      const wrongHostTok = createClientSwitchHandoff({
        credentialId: targetB.credentialId,
        tenantId: targetB.tenantId,
        clientId: targetB.clientId,
      });
      assert.deepEqual(
        consumeClientSwitchHandoff(wrongHostTok, ta),
        { ok: false, reason: "wrong_tenant" },
        "handoff rejects mismatched custom domain host",
      );
      assert.deepEqual(
        consumeClientSwitchHandoff(wrongHostTok, tb),
        { ok: false, reason: "invalid" },
        "failed handoff token is burned immediately (single-use)",
      );

      const goodTok = createClientSwitchHandoff({
        credentialId: targetB.credentialId,
        tenantId: targetB.tenantId,
        clientId: targetB.clientId,
      });
      const consumed = consumeClientSwitchHandoff(goodTok, null);
      assert.equal(consumed.ok, true, "valid handoff token authenticates target business");
      if (consumed.ok) {
        assert.equal(consumed.session.tenantId, tb);
        assert.equal(consumed.session.clientId, multiB.id);
      }
      assert.deepEqual(
        consumeClientSwitchHandoff(goodTok, null),
        { ok: false, reason: "invalid" },
        "replaying a consumed handoff token is rejected",
      );
    }

    // 6. Security boundary: staff at business B manually setting a DIFFERENT password
    //    must NEVER bridge into business A's switcher list.
    const isoA = tdbA
      .insert(clients)
      .values({ firstName: "Iso", lastName: "User", phone: "0851000012", email: "seam-isolated@local.test" })
      .returning({ id: clients.id })
      .get();
    const isoB = tdbB
      .insert(clients)
      .values({ firstName: "Iso", lastName: "User", phone: "0851000012", email: "seam-isolated@local.test" })
      .returning({ id: clients.id })
      .get();
    runWithTenant(ta, () => {
      assert.equal(enableClientLogin(isoA.id, "seam-isolated@local.test", "victimRealPass").ok, true);
    });
    runWithTenant(tb, () => {
      assert.equal(enableClientLogin(isoB.id, "seam-isolated@local.test", "attackerStaffPass").ok, true);
    });
    const attackerLogin = authenticateClient({ email: "seam-isolated@local.test", password: "attackerStaffPass" });
    assert.equal(attackerLogin.ok, true);
    if (attackerLogin.ok) {
      assert.equal(attackerLogin.session.tenantId, tb);
      const visibleToAttacker = listLinkedClientAccounts(attackerLogin.session, null);
      assert.equal(visibleToAttacker.length, 1, "mismatched password hash must NOT reveal business A");
      assert.equal(visibleToAttacker[0].tenantId, tb);
    }

    // Self-service password reset via email token syncs both businesses back together
    const resetTok = createClientResetToken(getClientLogin(isoA.id, ta)!.id);
    const resetOk = completeClientPasswordReset(resetTok, "unifiedNewPass1");
    assert.equal(resetOk.ok, true);
    if (resetOk.ok) {
      const syncedList = listLinkedClientAccounts(resetOk.session, null);
      assert.equal(syncedList.length, 2, "verified email password reset links both businesses");
    }

    // 7. Staff manual password reset guarantees:
    //    - Refuses (never silently returns ok) when the member has no credential yet
    //    - Reactivates a disabled login so the new password immediately works
    //    - Syncs across other businesses ONLY when explicitly in allowedSyncTenantIds
    const noCredClient = tdbA
      .insert(clients)
      .values({ firstName: "No", lastName: "Cred", phone: "0851000013", email: "seam-nocred@local.test" })
      .returning({ id: clients.id })
      .get();
    const missingReset = resetClientPassword(noCredClient.id, "somepass1", { tenantId: ta });
    assert.equal(missingReset.ok, false, "resetClientPassword must fail loudly when no login exists");

    // Disabled login -> staff sets password -> automatically reactivated and authenticates
    setClientLoginActive(m1.id, false, ta);
    const reactivatedReset = resetClientPassword(m1.id, "brandnew99", { tenantId: ta });
    assert.equal(reactivatedReset.ok, true);
    if (reactivatedReset.ok) {
      assert.equal(reactivatedReset.reactivated, true, "reports that disabled login was re-enabled");
    }
    assert.equal(
      authenticateClient({ email: "seam-member@local.test", password: "brandnew99", hostTenantId: ta }).ok,
      true,
      "password set by staff signs in immediately even if login was disabled",
    );

    // Multi-business owner syncing both businesses vs isolated admin NOT touching business B
    const ownerSync = resetClientPassword(multiA.id, "ownerSyncPass1", {
      tenantId: ta,
      allowedSyncTenantIds: [ta, tb],
    });
    assert.equal(ownerSync.ok, true);
    if (ownerSync.ok) {
      assert.equal(ownerSync.syncedTenantCount, 2);
      assert.equal(ownerSync.hasUnlinkedOtherBusinesses, false);
    }
    const syncedLoginB = authenticateClient({ email: "seam-multi@local.test", password: "ownerSyncPass1", hostTenantId: tb });
    assert.equal(syncedLoginB.ok, true, "owner-synced password unlocks business B immediately");
    if (syncedLoginB.ok) {
      assert.equal(listLinkedClientAccounts(syncedLoginB.session, null).length, 2, "switcher stays paired");
    }

    const singleAdminReset = resetClientPassword(multiA.id, "onlyTenantAPass", {
      tenantId: ta,
      allowedSyncTenantIds: [ta],
    });
    assert.equal(singleAdminReset.ok, true);
    if (singleAdminReset.ok) {
      assert.equal(singleAdminReset.syncedTenantCount, 1);
      assert.equal(singleAdminReset.hasUnlinkedOtherBusinesses, true);
    }
    assert.equal(
      authenticateClient({ email: "seam-multi@local.test", password: "onlyTenantAPass", hostTenantId: tb }).ok,
      false,
      "single-tenant admin must NOT alter business B's password",
    );

    // 8. Direct staff reset link & login email update
    const linkRes = await createStaffClientResetLink({ tenantId: ta, clientId: m1.id });
    assert.equal(linkRes.ok, true);
    if (linkRes.ok) {
      const tokParam = new URL(linkRes.url).searchParams.get("token")!;
      assert.equal(verifyClientResetToken(tokParam).status, "valid");
    }
    const emailUpd = updateClientLoginEmail(m1.id, "seam-member@local.test", ta);
    assert.equal(emailUpd.ok, true);
    const emailCollide = updateClientLoginEmail(m1.id, "seam-multi@local.test", ta);
    assert.equal(emailCollide.ok, false, "cannot change login email to an email taken in the same tenant");

    console.log("clientapp/identity.test.ts: all assertions passed");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
