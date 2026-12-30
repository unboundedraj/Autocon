import { checkTopic, readRules, readTopic } from "@/server/engine/topics";
import { privateRoute, UserError } from "@/server/http";

export const maxDuration = 60;

/** Looks for a source for one topic. */
export const POST = privateRoute(async (body, signal) => {
  const topic = readTopic(body.topic);
  if (topic.headline.trim().length < 8) throw new UserError("Describe the topic in a few words first.");
  return checkTopic(topic, readRules(body), signal);
});
