"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, KeyRound, Loader2 } from "lucide-react";
import ThemeToggle from "@/components/ThemeToggle";

export default function SignIn({ next, problems }: { next: string; problems: string[] }) {
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ passcode }) });
      if (res.ok) return window.location.replace(next); // a full load, so the server renders the private page
      setError((await res.json().catch(() => null))?.error ?? "Could not sign in. Try again.");
    } catch {
      setError("Could not reach the server.");
    }
    setBusy(false);
  };

  return (
    <div className="theme-creative grid min-h-screen place-items-center px-4 py-12">
      <main className="w-full max-w-md rounded-2xl border-[3px] border-ink bg-surface p-6 shadow-pop-lg">
        <div className="flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-1 text-sm font-semibold underline-offset-4 hover:underline"><ArrowLeft aria-hidden className="size-4" /> Home</Link>
          <ThemeToggle />
        </div>
        <h1 className="mt-6 text-[56px] uppercase">Sign in</h1>
        {problems.length ? (
          <div role="alert" className="mt-4 rounded-xl border-[3px] border-warning p-4 text-sm leading-relaxed">
            <p className="font-bold">Sign-in is not set up yet.</p>
            <ul className="mt-2 list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
            <p className="mt-2">Add these to the server&rsquo;s environment, then restart or redeploy.</p>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-6">
            <label htmlFor="passcode" className="text-sm font-bold">Passcode</label>
            <input id="passcode" type="password" autoComplete="current-password" autoFocus required value={passcode} onChange={(e) => setPasscode(e.target.value)} className="mt-2 w-full rounded-xl border-[3px] border-ink bg-paper p-3 text-base focus:outline-none" />
            <button type="submit" disabled={busy || !passcode} className="btn-pop mt-6 w-full justify-center bg-primary">
              {busy ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <KeyRound aria-hidden className="size-5" />} Open
            </button>
            {error && <p role="alert" className="mt-4 rounded-xl border-[3px] border-danger p-3 text-sm font-semibold text-danger dark:text-red-400">{error}</p>}
          </form>
        )}
      </main>
    </div>
  );
}
