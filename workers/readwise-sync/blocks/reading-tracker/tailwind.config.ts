import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

// The reading page's theme, minus what only its other tabs use.

export default {
  darkMode: ["class"],
  content: [], // set in vite.config.mts
  theme: {
    extend: {
      fontFamily: {
        sans: ["Barlow Semi Condensed", "Arial Narrow", "system-ui", "sans-serif"],
        display: ["Gloock", "Georgia", "serif"],
      },
      // The body face is condensed, so the small sizes run a little larger than Tailwind's.
      fontSize: {
        xs: ["0.8125rem", "1.125rem"],
        sm: ["0.9375rem", "1.3rem"],
      },
      colors: {
        star: "hsl(var(--star))",
        paper: { DEFAULT: "hsl(var(--paper))", muted: "hsl(var(--paper-muted))" },
        calendar: "hsl(var(--calendar))",
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [animate],
} satisfies Config;
