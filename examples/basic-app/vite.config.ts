import { defineConfig } from "vite";
import viteReact from "@vitejs/plugin-react";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { purescriptTanStackStart } from "vite-plugin-purescript-start";

export default defineConfig({
  plugins: [
    purescriptTanStackStart({
      pursSrcDir: "src",
      pursOutputDir: "../../output",
      generatedDir: ".tanstack-purs",
      spagoCwd: "../..",
      spagoPackage: "basic-app",
    }),
    tanstackStart({
      srcDirectory: ".tanstack-purs",
    }),
    viteReact(),
  ],
});
