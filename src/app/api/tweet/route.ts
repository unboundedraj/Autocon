import { privateRoute, UserError } from "@/server/http";
import { generateTweet } from "@/server/tweet";

export const maxDuration = 60;

export const POST = privateRoute(async ({ source }, signal) => {
  if (typeof source !== "string" || !source.trim()) throw new UserError("Write a sentence or definition first.");
  if (source.length > 5000) throw new UserError("Keep it under 5,000 characters.");
  return { tweet: await generateTweet(source, signal) };
});
