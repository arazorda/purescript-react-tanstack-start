import { defineConfig } from "vite";
import viteReact from "@vitejs/plugin-react";
import { purescriptTanStackStart } from "vite-plugin-purescript-start";

const useEs = process.env.PURS_BACKEND_ES === "1";

export default defineConfig({
  plugins: [
    purescriptTanStackStart({
      pursSrcDir: "src",
      pursOutputDir: useEs ? "../../output-es" : "../../output",
      generatedDir: useEs ? ".tanstack-purs/es" : ".tanstack-purs",
      spagoCwd: "../..",
      spagoPackage: "basic-app",
      // The app's own build, run at the start and after each change to a .purs file.
      ...(useEs && { buildCommand: "spago build -p basic-app && pnpm exec purs-backend-es build" }),
    }),
    viteReact(),
  ],
});
