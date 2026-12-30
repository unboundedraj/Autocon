import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

export class AiError extends Error {
  constructor(message: string, readonly status: number, /** Seconds to wait before trying again. */ readonly retryAfter?: number) { super(message); }
}

/** What one request used: dollars on Grok, tokens on Groq (whose free plan caps them per model per day). */
export type Used = { grok: number; groq: number };
export const meter = new AsyncLocalStorage<Used>();
export const count = (kind: keyof Used, n: unknown) => { const m = meter.getStore(); if (m) m[kind] += Number(n) || 0; };
