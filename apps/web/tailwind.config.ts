import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      // Larger than Tailwind's defaults, for readers with weak eyesight. The printed report sets the variables (globals.css).
      fontSize: {
        xs: ["var(--text-xs, 0.875rem)", { lineHeight: "var(--leading-xs, 1.25rem)" }],
        sm: ["var(--text-sm, 1rem)", { lineHeight: "var(--leading-sm, 1.5rem)" }],
        base: ["var(--text-base, 1.125rem)", { lineHeight: "var(--leading-base, 1.75rem)" }],
        lg: ["var(--text-lg, 1.25rem)", { lineHeight: "var(--leading-lg, 1.75rem)" }],
        xl: ["var(--text-xl, 1.375rem)", { lineHeight: "var(--leading-xl, 1.875rem)" }],
      },
    },
  },
  plugins: [],
};

export default config;
