/** Decorative line art for Messages. Purely visual: every piece is aria-hidden. */

/** Faint white doodles (envelope, speech bubbles, paper plane) for the green header band. */
export function HeroArt({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 640 140" preserveAspectRatio="xMaxYMid slice" className={className} fill="none" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="560" cy="20" r="120" fill="white" fillOpacity="0.05" stroke="none" />
      <circle cx="330" cy="150" r="90" fill="white" fillOpacity="0.04" stroke="none" />
      <g opacity="0.14">
        {/* paper plane and its trail */}
        <path d="M40 112c60-34 120-38 176-14s96 14 132-22" strokeDasharray="2 7" />
        <path d="M352 58l44-18-16 44-10-16z M370 68l26-28" />
        {/* envelope */}
        <rect x="452" y="34" width="84" height="58" rx="8" />
        <path d="M454 40l40 30 40-30" />
        {/* speech bubbles */}
        <path d="M574 78h44a8 8 0 0 1 8 8v20a8 8 0 0 1-8 8h-26l-12 10v-10h-6a8 8 0 0 1-8-8V86a8 8 0 0 1 8-8z" />
        <path d="M586 96h20" />
        <path d="M226 22h34a7 7 0 0 1 7 7v14a7 7 0 0 1-7 7h-6v8l-10-8h-18a7 7 0 0 1-7-7V29a7 7 0 0 1 7-7z" />
        <circle cx="234" cy="36" r="1" /><circle cx="243" cy="36" r="1" /><circle cx="252" cy="36" r="1" />
        {/* leaf */}
        <path d="M120 30c18-10 34-6 40 8-16 10-32 8-40-8z M120 30c14 4 26 6 40 8" />
      </g>
    </svg>
  );
}

/** Shown in the middle pane until a conversation is picked. */
export function EmptyThreadArt({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 240 180" className={className} fill="none">
      <ellipse cx="120" cy="96" rx="104" ry="72" fill="var(--color-primary)" fillOpacity="0.07" />
      <ellipse cx="120" cy="162" rx="64" ry="6" fill="var(--color-primary)" fillOpacity="0.1" />
      {/* envelope */}
      <g transform="rotate(-6 104 100)">
        <rect x="48" y="62" width="112" height="78" rx="10" fill="var(--color-card)" stroke="var(--color-primary)" strokeOpacity="0.55" strokeWidth="2" />
        <path d="M52 70l52 38 52-38" stroke="var(--color-primary)" strokeOpacity="0.55" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M52 132l34-30M156 132l-34-30" stroke="var(--color-primary)" strokeOpacity="0.25" strokeWidth="2" strokeLinecap="round" />
      </g>
      {/* reply bubble */}
      <path d="M142 34h50a12 12 0 0 1 12 12v24a12 12 0 0 1-12 12h-8v14l-16-14h-26a12 12 0 0 1-12-12V46a12 12 0 0 1 12-12z" fill="var(--color-primary)" />
      <circle cx="152" cy="58" r="3.5" fill="white" /><circle cx="167" cy="58" r="3.5" fill="white" fillOpacity="0.8" /><circle cx="182" cy="58" r="3.5" fill="white" fillOpacity="0.6" />
      {/* small incoming bubble */}
      <rect x="24" y="30" width="46" height="24" rx="12" fill="var(--color-card)" stroke="var(--color-primary)" strokeOpacity="0.35" strokeWidth="2" />
      <path d="M36 42h22" stroke="var(--color-primary)" strokeOpacity="0.45" strokeWidth="2" strokeLinecap="round" />
      {/* sparkles */}
      <path d="M210 110v10M205 115h10M30 96v8M26 100h8" stroke="#50823C" strokeWidth="2" strokeLinecap="round" />
      <circle cx="96" cy="26" r="3" fill="#50823C" fillOpacity="0.6" />
      <circle cx="216" cy="140" r="4" fill="var(--color-primary)" fillOpacity="0.25" />
    </svg>
  );
}

/** A small sound-wave strip for call cards. The bar heights are fixed, not the real audio. */
export function Waveform({ className }: { className?: string }) {
  const bars = [4, 9, 14, 7, 12, 16, 8, 5, 11, 15, 9, 6, 13, 8, 4, 10, 14, 7, 5, 9];
  return (
    <svg aria-hidden viewBox={`0 0 ${bars.length * 5} 18`} className={className} fill="currentColor">
      {bars.map((h, i) => <rect key={i} x={i * 5} y={(18 - h) / 2} width="2.5" height={h} rx="1.25" />)}
    </svg>
  );
}

/** Shown on Today when nothing is scheduled. */
export function EmptyDayArt({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 200 140" className={className} fill="none">
      <ellipse cx="100" cy="78" rx="88" ry="56" fill="var(--color-primary)" fillOpacity="0.07" />
      <circle cx="158" cy="34" r="14" fill="#f5b942" fillOpacity="0.85" />
      <path d="M158 12v-6M158 62v-6M136 34h-6M186 34h-6M142 18l-4-4M178 54l-4-4M174 18l4-4M138 54l4-4" stroke="#f5b942" strokeWidth="2" strokeLinecap="round" />
      <rect x="48" y="36" width="96" height="82" rx="10" fill="var(--color-card)" stroke="var(--color-primary)" strokeOpacity="0.55" strokeWidth="2" />
      <path d="M48 58h96" stroke="var(--color-primary)" strokeOpacity="0.55" strokeWidth="2" />
      <path d="M70 28v16M122 28v16" stroke="var(--color-primary)" strokeWidth="3" strokeLinecap="round" />
      <path d="M80 90l11 11 22-24" stroke="var(--color-primary)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M24 96v8M20 100h8" stroke="#50823C" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
