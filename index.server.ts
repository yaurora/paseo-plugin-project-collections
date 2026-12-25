import type { PluginServerContext } from "@getpaseo/plugin/server";
import { scanSubRepos } from "./server/scan";
import { scanSubReposRpc } from "./shared/rpc";
import { collectionsConfig } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(collectionsConfig);
  server.handle(scanSubReposRpc, scanSubRepos);
  return () => {};
}
