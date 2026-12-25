import { randomBytes } from "node:crypto";
import { readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import type { readProjectConfigRpc, writeProjectConfigRpc } from "../shared/rpc";

const CONFIG_FILENAME = "paseo.json";

export interface ProjectConfigFileMeta {
  filePath: string;
  exists: boolean;
  mtimeMs: number | null;
  size: number | null;
  raw: string;
}

async function resolveProjectConfigPath(rootPath: string): Promise<string> {
  const resolvedRoot = path.resolve(rootPath);
  const rootStat = await stat(resolvedRoot);
  if (!rootStat.isDirectory()) {
    throw new Error(`Project path is not a directory: ${resolvedRoot}`);
  }
  return path.join(resolvedRoot, CONFIG_FILENAME);
}

export async function readProjectConfig({
  rootPath,
}: RpcInput<typeof readProjectConfigRpc>): Promise<ProjectConfigFileMeta> {
  const filePath = await resolveProjectConfigPath(rootPath);
  try {
    const [fileStat, raw] = await Promise.all([stat(filePath), readFile(filePath, "utf8")]);
    return {
      filePath,
      exists: true,
      mtimeMs: fileStat.mtimeMs,
      size: fileStat.size,
      raw,
    };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT") {
      return {
        filePath,
        exists: false,
        mtimeMs: null,
        size: null,
        raw: "{}",
      };
    }
    throw error;
  }
}

export async function writeProjectConfig({
  rootPath,
  raw,
  expectedExists,
  expectedMtimeMs,
  expectedSize,
}: RpcInput<typeof writeProjectConfigRpc>): Promise<ProjectConfigFileMeta> {
  const filePath = await resolveProjectConfigPath(rootPath);

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Invalid JSON in ${CONFIG_FILENAME}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${CONFIG_FILENAME} must contain a JSON object at the root.`);
  }

  let currentStat: Awaited<ReturnType<typeof stat>> | null = null;
  try {
    currentStat = await stat(filePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code !== "ENOENT") throw error;
  }

  const currentlyExists = currentStat !== null;
  if (expectedExists !== currentlyExists) {
    throw new Error(
      `Conflict: ${CONFIG_FILENAME} was ${currentlyExists ? "created" : "deleted"} on disk. Reload before saving.`,
    );
  }
  if (currentStat !== null) {
    if (
      expectedMtimeMs !== null &&
      Math.abs(currentStat.mtimeMs - expectedMtimeMs) > 0.001
    ) {
      throw new Error(
        `Conflict: ${CONFIG_FILENAME} changed on disk since you opened it. Reload before saving.`,
      );
    }
    if (expectedSize !== null && currentStat.size !== expectedSize) {
      throw new Error(
        `Conflict: ${CONFIG_FILENAME} size changed on disk since you opened it. Reload before saving.`,
      );
    }
  }

  const formatted = `${JSON.stringify(parsed, null, 2)}\n`;
  const tempPath = path.join(
    path.dirname(filePath),
    `.${CONFIG_FILENAME}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
  );
  try {
    await writeFile(tempPath, formatted, "utf8");
    await rename(tempPath, filePath);
  } catch (error) {
    await unlink(tempPath).catch(() => {});
    throw error;
  }

  const nextStat = await stat(filePath);
  return {
    filePath,
    exists: true,
    mtimeMs: nextStat.mtimeMs,
    size: nextStat.size,
    raw: formatted,
  };
}
