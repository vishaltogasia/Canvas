import Link from "next/link";

export default function HomePage() {
  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">C</span> Canvas</div>
        <span className="status">Local workspace</span>
      </header>
      <section className="welcome" aria-labelledby="welcome-title">
        <p className="eyebrow">Localized image editor</p>
        <h1 id="welcome-title">Make one change.<br />Keep everything else.</h1>
        <p className="intro">A fast workspace for generating images and refining only the details you choose.</p>
        <Link className="button" href="/login?next=/projects">Open workspace <span aria-hidden="true">→</span></Link>
      </section>
      <footer>Image versions stay immutable. Every edit becomes a new branch.</footer>
    </main>
  );
}