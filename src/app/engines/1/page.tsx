import type { Metadata } from "next";
import { redirect } from "next/navigation";
import "@/engines/posts/palettes"; // checks every palette's contrast while building
import { pageIdentity } from "@/server/env";
import { todayInIndia } from "@/server/engine/topics";
import { isSignedIn } from "@/server/session";
import EngineLoader from "@/views/engine/Loader";

// Generic on purpose: this part is public.
export const metadata: Metadata = { title: "Engine 1 — Unbounded Raj", robots: { index: false, follow: false } };

export default async function Page() {
  if (!(await isSignedIn())) redirect("/sign-in?next=/engines/1");
  const { page, missing } = pageIdentity();
  if (!page) {
    return (
      <div className="theme-creative grid min-h-screen place-items-center p-4">
        <main role="alert" className="max-w-lg rounded-2xl border-[3px] border-ink bg-surface p-6 shadow-pop-lg">
          <h1 className="text-[40px] uppercase">Almost ready</h1>
          <p className="mt-4 text-sm leading-relaxed">These settings are missing on the server. Add them, then restart or redeploy:</p>
          <ul className="mt-3 list-disc pl-5 text-sm font-bold">{missing.map((m) => <li key={m}>{m}</li>)}</ul>
        </main>
      </div>
    );
  }
  return <EngineLoader page={page} today={todayInIndia()} />;
}
