/** @type {import('tailwindcss').Config} */
module.exports = {
  presets: [require("nativewind/preset")],
  content: ["./App.tsx", "./index.ts", "./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        background: "#fbfaff",
        surface: "#ffffff",
        text: "#17132d",
        muted: "#736f8a",
        border: "rgba(63, 43, 143, 0.13)",
        user: "#eee9ff",
        selected: "#f0ebff",
        accent: "#5630dc",
        success: "#4d39aa",
        warning: "#9a5a11",
        "warning-bg": "#fff8ec",
        error: "#b42363",
        code: "#f6f4ff",
      },
    },
  },
  plugins: [],
};
