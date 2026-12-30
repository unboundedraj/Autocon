import "server-only";

const read = (name: string) => (process.env[name] ?? "").trim();

export const MIN_PASSCODE = 6;

/** What still has to be set before anyone can sign in. Names only, never values. */
export function signInProblems(): string[] {
  const out: string[] = [];
  const passcode = read("ENGINE_PASSCODE"),
  secret = read("ENGINE_SESSION_SECRET");
  if (!passcode) out.push("ENGINE_PASSCODE is missing.");
  else if (passcode.length < MIN_PASSCODE) out.push(`ENGINE_PASSCODE must be at least ${MIN_PASSCODE} characters.`);
  if (!secret) out.push("ENGINE_SESSION_SECRET is missing.");
  else if (secret.length < 32) out.push("ENGINE_SESSION_SECRET must be at least 32 characters.");
  return out;
}

export type PageIdentity = { name: string; instagram: string; x: string };

/** The page the engine writes for. Only ever sent to a signed-in browser. */
export function pageIdentity(): { page: PageIdentity | null; missing: string[] } {
  const missing = ["INFO_PAGE_NAME", "INFO_PAGE_HANDLE", "INFO_PAGE_X_HANDLE"].filter((n) => !read(n));
  if (!env.grokKey() && !env.groqKey()) missing.push("XAI_API_KEY or GROQ_API_KEY");
  const handle = (n: string) => read(n).replace(/^@/, "");
  return { page: missing.length ? null : { name: read("INFO_PAGE_NAME"), instagram: handle("INFO_PAGE_HANDLE"), x: handle("INFO_PAGE_X_HANDLE") }, missing };
}

export const env = {
  /** GROK_API_KEY works too, since the two names are easy to mix up. */
  grokKey: () => read("XAI_API_KEY") || read("GROK_API_KEY"),
  grokModel: () => read("GROK_MODEL") || "grok-4.7",
  groqKey: () => read("GROQ_API_KEY"),
  groqModel: () => read("GROQ_MODEL") || "openai/gpt-oss-120b",
  passcode: () => read("ENGINE_PASSCODE"),
  secret: () => read("ENGINE_SESSION_SECRET"),
};
