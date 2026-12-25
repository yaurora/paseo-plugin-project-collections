import type { PluginServerContext } from "@getpaseo/plugin/server";
import { exportSessionFile } from "./server/export-file";
import { openInFileManager } from "./server/open-folder";
import { scanSubRepos } from "./server/scan";
import {
  exportSessionFileRpc,
  openInFileManagerRpc,
  scanSubReposRpc,
} from "./shared/rpc";
import { collectionsConfig } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(collectionsConfig);
  server.handle(scanSubReposRpc, scanSubRepos);
  server.handle(openInFileManagerRpc, openInFileManager);
  server.handle(exportSessionFileRpc, exportSessionFile);
  return () => {};
}
