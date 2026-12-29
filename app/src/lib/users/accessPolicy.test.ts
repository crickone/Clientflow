// Run: npm test -- src/lib/users/accessPolicy.test.ts
//
// Verifies the multi-business staff identity access policy:
//  1. Single-business admin can directly manage single-business staff.
//  2. Non-platform admin cannot manage a platform admin.
//  3. Platform admin can directly manage a multi-business staff member.
//  4. Multi-business owner (admin in ALL of target's active businesses) can
//     directly manage that staff member's password/email.
//  5. Admin of only one business CANNOT directly manage a staff member who
//     also belongs to another business they don't administer.
//  6. Inactive memberships in another business do NOT block management.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { canDirectlyManageIdentity, sharedIdentityError } = requireLocal("./accessPolicy") as typeof import("./accessPolicy");

  const slugs = ["policy-test-a", "policy-test-b", "policy-test-c"];
  const emails = [
    "policy-platform@local.test",
    "policy-owner-ab@local.test",
    "policy-admin-a@local.test",
    "policy-staff-a@local.test",
    "policy-staff-ab@local.test",
    "policy-staff-abc@local.test",
  ];

  function wipe() {
    const ph = emails.map(() => "?").join(",");
    controlSqlite
      .prepare(`DELETE FROM memberships WHERE user_id IN (SELECT id FROM users WHERE email IN (${ph}))`)
      .run(...emails);
    controlSqlite.prepare(`DELETE FROM users WHERE email IN (${ph})`).run(...emails);
    for (const s of slugs) {
      controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(s);
    }
  }
  wipe();

  const [tA, tB, tC] = slugs.map(
    (s) =>
      (
        controlSqlite
          .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
          .get(s, s, `tenants/${s}/${s}.db`) as { id: number }
      ).id,
  );

  const insertUser = (email: string, isPlatformAdmin = false): number =>
    (
      controlSqlite
        .prepare(
          "INSERT INTO users (email, password_hash, role, is_active, is_platform_admin) VALUES (?, 'x', 'admin', 1, ?) RETURNING id",
        )
        .get(email, isPlatformAdmin ? 1 : 0) as { id: number }
    ).id;

  const addMem = (userId: number, tenantId: number, role: "admin" | "staff", isActive = true) => {
    controlSqlite
      .prepare("INSERT INTO memberships (user_id, tenant_id, role, is_active) VALUES (?, ?, ?, ?)")
      .run(userId, tenantId, role, isActive ? 1 : 0);
  };

  try {
    const platformAdmin = insertUser("policy-platform@local.test", true);
    const ownerAB = insertUser("policy-owner-ab@local.test");
    const adminA = insertUser("policy-admin-a@local.test");
    const staffA = insertUser("policy-staff-a@local.test");
    const staffAB = insertUser("policy-staff-ab@local.test");
    const staffABC = insertUser("policy-staff-abc@local.test");

    addMem(platformAdmin, tA, "admin");
    addMem(ownerAB, tA, "admin");
    addMem(ownerAB, tB, "admin");
    addMem(adminA, tA, "admin");
    addMem(staffA, tA, "staff");
    addMem(staffAB, tA, "staff");
    addMem(staffAB, tB, "staff");
    addMem(staffABC, tA, "staff");
    addMem(staffABC, tB, "staff");
    addMem(staffABC, tC, "staff");

    // 1. Single-business admin -> single-business staff: allowed
    assert.equal(
      canDirectlyManageIdentity({
        actingUserId: adminA,
        actingIsPlatformAdmin: false,
        tenantId: tA,
        targetUserId: staffA,
      }),
      true,
    );

    // 2. Business admin cannot directly manage a platform admin
    assert.ok(
      sharedIdentityError({
        actingUserId: adminA,
        actingIsPlatformAdmin: false,
        tenantId: tA,
        targetUserId: platformAdmin,
      }) !== null,
    );

    // 3. Platform admin CAN directly manage a multi-business staff member
    assert.equal(
      canDirectlyManageIdentity({
        actingUserId: platformAdmin,
        actingIsPlatformAdmin: true,
        tenantId: tA,
        targetUserId: staffABC,
      }),
      true,
    );

    // 4. Multi-business owner (admin in A & B) CAN directly manage staff in A & B
    assert.equal(
      canDirectlyManageIdentity({
        actingUserId: ownerAB,
        actingIsPlatformAdmin: false,
        tenantId: tA,
        targetUserId: staffAB,
      }),
      true,
    );

    // 5. Multi-business owner (admin in A & B) CANNOT directly manage staff who is ALSO in C
    const blockedC = sharedIdentityError({
      actingUserId: ownerAB,
      actingIsPlatformAdmin: false,
      tenantId: tA,
      targetUserId: staffABC,
    });
    assert.ok(blockedC && blockedC.includes("reset link"));

    // 5b. Single-business admin in A CANNOT directly manage staff in A & B
    assert.equal(
      canDirectlyManageIdentity({
        actingUserId: adminA,
        actingIsPlatformAdmin: false,
        tenantId: tA,
        targetUserId: staffAB,
      }),
      false,
    );

    // 6. Deactivating staffAB's membership in B lets adminA manage them in A
    controlSqlite
      .prepare("UPDATE memberships SET is_active = 0 WHERE user_id = ? AND tenant_id = ?")
      .run(staffAB, tB);
    assert.equal(
      canDirectlyManageIdentity({
        actingUserId: adminA,
        actingIsPlatformAdmin: false,
        tenantId: tA,
        targetUserId: staffAB,
      }),
      true,
    );

    console.log("users/accessPolicy.test.ts: all assertions passed");
  } finally {
    wipe();
  }
})();
