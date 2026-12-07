import { SkeletonBox } from 'skullet/react';

function Row({ width }: { width: number | string }) {
  return <SkeletonBox height={12} width={width} radius={6} />;
}

export function BootSkeleton() {
  return (
    <div className="cls-shell" aria-busy="true" aria-label="Loading your workspace">
      <aside className="cls-sidebar" aria-hidden="true">
        <div className="cls-brand">
          <div className="cls-brand-link">
            <span className="cls-mark" />
            <span style={{ display: 'grid', gap: 6 }}>
              <SkeletonBox height={13} width={84} radius={6} />
              <SkeletonBox height={9} width={64} radius={6} />
            </span>
          </div>
        </div>
        <div className="cls-nav">
          <div className="cls-label">Workspace</div>
          <div style={{ display: 'grid', gap: 10, padding: '0 12px' }}>
            {[92, 78, 68, 62, 74, 88].map((width, index) => (
              <Row key={index} width={width} />
            ))}
          </div>
        </div>
        <div className="cls-account">
          <span className="cls-avatar" />
          <div className="cls-account-copy" style={{ display: 'grid', gap: 6 }}>
            <SkeletonBox height={11} width={88} radius={6} />
            <SkeletonBox height={9} width={120} radius={6} />
          </div>
        </div>
      </aside>

      <div className="cls-workspace">
        <header className="cls-header">
          <SkeletonBox height={15} width={96} radius={6} />
          <SkeletonBox height={32} width={140} radius={999} />
        </header>
        <main className="cls-main">
          <div className="cls-page">
            <div style={{ display: 'grid', gap: 10 }}>
              <SkeletonBox height={38} width="min(420px, 72%)" radius={8} />
              <SkeletonBox height={13} width={300} radius={6} />
            </div>

            <div className="cls-attention">
              {Array.from({ length: 4 }).map((_, index) => (
                <div className="cls-attention-tile" key={index}>
                  <SkeletonBox height={40} width={40} radius={12} />
                  <div style={{ display: 'grid', flex: 1, gap: 8 }}>
                    <SkeletonBox height={20} width="52%" radius={6} />
                    <SkeletonBox height={12} width="72%" radius={6} />
                    <SkeletonBox height={10} width="60%" radius={6} />
                  </div>
                </div>
              ))}
            </div>

            <div className="cls-kpis">
              {Array.from({ length: 5 }).map((_, index) => (
                <div className="cls-kpi" key={index}>
                  <SkeletonBox height={10} width="60%" radius={6} />
                  <SkeletonBox height={28} width="72%" radius={8} />
                  <SkeletonBox height={10} width="48%" radius={6} />
                </div>
              ))}
            </div>

            <div className="cls-card" style={{ display: 'grid', gap: 12 }}>
              <SkeletonBox height={15} width={160} radius={6} />
              <SkeletonBox height={220} width="100%" radius={12} />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
