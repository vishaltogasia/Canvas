"use client";

import Link from "next/link";
import { Suspense } from "react";
import { FormEvent, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const googleError = searchParams.get("error");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await fetch(`/api/auth/${mode}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
      const result = await response.json() as { error?: { message: string } };
      if (!response.ok) { setError(result.error?.message ?? "Authentication failed."); return; }
      await router.replace(searchParams.get("next") || "/projects");
    } catch { setError("Could not connect to the authentication service."); }
    finally { setBusy(false); }
  }

  return (
    <main className="auth-shell">
      <header className="topbar"><Link className="brand" href="/"><span className="brand-mark">C</span> Canvas</Link><span className="status">Secure workspace</span></header>
      <section className="auth-panel" aria-labelledby="auth-title">
        <p className="eyebrow">{mode === "login" ? "Welcome back" : "Create account"}</p>
        <h1 id="auth-title">{mode === "login" ? "Sign in to Canvas" : "Start your workspace"}</h1>
        <p className="auth-copy">Your projects and image history stay tied to your account.</p>
        {googleError === "google_not_configured" ? <p className="form-error" role="alert">Google sign-in needs real client credentials in the local .env file.</p> : googleError && <p className="form-error" role="alert">Google sign-in could not be completed. Please try again.</p>}
        <a className="google-button" href={`/api/auth/google?next=${encodeURIComponent(searchParams.get("next") || "/projects")}`}>Continue with Google <span aria-hidden="true">G</span></a>
        <div className="auth-divider"><span>or use email</span></div>
        <form onSubmit={submit}>
          <label htmlFor="email">Email</label><input id="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          <label htmlFor="password">Password</label><input id="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={mode === "register" ? 12 : 1} value={password} onChange={(event) => setPassword(event.target.value)} />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button full-width" type="submit" disabled={busy}>{busy ? <><span className="spinner" aria-hidden="true" /> Signing in...</> : <>{mode === "login" ? "Sign in" : "Create account"}<span aria-hidden="true">→</span></>}</button>
        </form>
        <button className="text-button auth-switch" type="button" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}>{mode === "login" ? "Need an account? Create one" : "Already have an account? Sign in"}</button>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return <Suspense fallback={<main className="auth-shell" />}><LoginForm /></Suspense>;
}