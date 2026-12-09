"use client";

import type { Project } from "@/lib/types";

export type UniverseVariant = "constellation" | "orbit" | "mesh";

export interface UniversePalette {
  id: "amber" | "violet" | "cyan" | "magenta" | "emerald";
  accentColor: string;
  glowColor: string;
  glowSecondary: string;
}

const COSMIC_PALETTES: Record<UniversePalette["id"], UniversePalette> = {
  amber: {
    id: "amber",
    accentColor: "#fbbf24",
    glowColor: "rgba(245, 158, 11, 0.17)",
    glowSecondary: "rgba(251, 146, 60, 0.07)",
  },
  violet: {
    id: "violet",
    accentColor: "#a78bfa",
    glowColor: "rgba(139, 92, 246, 0.18)",
    glowSecondary: "rgba(99, 102, 241, 0.08)",
  },
  cyan: {
    id: "cyan",
    accentColor: "#38bdf8",
    glowColor: "rgba(6, 182, 212, 0.17)",
    glowSecondary: "rgba(56, 189, 248, 0.07)",
  },
  magenta: {
    id: "magenta",
    accentColor: "#f472b6",
    glowColor: "rgba(236, 72, 153, 0.16)",
    glowSecondary: "rgba(244, 114, 182, 0.07)",
  },
  emerald: {
    id: "emerald",
    accentColor: "#2dd4bf",
    glowColor: "rgba(16, 185, 129, 0.16)",
    glowSecondary: "rgba(45, 212, 191, 0.07)",
  },
};

const PALETTE_LIST: UniversePalette["id"][] = [
  "violet",
  "cyan",
  "amber",
  "emerald",
  "magenta",
];

const VARIANTS: UniverseVariant[] = ["constellation", "orbit", "mesh"];

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function hexToHue(hex?: string | null): number | null {
  if (!hex) return null;
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 0.05) return null;

  let h = 0;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;

  const deg = Math.round(h * 60);
  return deg < 0 ? deg + 360 : deg;
}

function pickPaletteFromHue(hue: number): UniversePalette["id"] {
  if (hue >= 15 && hue < 70) return "amber";
  if (hue >= 70 && hue < 175) return "emerald";
  if (hue >= 175 && hue < 235) return "cyan";
  if (hue >= 235 && hue < 295) return "violet";
  return "magenta";
}

/**
 * Derives a deterministic cosmic variant and nebula palette for each project card.
 */
export function getProjectUniverseConfig(
  project: Project | null,
  index: number,
): { variant: UniverseVariant; palette: UniversePalette } {
  const seedKey = project?.id || `unassigned-${index}`;
  const hash = hashString(seedKey);

  const hue = hexToHue(project?.color);
  const paletteId =
    hue !== null
      ? pickPaletteFromHue(hue)
      : PALETTE_LIST[(hash + index) % PALETTE_LIST.length];

  const variant = VARIANTS[(hash + index) % VARIANTS.length];

  return {
    variant,
    palette: COSMIC_PALETTES[paletteId],
  };
}

interface ProjectUniverseBackdropProps {
  variant: UniverseVariant;
  accentColor: string;
  glowColor: string;
  glowSecondary?: string;
}

/**
 * Renders the subtle radial nebula and minimalist cosmic SVG illustration
 * in the bottom-right corner of a Today project portal card.
 */
export function ProjectUniverseBackdrop({
  variant,
  accentColor,
  glowColor,
  glowSecondary = "transparent",
}: ProjectUniverseBackdropProps) {
  return (
    <div className="project-universe-layer" aria-hidden="true">
      <div
        className="project-universe-nebula"
        style={{
          background: `radial-gradient(ellipse 88% 78% at 92% 94%, ${glowColor} 0%, ${glowSecondary} 44%, transparent 76%)`,
        }}
      />

      <svg
        className="project-universe-svg"
        viewBox="0 0 240 180"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {variant === "constellation" && (
          <g stroke={accentColor}>
            {/* Constellation links */}
            <path
              d="M96 156 L136 126 L168 142 L208 104 L228 124"
              strokeWidth="0.95"
              strokeOpacity="0.55"
            />
            <path
              d="M136 126 L154 88 L208 104"
              strokeWidth="0.85"
              strokeOpacity="0.4"
            />
            <path
              d="M168 142 L192 164 L228 124"
              strokeWidth="0.85"
              strokeOpacity="0.4"
            />
            <path
              d="M154 88 L194 64"
              strokeWidth="0.75"
              strokeDasharray="2.5 3.5"
              strokeOpacity="0.45"
            />

            {/* Star nodes */}
            <circle cx="96" cy="156" r="2.1" fill={accentColor} fillOpacity="0.7" stroke="none" />
            <circle cx="136" cy="126" r="2.8" fill={accentColor} fillOpacity="0.85" stroke="none" />
            <circle cx="136" cy="126" r="7" strokeWidth="0.8" strokeOpacity="0.28" />
            <circle cx="168" cy="142" r="2.3" fill={accentColor} fillOpacity="0.75" stroke="none" />
            <circle cx="154" cy="88" r="2.2" fill={accentColor} fillOpacity="0.7" stroke="none" />
            <circle cx="208" cy="104" r="3.2" fill={accentColor} fillOpacity="0.95" stroke="none" />
            <circle cx="208" cy="104" r="8.5" strokeWidth="0.85" strokeOpacity="0.32" />
            <circle cx="192" cy="164" r="2" fill={accentColor} fillOpacity="0.6" stroke="none" />
            <circle cx="228" cy="124" r="2.2" fill={accentColor} fillOpacity="0.75" stroke="none" />
            <circle cx="194" cy="64" r="1.7" fill={accentColor} fillOpacity="0.55" stroke="none" />

            {/* Subtle background dust stars */}
            <circle cx="118" cy="104" r="1" fill={accentColor} fillOpacity="0.5" stroke="none" />
            <circle cx="182" cy="122" r="1.1" fill={accentColor} fillOpacity="0.55" stroke="none" />
            <circle cx="218" cy="154" r="1.2" fill={accentColor} fillOpacity="0.5" stroke="none" />
          </g>
        )}

        {variant === "orbit" && (
          <g stroke={accentColor}>
            {/* Inclined orbital rings */}
            <ellipse
              cx="188"
              cy="132"
              rx="78"
              ry="28"
              transform="rotate(-24 188 132)"
              strokeWidth="0.95"
              strokeOpacity="0.45"
            />
            <ellipse
              cx="188"
              cy="132"
              rx="52"
              ry="19"
              transform="rotate(-24 188 132)"
              strokeWidth="0.85"
              strokeDasharray="3 4"
              strokeOpacity="0.5"
            />
            <ellipse
              cx="188"
              cy="132"
              rx="102"
              ry="38"
              transform="rotate(-24 188 132)"
              strokeWidth="0.75"
              strokeOpacity="0.26"
            />

            {/* Planet core */}
            <circle cx="188" cy="132" r="10" fill={accentColor} fillOpacity="0.16" strokeWidth="1" strokeOpacity="0.75" />
            <circle cx="188" cy="132" r="3.6" fill={accentColor} fillOpacity="0.95" stroke="none" />

            {/* Orbiting satellites */}
            <circle cx="122" cy="144" r="2.6" fill={accentColor} fillOpacity="0.85" stroke="none" />
            <circle cx="122" cy="144" r="6" strokeWidth="0.75" strokeOpacity="0.3" />
            <circle cx="232" cy="106" r="2.2" fill={accentColor} fillOpacity="0.75" stroke="none" />
            <circle cx="156" cy="96" r="1.9" fill={accentColor} fillOpacity="0.65" stroke="none" />

            {/* Distant pinpoint stars */}
            <circle cx="104" cy="162" r="1.2" fill={accentColor} fillOpacity="0.55" stroke="none" />
            <circle cx="208" cy="74" r="1.3" fill={accentColor} fillOpacity="0.6" stroke="none" />
            <circle cx="222" cy="166" r="1.1" fill={accentColor} fillOpacity="0.45" stroke="none" />
          </g>
        )}

        {variant === "mesh" && (
          <g stroke={accentColor}>
            {/* Spatial nodal mesh */}
            <path
              d="M114 170 L146 138 L184 148 L224 126"
              strokeWidth="0.9"
              strokeOpacity="0.48"
            />
            <path
              d="M132 108 L168 102 L206 86 L234 102"
              strokeWidth="0.85"
              strokeOpacity="0.38"
            />
            <path
              d="M146 138 L168 102 L184 148 L206 86 L224 126"
              strokeWidth="0.85"
              strokeOpacity="0.45"
            />
            <path
              d="M114 170 L132 108 L146 138"
              strokeWidth="0.75"
              strokeOpacity="0.32"
            />
            <path
              d="M184 148 L204 172 L224 126"
              strokeWidth="0.8"
              strokeOpacity="0.38"
            />

            {/* Vertex nodes */}
            <circle cx="114" cy="170" r="1.8" fill={accentColor} fillOpacity="0.5" stroke="none" />
            <circle cx="132" cy="108" r="2" fill={accentColor} fillOpacity="0.6" stroke="none" />
            <circle cx="146" cy="138" r="2.7" fill={accentColor} fillOpacity="0.85" stroke="none" />
            <circle cx="168" cy="102" r="2.4" fill={accentColor} fillOpacity="0.75" stroke="none" />
            <circle cx="184" cy="148" r="3" fill={accentColor} fillOpacity="0.9" stroke="none" />
            <circle cx="184" cy="148" r="7.5" strokeWidth="0.8" strokeOpacity="0.3" />
            <circle cx="206" cy="86" r="2.1" fill={accentColor} fillOpacity="0.7" stroke="none" />
            <circle cx="224" cy="126" r="2.8" fill={accentColor} fillOpacity="0.85" stroke="none" />
            <circle cx="234" cy="102" r="1.8" fill={accentColor} fillOpacity="0.55" stroke="none" />
            <circle cx="204" cy="172" r="1.9" fill={accentColor} fillOpacity="0.55" stroke="none" />
          </g>
        )}
      </svg>
    </div>
  );
}
