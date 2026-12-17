// Static output only: no server, no client JavaScript.
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://www.arthrokinetix.com",
  output: "static",
  trailingSlash: "never",
  build: { format: "directory" },
});
