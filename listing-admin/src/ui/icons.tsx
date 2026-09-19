/**
 * Shared inline-SVG glyphs for the app's icon buttons.
 *
 * One consistent set so every text→icon conversion in the mobile/tablet
 * iconography pass renders the same idiom. Matches SiteHeader.tsx's `ic`
 * object: `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`,
 * `strokeWidth="2"`, round caps/joins, color via `currentColor`.
 *
 * Render at ~16-18px inside buttons via the `size` prop (default 18).
 */
import type { SVGProps } from "react";

type IconProps = { size?: number } & Omit<SVGProps<SVGSVGElement>, "width" | "height" | "viewBox">;

function base({ size = 18, strokeWidth = 2, ...rest }: IconProps & { strokeWidth?: number }) {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none" as const,
    stroke: "currentColor" as const,
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    focusable: false,
    ...rest,
  };
}

export function IconUpload({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth, ...rest })}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  );
}

export function IconDownload({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth, ...rest })}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

export function IconPencil({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth, ...rest })}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export function IconTrash({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth, ...rest })}>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </svg>
  );
}

export function IconCalendar({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth, ...rest })}>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

export function IconEye({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth, ...rest })}>
      <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function IconEyeOff({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth, ...rest })}>
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-7-11-7a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}

export function IconPlus({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth, ...rest })}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function IconChevronLeft({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth: strokeWidth ?? 2.5, ...rest })}>
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

export function IconChevronRight({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth: strokeWidth ?? 2.5, ...rest })}>
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

export function IconClose({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth: strokeWidth ?? 2.2, ...rest })}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

export function IconRefresh({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth, ...rest })}>
      <polyline points="23 4 23 10 17 10" />
      <polyline points="1 20 1 14 7 14" />
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
    </svg>
  );
}

/** Speech-bubble glyph for the "Send feedback" FAB — deliberately not a
 * literal bug icon, since feedback also covers feature/improvement/other. */
/**
 * Favorite / watchlist star. `filled` is the ON state: the shape itself
 * carries the state (outline = not favorited, solid = favorited), so it never
 * depends on colour alone the way the old ★ text glyph did — that rendered a
 * solid star in both states and only swapped grey for gold.
 */
export function IconStar({
  size,
  strokeWidth,
  filled,
  ...rest
}: IconProps & { strokeWidth?: number; filled?: boolean }) {
  return (
    <svg {...base({ size, strokeWidth, ...rest })} fill={filled ? "currentColor" : "none"}>
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  );
}

export function IconFeedback({ size, strokeWidth, ...rest }: IconProps & { strokeWidth?: number }) {
  return (
    <svg {...base({ size, strokeWidth, ...rest })}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <line x1="7" y1="8" x2="17" y2="8" />
      <line x1="7" y1="12" x2="13" y2="12" />
    </svg>
  );
}
