import { isProven, readTopic } from "@/server/engine/topics";
import { FIELDS, writePost, type Field } from "@/server/engine/write";
import { privateRoute, UserError } from "@/server/http";
import { LIMITS, type Written } from "@/engines/posts/types";

export const maxDuration = 60;

/** Writes one post, or one field of it. Only for topics this server has checked. */
export const POST = privateRoute(async (body, signal) => {
  const topic = readTopic(body.topic);
  if (!isProven(topic) || !topic.sources.length) throw new UserError("This topic has no checked source. Check it again first.", 409);
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const field = FIELDS.includes(body.field as Field) ? (body.field as Field) : undefined;
  const given = body.current as Record<string, unknown> | undefined;
  const current = field && given && typeof given === "object" ? (Object.fromEntries(FIELDS.map((f) => [f, text(given[f], 1500)])) as Written) : undefined;
  return writePost({
    topic, tag: text(body.tag, 40), all: text(body.all, LIMITS.comment), one: text(body.one, LIMITS.comment),
    style: body.style === "illustrated" ? "illustrated" : "realistic", unlocked: body.unlocked === true, field, current,
  }, signal);
});
