import { NextResponse } from "next/server";
import { createGoogleAuthorizationUrl } from "../../../../lib/google";

export async function GET(request: Request) {
  const nextPath = new URL(request.url).searchParams.get("next") ?? "/projects";
  try { return NextResponse.redirect(await createGoogleAuthorizationUrl(nextPath, new URL(request.url).origin)); } catch (error) { console.error("Google OAuth configuration error", error instanceof Error ? error.message : error); return NextResponse.redirect(new URL("/login?error=google_not_configured", request.url)); }
}