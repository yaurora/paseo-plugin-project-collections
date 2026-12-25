import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readProjectConfig, writeProjectConfig } from "../server/project-config";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("project-config", () => {
  it("returns empty default payload when paseo.json does not exist yet", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-cfg-"));
    tempDirs.push(root);

    const result = await readProjectConfig({ rootPath: root });
    expect(result.exists).toBe(false);
    expect(result.mtimeMs).toBeNull();
    expect(result.size).toBeNull();
    expect(result.raw).toBe("{}");
  });

  it("writes paseo.json atomically and detects stale-write conflicts", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-cfg-"));
    tempDirs.push(root);

    const initial = await readProjectConfig({ rootPath: root });
    const written = await writeProjectConfig({
      rootPath: root,
      raw: JSON.stringify({
        worktree: { setup: "npm install", teardownTimeoutMs: 5000 },
        scripts: { dev: "npm run dev" },
      }),
      expectedExists: initial.exists,
      expectedMtimeMs: initial.mtimeMs,
      expectedSize: initial.size,
    });

    expect(written.exists).toBe(true);
    expect(written.mtimeMs).not.toBeNull();
    const diskRaw = await readFile(path.join(root, "paseo.json"), "utf8");
    expect(JSON.parse(diskRaw).scripts.dev).toBe("npm run dev");

    // Simulate external modification.
    await writeFile(
      path.join(root, "paseo.json"),
      JSON.stringify({ scripts: { dev: "pnpm dev" } }, null, 2),
      "utf8",
    );

    await expect(
      writeProjectConfig({
        rootPath: root,
        raw: JSON.stringify({ scripts: { dev: "stale" } }),
        expectedExists: true,
        expectedMtimeMs: written.mtimeMs,
        expectedSize: written.size,
      }),
    ).rejects.toThrow(/Conflict/);
  });

  it("rejects invalid JSON and non-object roots", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-cfg-"));
    tempDirs.push(root);

    await expect(
      writeProjectConfig({
        rootPath: root,
        raw: "{not json",
        expectedExists: false,
        expectedMtimeMs: null,
        expectedSize: null,
      }),
    ).rejects.toThrow(/Invalid JSON/);

    await expect(
      writeProjectConfig({
        rootPath: root,
        raw: "[]",
        expectedExists: false,
        expectedMtimeMs: null,
        expectedSize: null,
      }),
    ).rejects.toThrow(/JSON object/);
  });
});
