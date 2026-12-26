import React from 'react';

const bulbs = [
  [14, 8, 'gold'], [42, 6, 'red'], [70, 5, 'green'],
  [98, 6, 'gold'], [126, 8, 'red'], [136, 23, 'green'],
  [126, 38, 'gold'], [98, 40, 'red'], [70, 41, 'green'],
  [42, 40, 'gold'], [14, 38, 'red'], [4, 23, 'green'],
] as const;

/** Decorative only: absolute positioning leaves the wordmark and mark intact. */
export default function SeasonalBrandLights() {
  return (
    <svg className="brand-lights" viewBox="0 0 140 48" preserveAspectRatio="none"
      aria-hidden="true" focusable="false">
      <path className="brand-lights-wire"
        d="M14 8 Q70 2 126 8 Q139 9 136 23 Q139 37 126 38 Q70 44 14 38 Q1 37 4 23 Q1 9 14 8Z" />
      {bulbs.map(([x, y, color], index) => (
        <g key={index} className={`brand-light brand-light-${color} brand-light-phase-${index % 3}`}>
          <circle cx={x} cy={y} r="5" className="brand-light-halo" />
          <ellipse cx={x} cy={y} rx="2.3" ry="3" />
          <ellipse cx={x - .4} cy={y - .7} rx=".75" ry="1.1" className="brand-light-core" />
        </g>
      ))}
    </svg>
  );
}
