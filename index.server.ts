import type { PluginServerContext } from "@getpaseo/plugin/server";
import { enrichCollectionSessionOpen } from "./server/collection-tool";
import { exportSessionFile } from "./server/export-file";
import { openInFileManager } from "./server/open-folder";
import { readProjectConfig, writeProjectConfig } from "./server/project-config";
import { scanSubRepos } from "./server/scan";
import {
  exportSessionFileRpc,
  openInFileManagerRpc,
  readProjectConfigRpc,
  scanSubReposRpc,
  writeProjectConfigRpc,
} from "./shared/rpc";
import { collectionsConfig } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(collectionsConfig);
  server.handle(scanSubReposRpc, scanSubRepos);
  server.handle(openInFileManagerRpc, openInFileManager);
  server.handle(exportSessionFileRpc, exportSessionFile);
  server.handle(readProjectConfigRpc, readProjectConfig);
  server.handle(writeProjectConfigRpc, writeProjectConfig);
  server.addHook("agent.open.before", async ({ request }) => {
    const patch = await enrichCollectionSessionOpen(request);
    if (!patch) return undefined;
    return {
      ...request,
      ...patch,
    };
  });
  return () => {};
}
