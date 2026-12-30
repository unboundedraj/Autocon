import { signInProblems } from "@/server/env";
import { reply, sameSite } from "@/server/http";
import { endSession, passcodeMatches, startSession } from "@/server/session";

/** Slows guessing down. Per server instance, on top of a long random passcode. */
const failures = { count: 0, since: 0 };

export async function POST(request: Request) {
  if (!sameSite(request)) return reply({ error: "Request refused." }, 403);
  const problems = signInProblems();
  if (problems.length) return reply({ error: `Sign-in is not set up yet. ${problems.join(" ")}` }, 503);
  if (Date.now() - failures.since > 60_000) Object.assign(failures, { count: 0, since: Date.now() });
  if (failures.count >= 10) return reply({ error: "Too many tries. Wait a minute." }, 429);
  const body = await request.json().catch(() => null);
  const passcode = typeof body?.passcode === "string" ? body.passcode.slice(0, 500) : "";
  if (!passcodeMatches(passcode)) {
    failures.count++;
    await new Promise((r) => setTimeout(r, 500));
    return reply({ error: "That passcode is not right." }, 401);
  }
  await startSession();
  return reply({ ok: true });
}

export async function DELETE(request: Request) {
  if (!sameSite(request)) return reply({ error: "Request refused." }, 403);
  await endSession();
  return reply({ ok: true });
}
