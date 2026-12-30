import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { env, signInProblems } from "./env";

const COOKIE = "engine_session";
const DAYS = 7;

const digest = (s: string) => createHash("sha256").update(s).digest();
/** Compares in constant time, whatever the lengths. */
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/** Signs text with the session secret. Tied to the passcode too, so changing it ends every session. */
export function sign(purpose: string, text: string) {
  return createHmac("sha256", `${env.secret()}\n${env.passcode()}`).update(`${purpose}\n${text}`).digest("base64url");
}
export const signatureMatches = (purpose: string, text: string, signature: unknown) => typeof signature === "string" && same(signature, sign(purpose, text));

export const passcodeMatches = (given: string) => signInProblems().length === 0 && same(given, env.passcode());

export async function startSession() {
  const expires = Date.now() + DAYS * 864e5;
  (await cookies()).set(COOKIE, `${expires}.${sign("session", String(expires))}`, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: DAYS * 86400,
  });
}
export async function endSession() {
  (await cookies()).delete(COOKIE);
}
export async function isSignedIn() {
  if (signInProblems().length) return false;
  const [expires, signature] = ((await cookies()).get(COOKIE)?.value ?? "").split(".");
  return Boolean(expires) && signatureMatches("session", expires, signature) && Number(expires) > Date.now();
}
