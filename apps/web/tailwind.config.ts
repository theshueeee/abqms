import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      // Tailwind's defaults, except inside .patient-text (globals.css), which sets larger sizes.
      fontSize: {
        xs: ["var(--text-xs, 0.75rem)", { lineHeight: "var(--leading-xs, 1rem)" }],
        sm: ["var(--text-sm, 0.875rem)", { lineHeight: "var(--leading-sm, 1.25rem)" }],
        base: ["var(--text-base, 1rem)", { lineHeight: "var(--leading-base, 1.5rem)" }],
        lg: ["var(--text-lg, 1.125rem)", { lineHeight: "var(--leading-lg, 1.75rem)" }],
        xl: ["var(--text-xl, 1.25rem)", { lineHeight: "var(--leading-xl, 1.75rem)" }],
      },
      colors: {
        brand: {
          DEFAULT: "#173d35",
          dark: "#102e28",
          pale: "#eaf4e5",
          lime: "#cfff72",
        },
      },
      boxShadow: {
        card: "0 18px 50px rgba(24, 33, 31, 0.08)",
      },
      borderRadius: {
        "4xl": "2rem",
      },
    },
  },
  plugins: [],
};

export default config;
