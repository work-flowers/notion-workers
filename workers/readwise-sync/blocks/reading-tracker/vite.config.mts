import { join } from "node:path"
import react from "@vitejs/plugin-react"
import autoprefixer from "autoprefixer"
import tailwindcss from "tailwindcss"
import { defineConfig } from "vite"

import tailwindConfig from "./tailwind.config.ts"

// `.mts` and the pinned `root` are both explained in docs/custom-blocks.md.
// Tailwind is wired up here rather than in a postcss.config file so its content
// globs don't depend on the directory vite is started from.
export default defineConfig({
	root: import.meta.dirname,
	plugins: [react()],
	resolve: { alias: { "@": join(import.meta.dirname, "src") } },
	css: {
		postcss: {
			plugins: [
				tailwindcss({
					...tailwindConfig,
					content: [
						join(import.meta.dirname, "index.html"),
						join(import.meta.dirname, "src/**/*.{ts,tsx}"),
					],
				}),
				autoprefixer(),
			],
		},
	},
})
