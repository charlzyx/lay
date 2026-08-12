import { createContext, useContext } from "react";

export type Colors = {
  background: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  userBubble: string;
  selected: string;
  accent: string;
  success: string;
  warning: string;
  warningBackground: string;
  error: string;
  codeBackground: string;
};

export const radii = {
  input: 10,
  button: 12,
  chip: 10,
  pill: 999,
} as const;

export type AccentTheme = {
  key: string;
  name: string;
  light: { accent: string; userBubble: string; selected: string; border: string };
  dark: { accent: string; userBubble: string; selected: string; border: string };
};

export const accentThemes: AccentTheme[] = [
  {
    key: "purple",
    name: "紫罗兰",
    light: { accent: "#5630dc", userBubble: "#eee9ff", selected: "#f0ebff", border: "rgba(63,43,143,0.13)" },
    dark: { accent: "#a78bfa", userBubble: "#31255d", selected: "#2b2449", border: "#383151" },
  },
  {
    key: "blue",
    name: "天蓝",
    light: { accent: "#2563eb", userBubble: "#e3edff", selected: "#e8f0ff", border: "rgba(37,99,235,0.14)" },
    dark: { accent: "#7cb4ff", userBubble: "#23365c", selected: "#1e2c47", border: "#34466b" },
  },
  {
    key: "green",
    name: "翡翠",
    light: { accent: "#059669", userBubble: "#e0f5ec", selected: "#e6f7f0", border: "rgba(5,150,105,0.14)" },
    dark: { accent: "#5eead4", userBubble: "#1d3b33", selected: "#1a332d", border: "#2f4a42" },
  },
  {
    key: "orange",
    name: "琥珀",
    light: { accent: "#ea580c", userBubble: "#fdeee2", selected: "#fdf1e8", border: "rgba(234,88,12,0.15)" },
    dark: { accent: "#fb923c", userBubble: "#47280f", selected: "#3a2210", border: "#5a3a1e" },
  },
  {
    key: "pink",
    name: "蔷薇",
    light: { accent: "#db2777", userBubble: "#fde7f0", selected: "#fceaf2", border: "rgba(219,39,119,0.14)" },
    dark: { accent: "#f472b6", userBubble: "#4a2036", selected: "#3d1c2e", border: "#5c2a43" },
  },
  {
    key: "teal",
    name: "青碧",
    light: { accent: "#0d9488", userBubble: "#dcf3f1", selected: "#e2f5f4", border: "rgba(13,148,136,0.14)" },
    dark: { accent: "#2dd4bf", userBubble: "#143b37", selected: "#12322e", border: "#1f4a45" },
  },
];

const baseLight: Omit<Colors, "accent" | "userBubble" | "selected" | "border"> = {
  background: "#fbfaff",
  surface: "#ffffff",
  text: "#17132d",
  muted: "#736f8a",
  success: "#2f9e62",
  warning: "#9a5a11",
  warningBackground: "#fff8ec",
  error: "#b42363",
  codeBackground: "#f6f4ff",
};

const baseDark: Omit<Colors, "accent" | "userBubble" | "selected" | "border"> = {
  background: "#121020",
  surface: "#1e1a33",
  text: "#f7f5ff",
  muted: "#aaa4c1",
  success: "#7bd99b",
  warning: "#f4bd65",
  warningBackground: "#302514",
  error: "#fb84ae",
  codeBackground: "#171426",
};

export function makePalettes(key: string, customHex?: string): { light: Colors; dark: Colors } {
  if (key === "custom" && customHex) {
    return {
      light: {
        ...baseLight,
        accent: customHex,
        userBubble: alpha(customHex, 0.14),
        selected: alpha(customHex, 0.09),
        border: alpha(customHex, 0.2),
      },
      dark: {
        ...baseDark,
        accent: shade(customHex, 0.32),
        userBubble: alpha(customHex, 0.24),
        selected: alpha(customHex, 0.18),
        border: alpha(customHex, 0.38),
      },
    };
  }
  const theme = accentThemes.find((t) => t.key === key) ?? accentThemes[0];
  return {
    light: {
      ...baseLight,
      accent: theme.light.accent,
      userBubble: theme.light.userBubble,
      selected: theme.light.selected,
      border: theme.light.border,
    },
    dark: {
      ...baseDark,
      accent: theme.dark.accent,
      userBubble: theme.dark.userBubble,
      selected: theme.dark.selected,
      border: theme.dark.border,
    },
  };
}

export const palettes = makePalettes("purple");

export const ColorContext = createContext<Colors>(palettes.light);

export function useColors(): Colors {
  return useContext(ColorContext);
}

export function alpha(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

// mix > 0 混白提亮，mix < 0 混黑压暗，0~1 控制比例。
export function shade(hex: string, mix: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const t = Math.min(Math.abs(mix), 1);
  const target = mix > 0 ? 255 : 0;
  const nr = Math.round(r + (target - r) * t);
  const ng = Math.round(g + (target - g) * t);
  const nb = Math.round(b + (target - b) * t);
  return `rgb(${nr}, ${ng}, ${nb})`;
}
