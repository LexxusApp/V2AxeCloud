import { build } from "esbuild";
await build({
  entryPoints: ["design-systems/menu-local-20261029/PresenceVisitor.tsx"],
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2022",
  outfile: "api/assets/presence/portal.js",
  loader: { ".png": "dataurl" },
  define: { "process.env.NODE_ENV": '"production"' },
});
