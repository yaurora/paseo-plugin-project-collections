import type { PluginServerContext } from "@getpaseo/plugin/server";
import { openInFileManager } from "./server/open-folder";
import { scanSubRepos } from "./server/scan";
import { openInFileManagerRpc, scanSubReposRpc } from "./shared/rpc";
import { collectionsConfig } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(collectionsConfig);
  server.handle(scanSubReposRpc, scanSubRepos);
  server.handle(openInFileManagerRpc, openInFileManager);
  return () => {};
}
