import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" deixa o app funcionar em qualquer pasta (GitHub Pages, Netlify, etc.)
export default defineConfig({
  base: "./",
  plugins: [react()],
});
