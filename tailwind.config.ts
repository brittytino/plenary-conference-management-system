import type { Config } from "tailwindcss";

const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        canvas: v("canvas"), card: v("card"), raised: v("raised"), ink: v("ink"), muted: v("muted"), line: v("line"),
        rail: v("rail"), a1: v("a1"), a2: v("a2"), tile: v("tile"), good: v("good"), bad: v("bad"), wait: v("wait"),
        solid: v("solid"), onsolid: v("onsolid"),
      },
      fontFamily: { sans: ["Manrope Variable", "system-ui", "sans-serif"] },
      borderRadius: { card: "2rem" },
    },
  },
  plugins: [],
} satisfies Config;
