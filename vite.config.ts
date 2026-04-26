import { defineConfig } from "vite";
import dts from "vite-plugin-dts";
import { resolve } from "path";

export default defineConfig({
  build: {
    lib: {
      entry: resolve(process.cwd(), "src/index.ts"),
      name: "StepScheduler",
      fileName: "step-scheduler",
      formats: ["es", "umd"]
    },
    rollupOptions: {
      external: [],
      output: {
        globals: {}
      }
    },
    cssCodeSplit: false
  },
  plugins: [
    dts({
      include: ["src/index.ts", "src/types.ts"],
      exclude: ["src/**/*.css"]
    })
  ],
  css: {
    devSourcemap: true
  }
});
