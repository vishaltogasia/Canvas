import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";
import { sessionCookie } from "./auth";

const stateCookie = "canvas_google_state";
const stateLifetime = 60 * 10;

function googleConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret || clientId === "your-client-id" || clientSecret === "your-client-secret") throw new Error("Google OAuth is not configured with real credentials.");
  return { clientId, clientSecret };
}

function callbackUrl(origin?: string) {
  return `${process.env.APP_URL ?? origin ?? "http://localhost:3000"}/api/auth/google/callback`;
}

export async function createGoogleAuthorizationUrl(nextPath: string, origin?: string) {
  const { clientId } = googleConfig();
  const state = randomBytes(32).toString("base64url");
  const next = nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/projects";
  const stateValue = `${state}.${Buffer.from(next).toString("base64url")}`;
  (await cookies()).set(stateCookie, stateValue, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: stateLifetime, path: "/" });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: callbackUrl(origin), response_type: "code", scope: "openid email profile", state: stateValue, prompt: "select_account" }).toString();
  return url;
}

export async function completeGoogleSignIn(code: string, state: string, origin?: string) {
  const { clientId, clientSecret } = googleConfig();
  const savedState = (await cookies()).get(stateCookie)?.value;
  if (!savedState || savedState !== state) throw new Error("Invalid Google sign-in state.");
  const encodedNext = state.split(".")[1];
  const nextPath = encodedNext ? Buffer.from(encodedNext, "base64url").toString("utf8") : "/projects";
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: callbackUrl(origin), grant_type: "authorization_code" }) });
  if (!tokenResponse.ok) throw new Error("Google token exchange failed.");
  const token = await tokenResponse.json() as { access_token?: string };
  if (!token.access_token) throw new Error("Google did not return an access token.");
  const userResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${token.access_token}` } });
  if (!userResponse.ok) throw new Error("Google profile lookup failed.");
  const profile = await userResponse.json() as { sub?: string; email?: string; email_verified?: boolean };
  if (!profile.sub || !profile.email || profile.email_verified !== true) throw new Error("Google account email is not verified.");
  const next = nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/projects";
  return { googleId: profile.sub, email: profile.email.toLowerCase(), next, sessionCookie };
}

export const googleStateCookie = stateCookie;