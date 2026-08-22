import { NextResponse } from "next/server";
import { completeGoogleSignIn, googleStateCookie } from "../../../../../lib/google";
import { createSession } from "../../../../../lib/auth";
import { prisma } from "../../../../../lib/prisma";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return NextResponse.redirect(new URL("/login?error=google_cancelled", request.url));
  try {
    const result = await completeGoogleSignIn(code, state, url.origin);
    const googleUser = await prisma.user.findUnique({ where: { googleId: result.googleId } });
    const user = googleUser ?? await prisma.user.upsert({ where: { email: result.email }, update: { googleId: result.googleId }, create: { email: result.email, googleId: result.googleId } });
    const response = NextResponse.redirect(new URL(result.next, request.url));
    response.cookies.set(result.sessionCookie, await createSession(user.id), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 7, path: "/" });
    response.cookies.set(googleStateCookie, "", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 0, path: "/" });
    return response;
  } catch { return NextResponse.redirect(new URL("/login?error=google_failed", request.url)); }
}