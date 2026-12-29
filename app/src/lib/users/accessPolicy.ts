import "server-only";

import { and, eq, ne } from "drizzle-orm";

import { authDb } from "@/lib/db/control";
import { memberships, tenants, users } from "@/lib/db/schema";

export interface ManageIdentityInput {
  actingUserId: number;
  actingIsPlatformAdmin: boolean;
  tenantId: number;
  targetUserId: number;
}

/**
 * Determine whether an acting admin in `tenantId` may directly edit the
 * identity-level login (password or sign-in email) of `targetUserId`.
 *
 * Security rule:
 *  - A non-platform admin may never edit a platform admin's login.
 *  - A platform admin may manage any non-platform-admin staff member across
 *    tenants.
 *  - A business admin may manage a member who belongs ONLY to `tenantId`, OR
 *    a member who belongs to multiple active businesses ONLY when the acting
 *    admin ALSO holds an active `admin` membership in EVERY one of those
 *    other active businesses (e.g. an owner running both a gym and a clinic).
 *  - If the target belongs to any active business that the acting admin does
 *    NOT administer, direct password/email changes are refused so one tenant
 *    can never take over an account in an unrelated business. (In that case,
 *    the admin can still trigger an emailed self-service reset link.)
 */
export function sharedIdentityError(input: ManageIdentityInput): string | null {
  const { actingUserId, actingIsPlatformAdmin, tenantId, targetUserId } = input;

  const target = authDb
    .select({ id: users.id, isPlatformAdmin: users.isPlatformAdmin })
    .from(users)
    .where(eq(users.id, targetUserId))
    .get();
  if (!target) return "Not a member of this business.";

  if (target.isPlatformAdmin && !actingIsPlatformAdmin) {
    return "This account is managed by the platform. Ask them to use Forgot password.";
  }
  if (target.isPlatformAdmin && actingIsPlatformAdmin && target.id !== actingUserId) {
    return "This account is managed by the platform. Ask them to use Forgot password.";
  }

  // Platform admins already have full platform authority over non-platform users.
  if (actingIsPlatformAdmin) return null;

  const otherActiveTenants = authDb
    .select({ tenantId: memberships.tenantId })
    .from(memberships)
    .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
    .where(
      and(
        eq(memberships.userId, targetUserId),
        ne(memberships.tenantId, tenantId),
        eq(memberships.isActive, true),
        eq(tenants.isActive, true),
      ),
    )
    .all();

  if (otherActiveTenants.length === 0) return null;

  const actorAdminTenants = new Set(
    authDb
      .select({ tenantId: memberships.tenantId })
      .from(memberships)
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .where(
        and(
          eq(memberships.userId, actingUserId),
          eq(memberships.role, "admin"),
          eq(memberships.isActive, true),
          eq(tenants.isActive, true),
        ),
      )
      .all()
      .map((r) => r.tenantId),
  );

  const managesAllOtherTenants = otherActiveTenants.every((t) => actorAdminTenants.has(t.tenantId));
  if (managesAllOtherTenants) return null;

  return "This person also belongs to another business you don't manage, so only they can change their own login. Send them a password reset link instead.";
}

export function canDirectlyManageIdentity(input: ManageIdentityInput): boolean {
  return sharedIdentityError(input) === null;
}
