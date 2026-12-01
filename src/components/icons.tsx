// A few line icons for card and viewer actions (the index menu itself has no icons).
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
export const IconEdit = () => (
  <svg {...base}>
    <path d="M10.8 2.7l2.5 2.5-7.6 7.6-3 .5.5-3z" />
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
export const IconInfo = () => (
  <svg {...base}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.2V11M8 5.1v.1" />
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
