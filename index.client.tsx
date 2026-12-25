import type { PluginClientContext, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { messages } from "./client/messages";
import { CollectionsSettingsScreen } from "./client/settings-screen";
import { CollectionsSidebarView } from "./client/sidebar-view";

export default function contribute(client: PluginClientContext) {
  function SidebarView(props: PluginSidebarViewProps) {
    return (
      <CollectionsSidebarView
        {...props}
        onSwitchDefaultSidebar={() => {
          void client.sidebarView.selectDefault();
        }}
      />
    );
  }

  const cleanups = [
    client.addSidebarView({
      id: "collections",
      title: messages.message("plugin.name"),
      description: messages.message("plugin.description"),
      Component: SidebarView,
    }),
    client.addSettingsScreen({
      id: "collections",
      title: messages.message("plugin.name"),
      icon: "FolderKanban",
      Component: CollectionsSettingsScreen,
    }),
    client.addAction({
      id: "toggle-sidebar",
      title: messages.message("plugin.toggleSidebar"),
      icon: "FolderKanban",
      context: "global",
      async run() {
        await client.sidebarView.toggle("collections");
      },
    }),
    client.addKeybinding({
      action: "toggle-sidebar",
      combo: "Mod+Shift+G",
    }),
    client.addCommandCenterItem({
      id: "toggle-sidebar-cmd",
      action: "toggle-sidebar",
      keywords: ["collection", "umbrella", "project", "sidebar"],
    }),
    client.addCommandCenterItem({
      id: "manage-collections-cmd",
      title: messages.message("plugin.manageCollections"),
      icon: "SlidersHorizontal",
      context: "global",
      keywords: ["collection", "project", "settings", "umbrella"],
      onSelect({ openSettings }) {
        openSettings("collections");
      },
    }),
  ];

  return () => {
    for (const cleanup of cleanups) {
      void cleanup();
    }
  };
}
