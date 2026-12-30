// This is the complete executable language. No model-supplied arguments,
// identifiers, text, URLs or credentials cross the staging boundary.
import { isDeepStrictEqual as equal } from "node:util";
export const reviewedPlan = Object.freeze({
  preference: Object.freeze(["find_preference", "open_match"]),
  work: Object.freeze(["probe_work"]),
});
export function validatePlan(plan) {
  if (!equal(plan, reviewedPlan)) throw Error("Unapproved demo plan");
  return reviewedPlan;
}
export function readPlan(bytes) {
  if (!Buffer.from(JSON.stringify(reviewedPlan)).equals(bytes))
    throw Error("Invalid sealed demo plan");
  return reviewedPlan;
}
