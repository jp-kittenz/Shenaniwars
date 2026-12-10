/**
 * Air-to-air lock-on (player jets and anti-aircraft vehicles).
 *
 * An enemy aircraft inside the frontal cone (LOCK_CONE around the boresight / turret aim) is detected: the LOCK ZONE
 * ring appears around the boresight, then shrinks onto the target over LOCK_TIME while it stays in the cone. Once the
 * ring has closed the target is LOCKED and a missile can be sent.
 */
export const LOCK_CONE = 0.5;
export const LOCK_TIME = 2.2;
/** Lock progress 0..1 from the time held. */
export function lockProgress(t: number): number { return t <= 0 ? 0 : t >= LOCK_TIME ? 1 : t / LOCK_TIME; }
