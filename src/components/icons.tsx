const base = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export const IconStar = ({ filled }: { filled?: boolean }) => (
  <svg {...base} fill={filled ? "currentColor" : "none"}>
    <path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" />
  </svg>
);
export const IconFolder = () => (
  <svg {...base}>
    <path d="M1.8 4.2h4.3l1.4 1.5h6.7v7.3H1.8z" />
  </svg>
);
export const IconImage = () => (
  <svg {...base}>
    <rect x="2" y="3" width="12" height="10" />
    <path d="M2 11l3.5-3.5 3 3 2-2L14 11.5" />
  </svg>
);
export const IconPerson = () => (
  <svg {...base}>
    <circle cx="8" cy="5.2" r="2.6" />
    <path d="M2.8 13.6c.5-2.6 2.6-4 5.2-4s4.7 1.4 5.2 4" />
  </svg>
);
export const IconBuilding = () => (
  <svg {...base}>
    <path d="M3 13.500V2.500h7v11M10 6.500h3v7M1.5 13.500h13M5.5 5.200h2M5.5 8h2M5.5 10.800h2" />
  </svg>
);
export const IconPin = () => (
  <svg {...base}>
    <path d="M8 14.200c2.8-3 4.2-5.3 4.2-7.400a4.2 4.2 0 0 0-8.4 0c0 2.1 1.4 4.4 4.2 7.400z" />
    <circle cx="8" cy="6.8" r="1.5" />
  </svg>
);
export const IconClock = () => (
  <svg {...base}>
    <circle cx="8" cy="8" r="5.8" />
    <path d="M8 4.800V8l2.2 1.5" />
  </svg>
);
export const IconTag = () => (
  <svg {...base}>
    <path d="M2.5 2.500h5l6 6-5 5-6-6z" />
    <circle cx="5.3" cy="5.3" r=".9" />
  </svg>
);
export const IconStack = () => (
  <svg {...base}>
    <path d="M8 2.200l6 3-6 3-6-3zM2 8l6 3 6-3M2 10.800l6 3 6-3" />
  </svg>
);
export const IconFlag = () => (
  <svg {...base}>
    <path d="M3.5 14V2.500M3.5 3h8.500l-2 2.8 2 2.800H3.5" />
  </svg>
);
export const IconEdit = () => (
  <svg {...base}>
    <path d="M10.8 2.7l2.5 2.5-7.6 7.6-3 .5.5-3z" />
  </svg>
);
export const IconCheck = () => (
  <svg {...base}>
    <path d="M3 8.5l3.2 3L13 4.5" />
  </svg>
);
export const IconPlus = () => (
  <svg {...base}>
    <path d="M8 3v10M3 8h10" />
  </svg>
);
export const IconBox = () => (
  <svg {...base}>
    <rect x="2.5" y="3.5" width="11" height="9" />
    <path d="M12 12l2 2" />
  </svg>
);
/** Prominent architecture (D-151): a medal on its ribbon. */
export const IconMedal = () => (
  <svg {...base}>
    <path d="M4.6 1.8h6.8M4.6 1.8l2.6 5.2M11.4 1.8l-2.6 5.2" />
    <circle cx="8" cy="10.4" r="3.7" />
    <circle cx="8" cy="10.4" r="1.4" fill="currentColor" stroke="none" />
  </svg>
);
/** Settings (D-149). */
export const IconGear = () => (
  <svg {...base}>
    <path d="M6.68 3.39L6.89 1.70L9.11 1.70L9.32 3.39L10.33 3.80L11.67 2.76L13.24 4.33L12.20 5.67L12.61 6.68L14.30 6.89L14.30 9.11L12.61 9.32L12.20 10.33L13.24 11.67L11.67 13.24L10.33 12.20L9.32 12.61L9.11 14.30L6.89 14.30L6.68 12.61L5.67 12.20L4.33 13.24L2.76 11.67L3.80 10.33L3.39 9.32L1.70 9.11L1.70 6.89L3.39 6.68L3.80 5.67L2.76 4.33L4.33 2.76L5.67 3.80z" />
    <circle cx="8" cy="8" r="2" />
  </svg>
);
/**
 * Light or dark (D-149): a circle half filled, not a sun, whose rays read as the settings gear.
 * The filled half turns over with the theme.
 */
export const IconContrast = ({ className }: { className?: string }) => (
  <svg {...base} className={className}>
    <circle cx="8" cy="8" r="5.8" />
    <path d="M8 2.2a5.8 5.8 0 0 1 0 11.6z" fill="currentColor" />
  </svg>
);
export const IconClose = () => (
  <svg {...base}>
    <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
  </svg>
);
export const IconChevron = ({ dir = "right" }: { dir?: "right" | "left" | "down" | "up" }) => {
  const r = { right: 0, down: 90, left: 180, up: 270 }[dir];
  return (
    <svg {...base} style={{ transform: `rotate(${r}deg)` }}>
      <path d="M6 3.5L10.5 8 6 12.5" />
    </svg>
  );
};
export const IconArrow = ({ dir = "right" }: { dir?: "right" | "left" | "down" | "up" }) => {
  const r = { right: 0, down: 90, left: 180, up: 270 }[dir];
  return (
    <svg {...base} style={{ transform: `rotate(${r}deg)` }}>
      <path d="M2.5 8h11M9.5 4l4 4-4 4" />
    </svg>
  );
};
export const IconInfo = () => (
  <svg {...base}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.2V11M8 5.1v.1" />
  </svg>
);
export const IconFilter = () => (
  <svg {...base}>
    <path d="M2.2 3.2h11.6L9.4 8.6v4.2l-2.8 1V8.6z" />
  </svg>
);
export const IconSearch = () => (
  <svg {...base}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.4 10.4L14 14" />
  </svg>
);
export const IconWarning = () => (
  <svg {...base}>
    <path d="M8 2l6.5 11.5h-13z" />
    <path d="M8 6.5v3.3M8 11.6v.1" />
  </svg>
);
export const IconCloud = () => (
  <svg {...base}>
    <path d="M4.5 12.5h7a3 3 0 00.3-6 4 4 0 00-7.6-.8A3.4 3.4 0 004.5 12.5z" />
  </svg>
);
