import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

export const RUNTIME_STATE_PATHS = [
  "data/latest-proposal.json",
  "data/latest-provisioning.json",
  "reports/latest.json",
];

export async function restoreDemoRuntimeState({
  pagesBaseUrl,
  demoDirectory,
  fetchImpl = globalThis.fetch,
}) {
  if (typeof fetchImpl !== "function") throw new Error("A fetch implementation is required.");
  const base = new URL(pagesBaseUrl);
  if (base.protocol !== "https:" && base.hostname !== "localhost" && base.hostname !== "127.0.0.1") {
    throw new Error("The published Pages state URL must use HTTPS.");
  }
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  const root = resolve(demoDirectory);
  const restored = [];
  const missing = [];

  for (const relativePath of RUNTIME_STATE_PATHS) {
    const url = new URL(relativePath, base);
    url.searchParams.set("_restore", String(Date.now()));
    const response = await fetchImpl(url, {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });

    if (response.status === 404) {
      missing.push(relativePath);
      continue;
    }
    if (!response.ok) {
      throw new Error(`Could not preserve published runtime state '${relativePath}' (HTTP ${response.status}). Refusing to deploy a site that may erase it.`);
    }

    const raw = await response.text();
    let value;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error(`Published runtime state '${relativePath}' is not valid JSON. Refusing to overwrite it.`);
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`Published runtime state '${relativePath}' must be a JSON object. Refusing to overwrite it.`);
    }

    const destination = resolve(root, ...relativePath.split("/"));
    if (destination !== root && !destination.startsWith(root + sep)) {
      throw new Error(`Unsafe runtime state destination: ${relativePath}`);
    }
    await mkdir(dirname(destination), { recursive: true });
    const temporary = destination + `.restore-${process.pid}.tmp`;
    try {
      await writeFile(temporary, raw.endsWith("\n") ? raw : raw + "\n", "utf8");
      await rename(temporary, destination);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
    restored.push(relativePath);
  }

  return { restored, missing };
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY || "Your-high-lord/flagpilot-flagsmith-agent";
  const [owner, name, extra] = repository.split("/");
  if (!owner || !name || extra) throw new Error("GITHUB_REPOSITORY must use owner/repository format.");
  const pagesBaseUrl = process.env.FLAGPILOT_PAGES_URL || `https://${owner}.github.io/${name}/`;
  const result = await restoreDemoRuntimeState({
    pagesBaseUrl,
    demoDirectory: resolve("demo"),
  });
  console.log("Preserved published FlagPilot state:", result.restored.length ? result.restored.join(", ") : "no existing state files");
  if (result.missing.length) console.log("No previously published state for:", result.missing.join(", "));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
