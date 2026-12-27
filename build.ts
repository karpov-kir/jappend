import { $ } from "bun";
import { readdir, rename, rm } from "node:fs/promises";
import path from "node:path";

await build();
await moveFiles();
await formatDist();

async function build() {
  await rm("dist", { recursive: true, force: true });
  await $`npx tsc --project tsconfig.types.json`;
}

async function moveFiles() {
  const distSrcDir = "dist/src";
  const files = await readdir(distSrcDir);
  for (const file of files) {
    await rename(path.join(distSrcDir, file), path.join("dist", file));
  }
  await rm(distSrcDir, { recursive: true });
}

/**
 * Formats the built JS and declaration files with oxfmt. oxfmt skips the git-ignored `dist` when it
 * walks a directory, so the function names each file.
 */
async function formatDist() {
  const files = await readdir("dist", { recursive: true });
  const builtFiles = files
    .filter((file) => /\.(js|ts)$/.test(file))
    .map((file) => path.join("dist", file));
  await $`oxfmt ${builtFiles}`;
}
