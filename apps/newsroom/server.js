import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const port = process.env.PORT || "4322";
const astroCli = fileURLToPath(new URL("./node_modules/astro/astro.js", import.meta.url));
const child = spawn(process.execPath, [astroCli, "preview", "--host", "0.0.0.0", "--port", port], {
  cwd: fileURLToPath(new URL(".", import.meta.url)),
  env: process.env,
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("error", (error) => {
  console.error("Failed to start Astro Preview:", error);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = signal ? 1 : code ?? 1;
});
