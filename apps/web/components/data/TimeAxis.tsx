/** The life of one call on a time axis: commit, start price, sealed horizon, end price, resolve window. */
export function TimeAxis() {
  const marks = [
    { x: 90, label: "Commit", sub: "fingerprint onchain" },
    { x: 170, label: "Start price", sub: "first Chainlink round after commit" },
    { x: 500, label: "Horizon", sub: "time-lock opens" },
    { x: 580, label: "End price", sub: "first round after horizon" },
    { x: 720, label: "Resolved", sub: "anyone can submit" },
  ];
  return (
    <figure className="w-full overflow-x-auto">
      <svg viewBox="0 0 800 150" className="min-w-[640px] w-full" role="img" aria-label="Timeline of a call: commit, start price, sealed until the horizon, end price, then resolution by anyone.">
        <defs>
          <pattern id="ta-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--ink-3)" strokeWidth="1" />
          </pattern>
        </defs>
        <rect x={90} y={52} width={410} height={16} fill="url(#ta-hatch)" stroke="var(--ink)" />
        <text x={295} y={44} textAnchor="middle" fontSize="11" fill="var(--ink-2)">
          Sealed — only the seller and subscribers can read it
        </text>
        <line x1={20} x2={780} y1={60} y2={60} stroke="var(--ink)" />
        <rect x={580} y={56} width={140} height={8} fill="var(--paper-sunken)" stroke="var(--ink-3)" />
        {marks.map((m, i) => (
          <g key={m.label}>
            <line x1={m.x} x2={m.x} y1={50} y2={74} stroke="var(--ink)" strokeWidth={1.5} />
            <text x={m.x} y={92 + (i % 2) * 30} textAnchor="middle" fontSize="12" fill="var(--ink)" fontWeight={600}>
              {m.label}
            </text>
            <text x={m.x} y={106 + (i % 2) * 30} textAnchor="middle" fontSize="10" fill="var(--ink-2)">
              {m.sub}
            </text>
          </g>
        ))}
      </svg>
    </figure>
  );
}
