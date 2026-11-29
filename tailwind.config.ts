import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#0B0F19",
        surface: "#111827",
        surfaceHover: "#1A2234",
        card: "#161F30",
        cardHover: "#1D283E",
        accent: "#8B5CF6",
        accentHover: "#7C3AED",
        accentLight: "#A78BFA",
        ok: "#10B981",
        warn: "#F59E0B",
        bad: "#EF4444",
        mute: "#94A3B8",
      },
      boxShadow: {
        glow: "0 0 25px -5px rgba(139, 92, 246, 0.25)",
        card: "0 4px 20px -2px rgba(0, 0, 0, 0.35)",
        cardHover: "0 8px 30px -4px rgba(0, 0, 0, 0.45)",
      },
    },
  },
  plugins: [],
} satisfies Config;
