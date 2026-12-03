import esbuild from "esbuild";

await esbuild.build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  outfile: "BP/scripts/main.js",
  format: "esm",
  platform: "neutral",
  target: "es2022",
  external: ["@minecraft/server", "@minecraft/server-ui", "@minecraft/server-gametest"],
  sourcemap: false,
  minify: false
});

console.log("Built BP/scripts/main.js cleanly.");
