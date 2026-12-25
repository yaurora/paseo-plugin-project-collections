import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import type { exportSessionFileRpc } from "../shared/rpc";

function expandHome(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function validateFilename(filename: string): string {
  const trimmed = filename.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    trimmed.includes("..")
  ) {
    throw new Error(`Invalid export filename: ${filename}`);
  }
  if (path.basename(trimmed) !== trimmed) {
    throw new Error(`Invalid export filename: ${filename}`);
  }
  return trimmed;
}

export async function exportSessionFile({
  directory,
  filename,
  content,
}: RpcInput<typeof exportSessionFileRpc>): Promise<{ filePath: string; byteLength: number }> {
  const safeName = validateFilename(filename);
  const resolvedDir = path.resolve(expandHome(directory));
  await mkdir(resolvedDir, { recursive: true });

  const filePath = path.join(resolvedDir, safeName);
  const tempPath = path.join(
    resolvedDir,
    `.${safeName}.${process.pid}.${Date.now()}.tmp`,
  );
  const bytes = Buffer.from(content, "utf8");

  try {
    await writeFile(tempPath, bytes);
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }

  return { filePath, byteLength: bytes.byteLength };
}
