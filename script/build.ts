import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { generateSeoPages } from "./../vite-plugin-seo-pages";
import { rm, readFile, writeFile } from "fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { frontendEntry } from "../scripts/deployment-contract.mjs";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "@neondatabase/serverless",
  "axios",
  "connect-pg-simple",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "memorystore",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "passport",
  "passport-local",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
];

function releaseRevision() {
  const fromProvider = [
    process.env.VERCEL_GIT_COMMIT_SHA,
    process.env.CF_PAGES_COMMIT_SHA,
    process.env.BUILD_REVISION,
    process.env.GITHUB_SHA,
  ].find((candidate): candidate is string => typeof candidate === "string" && /^[a-f0-9]{40}$/.test(candidate));
  if (fromProvider) return fromProvider;
  try {
    const git = (args: string[]) => execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (git(["status", "--porcelain"])) return null;
    const current = git(["rev-parse", "HEAD"]);
    return /^[a-f0-9]{40}$/.test(current) ? current : null;
  } catch {
    return null;
  }
}

async function buildAll() {
  await rm("dist", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild();
  console.log("generating SEO pages...");
  const publicDir = path.resolve(import.meta.dirname, "..", "dist", "public");
  await generateSeoPages(publicDir);
  const entry = frontendEntry(await readFile(path.join(publicDir, "index.html"), "utf8"));
  if (!entry) throw new Error("No se encontró la entrada del frontend compilado.");
  await writeFile(path.join(publicDir, "release-revision.json"),
    JSON.stringify({ revision: releaseRevision(), entry }) + "\n");

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
