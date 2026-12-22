import { defineConfig } from "vite";
import viteReact from "@vitejs/plugin-react";
import { purescriptTanStackStart } from "vite-plugin-purescript-start";

const useEs = process.env.PURS_BACKEND_ES === "1";

export default defineConfig({
  plugins: [
    purescriptTanStackStart({
      generatedDir: useEs ? ".tanstack-purs/es" : ".tanstack-purs",
      spagoPackage: "basic-app",
      ...(useEs && { pursOutputDir: "../../output-es", buildCommand: "spago build -p basic-app && pnpm exec purs-backend-es build" }),
    }),
    viteReact(),
  ],
});
