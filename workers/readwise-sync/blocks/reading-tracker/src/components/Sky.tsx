import type { ReactNode } from 'react';
import { isStarry, skyGradient } from '@/lib/sky';

// Fixed positions, so the stars never move between renders.
const STARS = Array.from({ length: 70 }, (_, i) => ({
  x: (i * 61.8034) % 100, y: ((i * 37.13) % 100) ** 1.15 / 2, r: [0.7, 0.9, 1.2][i % 3], o: [0.35, 0.55, 0.8][(i * 7) % 3],
}));

export function Sky({ month, children, className = '' }: { month: number; children?: ReactNode; className?: string }) {
  return <div className={`relative ${className}`} style={{ background: skyGradient(month) }}>
    {isStarry(month) && <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
      {STARS.map((s, i) => <circle key={i} cx={`${s.x}%`} cy={`${s.y}%`} r={s.r} fill="#fff6e2" opacity={s.o} />)}
    </svg>}
    <div className="relative">{children}</div>
  </div>;
}
