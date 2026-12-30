import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signInProblems } from "@/server/env";
import { isSignedIn } from "@/server/session";
import SignIn from "@/views/SignIn";

export const metadata: Metadata = { title: "Sign in — Unbounded Raj", robots: { index: false, follow: false } };

export default async function Page({ searchParams }: PageProps<"/sign-in">) {
  const { next } = await searchParams;
  // Only pages of this site that ask for a sign-in.
  const target = typeof next === "string" && /^\/(engines\/\d+|tweet)$/.test(next) ? next : "/engines/1";
  if (await isSignedIn()) redirect(target);
  return <SignIn next={target} problems={signInProblems()} />;
}
