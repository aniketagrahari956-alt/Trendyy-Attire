export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="wrap band" style={{ maxWidth: 760 }}>
      <h1 style={{ fontSize: 'clamp(34px,5vw,52px)' }}>{title}</h1>
      <p className="note">Draft for Trendyy Attire. Have it reviewed by a lawyer before launch and fill in the bracketed details.</p>
      <div style={{ display: 'grid', gap: 12 }}>{children}</div>
    </div>
  );
}
