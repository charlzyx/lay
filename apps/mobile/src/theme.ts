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

const light: Colors = {
  background: "#fbfaff",
  surface: "#ffffff",
  text: "#17132d",
  muted: "#736f8a",
  border: "rgba(63, 43, 143, 0.13)",
  userBubble: "#eee9ff",
  selected: "#f0ebff",
  accent: "#5630dc",
  success: "#4d39aa",
  warning: "#9a5a11",
  warningBackground: "#fff8ec",
  error: "#b42363",
  codeBackground: "#f6f4ff",
};

const dark: Colors = {
  background: "#121020",
  surface: "#1e1a33",
  text: "#f7f5ff",
  muted: "#aaa4c1",
  border: "#383151",
  userBubble: "#31255d",
  selected: "#2b2449",
  accent: "#a78bfa",
  success: "#b7a5ff",
  warning: "#f4bd65",
  warningBackground: "#302514",
  error: "#fb84ae",
  codeBackground: "#171426",
};

export const palettes = { light, dark };

export const ColorContext = createContext<Colors>(light);

export function useColors(): Colors {
  return useContext(ColorContext);
}
