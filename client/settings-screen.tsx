import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSettings, type PluginSurfaceProps, type SettingsState } from "@getpaseo/plugin/client";
import {
  Icon,
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { collectionsConfig, type WorkspaceSortMode } from "../shared/settings";
import { ManageCollectionModal, type ManageModalState } from "./manage-modal";
import { ProjectSnapshotFallbacks, useAggregatedProjects } from "./use-project-keys";

const SORT_OPTIONS: readonly { label: string; value: WorkspaceSortMode }[] = [
  { label: "Last prompt", value: "lastPrompt" },
  { label: "Created", value: "created" },
  { label: "Name", value: "name" },
];

type ReadySettings = Extract<SettingsState<typeof collectionsConfig.schema>, { status: "ready" }>;

function SettingsBody({
  settings,
  theme,
}: {
  settings: ReadySettings;
  theme: PluginSurfaceProps["theme"];
}) {
  const toast = useToast();
  const aggregated = useAggregatedProjects();
  const [manageState, setManageState] = useState<ManageModalState | null>(null);

  const textStyle = useMemo(
    () => ({ color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 12 }),
    [theme.colors.foreground, theme.fontSize?.sm],
  );
  const mutedStyle = useMemo(
    () => ({ color: theme.colors.foregroundMuted, fontSize: (theme.fontSize?.sm ?? 12) - 1 }),
    [theme.colors.foregroundMuted, theme.fontSize?.sm],
  );

  const savePatch = useCallback(
    async (patch: Partial<ReadySettings["values"]>) => {
      const ok = await settings.save({ ...settings.values, ...patch }, settings.revision);
      if (!ok) {
        toast.error(settings.saveError ?? "Failed to save settings");
        void settings.reload();
      }
    },
    [settings, toast],
  );

  const moveCollection = useCallback(
    async (index: number, delta: -1 | 1) => {
      const target = index + delta;
      const list = [...settings.values.collections];
      if (target < 0 || target >= list.length) return;
      const [item] = list.splice(index, 1);
      if (!item) return;
      list.splice(target, 0, item);
      await savePatch({ collections: list });
    },
    [savePatch, settings.values.collections],
  );

  const deleteCollection = useCallback(
    async (id: string) => {
      await savePatch({
        collections: settings.values.collections.filter((item) => item.id !== id),
      });
    },
    [savePatch, settings.values.collections],
  );

  const clearExcludedAutoRoots = useCallback(async () => {
    await savePatch({ excludedAutoRootKeys: [] });
  }, [savePatch]);

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <ProjectSnapshotFallbacks
        refs={aggregated.missingFallbackRefs}
        onMeta={aggregated.onFallbackMeta}
      />

      <SettingsSection title="Display preferences">
        <SettingsCard>
          <SettingsSelect
            label="Workspace sort"
            value={settings.values.workspaceSort}
            options={SORT_OPTIONS}
            disabled={settings.saving}
            onValueChange={(workspaceSort) => void savePatch({ workspaceSort })}
          />
          <SettingsSwitch
            label="Show background workspaces"
            value={settings.values.showBackground}
            disabled={settings.saving}
            onValueChange={(showBackground) => void savePatch({ showBackground })}
          />
          <SettingsSwitch
            label="Show empty sub-projects"
            value={settings.values.showEmptyProjects}
            disabled={settings.saving}
            onValueChange={(showEmptyProjects) => void savePatch({ showEmptyProjects })}
          />
          <SettingsSwitch
            label="Show empty top-level section"
            value={settings.values.showEmptyTopLevel}
            disabled={settings.saving}
            onValueChange={(showEmptyTopLevel) => void savePatch({ showEmptyTopLevel })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Explicit collections">
        <SettingsCard>
          <SettingsAction
            label="Create collection override"
            hint="Override auto-detected umbrella names, icons, or cross-host groupings"
            actionLabel="New"
            disabled={settings.saving}
            onPress={() => setManageState({ mode: "create" })}
          />
          {settings.values.collections.length === 0 ? (
            <SettingsRow
              label="No explicit overrides yet"
              hint="Umbrella folders with child repositories are detected automatically across hosts."
            />
          ) : (
            settings.values.collections.map((entry, index) => (
              <SettingsRow
                key={entry.id}
                label={entry.name}
                hint={`${entry.rootBindings.length} top-level binding(s), ${entry.childRemoteKeys.length} remote fingerprint(s)`}
              >
                <View style={styles.rowActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${entry.name} up`}
                    disabled={index === 0 || settings.saving}
                    onPress={() => void moveCollection(index, -1)}
                    style={styles.iconBtn}
                  >
                    <Icon name="ArrowUp" size={14} color={theme.colors.foregroundMuted} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${entry.name} down`}
                    disabled={index === settings.values.collections.length - 1 || settings.saving}
                    onPress={() => void moveCollection(index, 1)}
                    style={styles.iconBtn}
                  >
                    <Icon name="ArrowDown" size={14} color={theme.colors.foregroundMuted} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${entry.name}`}
                    disabled={settings.saving}
                    onPress={() =>
                      setManageState({
                        mode: "edit",
                        collection: {
                          id: entry.id,
                          configId: entry.id,
                          isExplicit: true,
                          displayName: entry.name,
                          icon: entry.icon,
                          color: entry.color,
                          topLevelPlacements: [],
                          subProjects: [],
                          childRemoteKeys: entry.childRemoteKeys,
                        },
                      })
                    }
                    style={styles.iconBtn}
                  >
                    <Icon name="Pencil" size={14} color={theme.colors.foregroundMuted} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${entry.name}`}
                    disabled={settings.saving}
                    onPress={() => void deleteCollection(entry.id)}
                    style={styles.iconBtn}
                  >
                    <Icon name="Trash2" size={14} color={theme.colors.statusDanger} />
                  </Pressable>
                </View>
              </SettingsRow>
            ))
          )}
        </SettingsCard>
      </SettingsSection>

      {settings.values.excludedAutoRootKeys.length > 0 ? (
        <SettingsSection title="Excluded auto-umbrella roots">
          <SettingsCard>
            <SettingsAction
              label={`${settings.values.excludedAutoRootKeys.length} root(s) excluded from auto-grouping`}
              actionLabel="Restore all"
              disabled={settings.saving}
              onPress={() => void clearExcludedAutoRoots()}
            />
          </SettingsCard>
        </SettingsSection>
      ) : null}

      {settings.saveError ? (
        <Text accessibilityRole="alert" style={[textStyle, { color: theme.colors.statusDanger }]}>
          {settings.saveError}
        </Text>
      ) : (
        <Text style={mutedStyle}>
          Changes are persisted on the daemon host and sync across connected devices.
        </Text>
      )}

      <ManageCollectionModal
        state={manageState}
        settings={settings}
        allProjects={aggregated.records}
        theme={theme}
        onClose={() => setManageState(null)}
      />
    </ScrollView>
  );
}

export function CollectionsSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(collectionsConfig);
  const textStyle = useMemo(
    () => ({ color: theme.colors.foreground, fontSize: theme.fontSize?.base ?? 14 }),
    [theme.colors.foreground, theme.fontSize?.base],
  );

  if (settings.status === "loading") {
    return (
      <View style={styles.stateBox}>
        <Text style={textStyle}>Loading project collection settings…</Text>
      </View>
    );
  }
  if (settings.status !== "ready") {
    return (
      <SettingsSection title="Project Collections">
        <Text style={textStyle}>{settings.error}</Text>
        <SettingsAction label="Retry loading" actionLabel="Reload" onPress={settings.reload} />
        {settings.status === "invalid" ? (
          <SettingsAction
            label="Reset host settings"
            actionLabel="Reset"
            onPress={settings.reset}
          />
        ) : null}
      </SettingsSection>
    );
  }
  return <SettingsBody settings={settings} theme={theme} />;
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  content: {
    paddingBottom: 24,
    gap: 12,
  },
  stateBox: {
    padding: 16,
  },
  rowActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  iconBtn: {
    padding: 4,
  },
});
