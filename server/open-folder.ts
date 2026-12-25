import { stat } from "node:fs/promises";
import path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import { execCommand } from "@getpaseo/plugin/server";
import type { openInFileManagerRpc } from "../shared/rpc";

const OPEN_TIMEOUT_MS = 5000;

export async function openInFileManager({
  path: targetPath,
}: RpcInput<typeof openInFileManagerRpc>): Promise<{ ok: true }> {
  const resolved = path.resolve(targetPath);
  const info = await stat(resolved).catch(() => {
    throw new Error(`Directory not found on daemon host: ${resolved}`);
  });
  if (!info.isDirectory()) {
    throw new Error(`Path is not a directory: ${resolved}`);
  }

  if (process.platform === "darwin") {
    await execCommand("open", [resolved], { shell: false, timeout: OPEN_TIMEOUT_MS });
  } else if (process.platform === "win32") {
    await execCommand("explorer.exe", [resolved], { shell: false, timeout: OPEN_TIMEOUT_MS });
  } else {
    await execCommand("xdg-open", [resolved], { shell: false, timeout: OPEN_TIMEOUT_MS });
  }
  return { ok: true };
}
