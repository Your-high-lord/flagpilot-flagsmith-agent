import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restoreDemoRuntimeState, RUNTIME_STATE_PATHS } from "../scripts/restore-demo-runtime-state.mjs";

const pagesBaseUrl = "https://example.github.io/flagpilot/";

test("restores all published runtime state before a new Pages artifact is uploaded", async () => {
  const directory = await mkdtemp(join(tmpdir(), "flagpilot-runtime-"));
  const values = new Map(RUNTIME_STATE_PATHS.map((path) => [path, JSON.stringify({ path, preserved: true })]));
  const requested = [];
  try {
    const result = await restoreDemoRuntimeState({
      pagesBaseUrl,
      demoDirectory: directory,
      fetchImpl: async (url, options) => {
        requested.push({ url: String(url), options });
        const path = new URL(url).pathname.replace("/flagpilot/", "");
        return {
          status: 200,
          ok: true,
          text: async () => values.get(path),
        };
      },
    });
    assert.deepEqual(result.restored, [...RUNTIME_STATE_PATHS]);
    assert.deepEqual(result.missing, []);
    assert.equal(requested.length, RUNTIME_STATE_PATHS.length);
    for (const path of RUNTIME_STATE_PATHS) {
      const saved = JSON.parse(await readFile(join(directory, path), "utf8"));
      assert.equal(saved.preserved, true);
      const request = requested.find((item) => new URL(item.url).pathname.endsWith(path));
      assert.ok(request);
      assert.equal(request.options.cache, "no-store");
      assert.equal(new URL(request.url).searchParams.has("_restore"), true);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("allows a first deployment when no dynamic state files have been published yet", async () => {
  const directory = await mkdtemp(join(tmpdir(), "flagpilot-runtime-empty-"));
  try {
    const result = await restoreDemoRuntimeState({
      pagesBaseUrl,
      demoDirectory: directory,
      fetchImpl: async () => ({ status: 404, ok: false, text: async () => "not found" }),
    });
    assert.deepEqual(result.restored, []);
    assert.deepEqual(result.missing, [...RUNTIME_STATE_PATHS]);
    await assert.rejects(stat(join(directory, "data", "latest-provisioning.json")));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("fails closed on transient Pages errors instead of silently wiping state", async () => {
  const directory = await mkdtemp(join(tmpdir(), "flagpilot-runtime-error-"));
  try {
    await assert.rejects(
      restoreDemoRuntimeState({
        pagesBaseUrl,
        demoDirectory: directory,
        fetchImpl: async () => ({ status: 503, ok: false, text: async () => "unavailable" }),
      }),
      /Refusing to deploy a site that may erase it/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("fails closed when a published state file is malformed", async () => {
  const directory = await mkdtemp(join(tmpdir(), "flagpilot-runtime-json-"));
  try {
    await assert.rejects(
      restoreDemoRuntimeState({
        pagesBaseUrl,
        demoDirectory: directory,
        fetchImpl: async () => ({ status: 200, ok: true, text: async () => "<html>not JSON</html>" }),
      }),
      /not valid JSON/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
