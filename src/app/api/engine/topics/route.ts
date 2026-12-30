import { historyTopics, readRules, webTopics } from "@/server/engine/topics";
import { privateRoute, UserError } from "@/server/http";

export const maxDuration = 60;

/** One batch of topics. */
export const POST = privateRoute(async (body, signal) => {
  const rules = readRules(body);
  if (!rules.types.length) throw new UserError("Choose a type of post first.");
  const count = Math.min(12, Math.max(1, Math.round(Number(body.count)) || 7)), part = Math.max(0, Math.round(Number(body.part)) || 0);
  return rules.types.includes("today") ? historyTopics(rules, count, part, signal) : webTopics(rules, Math.min(8, count), part, signal);
});
