/**
 * Built-in shop themes.
 *
 * The active theme is stored in Settings (the shared database), not in the
 * browser. The root layout renders these tokens as a server-side <style> tag
 * and sets `data-theme` / `data-mode` on <html>, so one click in the admin
 * panel changes the storefront experience for every visitor on their next
 * request.
 *
 * Colours are semantic: components use Tailwind tokens (bg-bg, text-muted,
 * bg-accent, ...) rather than hard-coded colours, so every theme works
 * everywhere without touching individual pages.
 */

export type ThemeMode = "dark" | "light";

export interface ThemeColors {
  bg: string;
  surface: string;
  surface2: string;
  text: string;
  muted: string;
  line: string;
  accent: string;
  accentText: string;
  pine: string;
  mint: string;
  mintInk: string;
  coral: string;
  sky: string;
  violet: string;
  amber: string;
  rose: string;
  /** Reserved ambient token. The storefront no longer paints glows; transparent keeps a theme calm. */
  glow: string;
  shadow: string;
}

export interface ShopTheme {
  id: string;
  label: string;
  blurb: string;
  emoji: string;
  mode: ThemeMode;
  colors: ThemeColors;
}

export const THEMES: ShopTheme[] = [
  {
    id: "midnight",
    label: "Nocturne",
    blurb: "Soft rounded cards · graphite and mint · calm default",
    emoji: "🌙",
    mode: "dark",
    colors: {
      bg: "#090B0D",
      surface: "#111419",
      surface2: "#181D23",
      text: "#F4F7F5",
      muted: "#98A39E",
      line: "#252C31",
      accent: "#34D399",
      accentText: "#04130C",
      pine: "#0B1F18",
      mint: "#34D399",
      mintInk: "#04130C",
      coral: "#FF7A66",
      sky: "#6BB8FF",
      violet: "#B7A6FF",
      amber: "#F5C76A",
      rose: "#FF9BB0",
      glow: "transparent",
      shadow: "0 24px 64px -32px rgb(0 0 0 / 0.92)",
    },
  },
  {
    id: "porcelain",
    label: "Porcelain Paper",
    blurb: "Serif headlines · paper corners · warm terracotta",
    emoji: "📄",
    mode: "light",
    colors: {
      bg: "#F6F4EF",
      surface: "#FFFFFF",
      surface2: "#ECE8E0",
      text: "#1B1A18",
      muted: "#625E57",
      line: "#DED9CF",
      accent: "#B23A0E",
      accentText: "#FFFFFF",
      pine: "#12372E",
      mint: "#0F766E",
      mintInk: "#FFFFFF",
      coral: "#B91C1C",
      sky: "#0369A1",
      violet: "#6D28D9",
      amber: "#B45309",
      rose: "#BE123C",
      glow: "transparent",
      shadow: "0 18px 44px -28px rgb(63 42 22 / 0.18)",
    },
  },
  {
    id: "neon",
    label: "Neon Night City",
    blurb: "Near-black · cyan and magenta · high energy",
    emoji: "🌃",
    mode: "dark",
    colors: {
      bg: "#05060A",
      surface: "#0C0F17",
      surface2: "#121724",
      text: "#F2F7FF",
      muted: "#8C9AB8",
      line: "#1F2A44",
      accent: "#00F0FF",
      accentText: "#001014",
      pine: "#071A1F",
      mint: "#00FFA3",
      mintInk: "#001A12",
      coral: "#FF2E88",
      sky: "#00C2FF",
      violet: "#9D7CFF",
      amber: "#FFE45C",
      rose: "#FF5C8A",
      glow: "rgb(0 240 255 / 0.12)",
      shadow: "0 24px 70px -24px rgb(0 240 255 / 0.28)",
    },
  },
  {
    id: "vapor",
    label: "Vaporwave Mall",
    blurb: "Pill buttons · italic serif headlines · soft lavender",
    emoji: "🪩",
    mode: "dark",
    colors: {
      bg: "#1A0B2E",
      surface: "#26123F",
      surface2: "#341A52",
      text: "#FFF1FA",
      muted: "#C9A8D8",
      line: "#4A2A66",
      accent: "#FF6EC7",
      accentText: "#2A0A1E",
      pine: "#2B1645",
      mint: "#5EEAD4",
      mintInk: "#072A25",
      coral: "#FF9E64",
      sky: "#01CDFE",
      violet: "#C4B5FD",
      amber: "#FCD34D",
      rose: "#FB7185",
      glow: "rgb(255 110 199 / 0.16)",
      shadow: "0 24px 70px -24px rgb(255 110 199 / 0.35)",
    },
  },
  {
    id: "aurora",
    label: "Aurora Bloom",
    blurb: "Large organic corners · serif headlines · deep green",
    emoji: "🌌",
    mode: "dark",
    colors: {
      bg: "#04120F",
      surface: "#0A1E1A",
      surface2: "#112B25",
      text: "#EAFBF4",
      muted: "#91B8AC",
      line: "#1D3C34",
      accent: "#7CFFB2",
      accentText: "#03130B",
      pine: "#0A2A22",
      mint: "#34E0A1",
      mintInk: "#05231A",
      coral: "#FF8A80",
      sky: "#7C9CFF",
      violet: "#B9A7FF",
      amber: "#FFD166",
      rose: "#FF9EBB",
      glow: "rgb(124 255 178 / 0.1)",
      shadow: "0 24px 70px -24px rgb(52 224 161 / 0.24)",
    },
  },
  {
    id: "brutalist",
    label: "Concrete Brutalist",
    blurb: "Warm concrete · safety orange · high contrast",
    emoji: "🧱",
    mode: "light",
    colors: {
      bg: "#E8E4DC",
      surface: "#F5F2EC",
      surface2: "#D9D3C7",
      text: "#111111",
      muted: "#5C5A55",
      line: "#111111",
      accent: "#FF4D00",
      accentText: "#FFFFFF",
      pine: "#1B1B1B",
      mint: "#2F6B4F",
      mintInk: "#FFFFFF",
      coral: "#D7263D",
      sky: "#0057B8",
      violet: "#5B21B6",
      amber: "#B45309",
      rose: "#BE123C",
      glow: "transparent",
      shadow: "6px 6px 0 #111111",
    },
  },
  {
    id: "chrome",
    label: "Chrome Orbit",
    blurb: "Uppercase wide-tracked headlines · lilac on navy",
    emoji: "🪐",
    mode: "dark",
    colors: {
      bg: "#05070E",
      surface: "#0B0F1A",
      surface2: "#121827",
      text: "#EFF4FF",
      muted: "#9AA8C7",
      line: "#222B40",
      accent: "#C7D2FE",
      accentText: "#0A0E1A",
      pine: "#0A1420",
      mint: "#7DF9FF",
      mintInk: "#001A1F",
      coral: "#FF8FD8",
      sky: "#8AB4FF",
      violet: "#C4B5FD",
      amber: "#FFE29A",
      rose: "#FFA3C8",
      glow: "rgb(138 180 255 / 0.12)",
      shadow: "0 24px 80px -26px rgb(138 180 255 / 0.3)",
    },
  },
  {
    id: "arcade",
    label: "Retro Arcade",
    blurb: "Deep purple · coin yellow · playful",
    emoji: "🕹️",
    mode: "dark",
    colors: {
      bg: "#0B0716",
      surface: "#151024",
      surface2: "#211836",
      text: "#FFF7E8",
      muted: "#B9A9CC",
      line: "#3A2A5B",
      accent: "#FFE600",
      accentText: "#1A1400",
      pine: "#20163A",
      mint: "#4ADE80",
      mintInk: "#06210F",
      coral: "#FF2A71",
      sky: "#38BDF8",
      violet: "#B794F6",
      amber: "#FBBF24",
      rose: "#FF6BA8",
      glow: "rgb(255 230 0 / 0.08)",
      shadow: "0 24px 60px -24px rgb(255 230 0 / 0.2)",
    },
  },
];

export const DEFAULT_THEME_ID = "midnight";

export const THEME_IDS = THEMES.map((theme) => theme.id);

/** Old IDs kept readable so existing databases upgrade without a broken boot. */
const LEGACY_THEME_IDS: Record<string, string> = {
  solar: "brutalist",
  tropical: "chrome",
};

export function normalizeThemeId(id: string | null | undefined): string {
  if (!id) return DEFAULT_THEME_ID;
  const mapped = LEGACY_THEME_IDS[id] ?? id;
  return THEMES.some((theme) => theme.id === mapped) ? mapped : DEFAULT_THEME_ID;
}

/** Returns the requested theme, falling back to the safe dark default. */
export function getTheme(id: string | null | undefined): ShopTheme {
  const normalized = normalizeThemeId(id);
  return THEMES.find((theme) => theme.id === normalized) ?? THEMES[0];
}

/** Server-rendered CSS that makes the chosen theme global for every visitor. */
export function themeCss(theme: ShopTheme): string {
  const c = theme.colors;
  return `:root{--bg:${c.bg};--surface:${c.surface};--surface-2:${c.surface2};--text:${c.text};--muted:${c.muted};--line:${c.line};--accent:${c.accent};--accent-text:${c.accentText};--pine:${c.pine};--mint:${c.mint};--mint-ink:${c.mintInk};--coral:${c.coral};--sky:${c.sky};--violet:${c.violet};--amber:${c.amber};--rose:${c.rose};--glow:${c.glow};--shadow:${c.shadow};color-scheme:${theme.mode}}`;
}
