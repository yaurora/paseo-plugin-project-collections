import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openInFileManager } from "../server/open-folder";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("openInFileManager", () => {
  it("rejects missing paths", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-open-folder-"));
    tempDirs.push(root);
    const missing = path.join(root, "does-not-exist");

    await expect(openInFileManager({ path: missing })).rejects.toThrow(
      `Directory not found on daemon host: ${path.resolve(missing)}`,
    );
  });

  it("rejects regular files", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-open-folder-"));
    tempDirs.push(root);
    const filePath = path.join(root, "file.txt");
    await writeFile(filePath, "hello");

    await expect(openInFileManager({ path: filePath })).rejects.toThrow(
      `Path is not a directory: ${path.resolve(filePath)}`,
    );
  });
});
