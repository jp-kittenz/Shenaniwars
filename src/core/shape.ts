// One shape for all objects of a class, for the whole match.
//
// The compiler works out where each field of an object lies and what it holds ("a whole number", "a fraction", "an object"),
// and builds code on that. The first soldier whose `health` became 71.5 made every soldier another shape, and all the code
// that had ever touched one, hundreds of functions, was thrown away and built again in the middle of the battle. So the first
// object of a class is shown once what its fields will come to hold, before any code is built on it.

/** Classes seen. */
const seen = new WeakSet<object>();

/**
 * Called last in a constructor.
 * @param moving  fields that start as whole numbers, or empty, and hold fractions later (their values stay as they are)
 * @param late  fields that are only set in the course of the match: there from the start, undefined, as they read before
 * @param kind  what stands for the class, for plain records
 */
export function settle(o: object, moving: readonly string[], late?: readonly string[], kind: object = Object.getPrototypeOf(o)): void {
  const x = o as any;
  if (late) for (let i = 0; i < late.length; i++) if (x[late[i]] === undefined) x[late[i]] = undefined;
  if (!seen.has(kind)) {
    seen.add(kind);
    for (let i = 0; i < moving.length; i++) { const k = moving[i], v = x[k]; x[k] = 0.5; x[k] = v; }
  }
}
