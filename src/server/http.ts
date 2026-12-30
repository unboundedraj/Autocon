import "server-only";
import { AiError, meter, type Used } from "./ai-error";
import { isSignedIn } from "./session";

export const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Problems the person can act on; anything else is reported without details. */
export class UserError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

/** Only this site's own pages may post here. */
export function sameSite(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true; // not sent by a web page
  try { return new URL(origin).host === (request.headers.get("x-forwarded-host") ?? request.headers.get("host")); } catch { return false; }
}

/** Wraps a private JSON endpoint: checks the session itself, reads the body, turns errors into messages. */
export function privateRoute(handle: (body: Record<string, unknown>, signal: AbortSignal) => Promise<object>) {
  return async (request: Request) => {
    if (!sameSite(request)) return reply({ error: "Request refused." }, 403);
    if (!(await isSignedIn())) return reply({ error: "Sign in to use this.", signIn: true }, 401);
    const used: Used = { grok: 0, groq: 0 };
    try {
      const raw = await request.text();
      if (raw.length > 60_000) throw new UserError("That is too much text.", 413);
      const body = JSON.parse(raw || "{}");
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new UserError("Unexpected request.");
      return reply({ ...(await meter.run(used, () => handle(body, request.signal))), used });
    } catch (e) {
      if (e instanceof AiError) return reply({ error: e.message, retryAfter: e.retryAfter, used }, e.status);
      if (e instanceof UserError) return reply({ error: e.message, used }, e.status);
      if (e instanceof SyntaxError) return reply({ error: "Unexpected request." }, 400);
      console.error("Private route failed:", e instanceof Error ? e.name : "unknown"); // no prompts, output or keys in the logs
      return reply({ error: "Something went wrong. Try again." }, 500);
    }
  };
}
