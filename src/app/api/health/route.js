import { NextResponse } from "next/server";

// Lightweight check — does NOT call Groq (saves a request), just confirms
// the key is present in this environment. Used by the frontend on first
// load so a missing/misconfigured .env.local shows a clear setup message
// instead of a confusing generic error after the user already asked a question.
export async function GET() {
  const hasKey = Boolean(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim());
  return NextResponse.json({ ok: hasKey });
}
