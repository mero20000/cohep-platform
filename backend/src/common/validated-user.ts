/**
 * Marks the object AuthService.validateUser returns (the JWT strategy's `req.user`) so services can
 * reuse the row it just loaded instead of querying the same user again in the same request.
 *
 * The value is a frozen snapshot taken inside validateUser. Readers use the snapshot, never the
 * top-level fields, so a copy such as `{ ...req.user, roles: [...] }` cannot pass off other roles,
 * school or metadata as validated. Objects without the marker (hand-built actors, `{ id }`, the demo
 * guest) keep going through the database.
 */
export const VALIDATED_USER = Symbol('validatedUser');

export interface ValidatedUserSnapshot {
  readonly id: string;
  readonly schoolId: string | null;
  readonly roles: readonly string[];
  readonly metadata: unknown;
}

export function makeValidatedUserSnapshot(row: {
  id: string;
  schoolId: string | null;
  roles: string[];
  metadata: unknown;
}): ValidatedUserSnapshot {
  return Object.freeze({
    id: row.id,
    schoolId: row.schoolId ?? null,
    roles: Object.freeze([...row.roles]),
    metadata: row.metadata,
  });
}

/**
 * The snapshot validateUser attached to `user`, or undefined when it did not come from validateUser
 * (or was copied with a different id).
 */
export function getValidatedUser(user: unknown): ValidatedUserSnapshot | undefined {
  if (!user || typeof user !== 'object') return undefined;
  const snap = (user as any)[VALIDATED_USER];
  if (!snap || typeof snap !== 'object' || !Object.isFrozen(snap)) return undefined;
  if (snap.id !== (user as any).id) return undefined;
  return snap as ValidatedUserSnapshot;
}
