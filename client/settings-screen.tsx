import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  useSettings,
  useTranslation,
  type PluginSurfaceProps,
  type SettingsState,
} from "@getpaseo/plugin/client";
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
import { messages } from "./messages";
import { ProjectSnapshotFallbacks, useAggregatedProjects } from "./use-project-keys";

type ReadySettings = Extract<SettingsState<typeof collectionsConfig.schema>, { status: "ready" }>;

function SettingsBody({
  settings,
  theme,
}: {
  settings: ReadySettings;
  theme: PluginSurfaceProps["theme"];
}) {
  const toast = useToast();
  const { t } = useTranslation(messages);
  const aggregated = useAggregatedProjects();
  const [manageState, setManageState] = useState<ManageModalState | null>(null);
  const sortOptions = useMemo<readonly { label: string; value: WorkspaceSortMode }[]>(
    () => [
      { label: t("settings.sortLastPrompt"), value: "lastPrompt" },
      { label: t("settings.sortCreated"), value: "created" },
      { label: t("settings.sortName"), value: "name" },
    ],
    [t],
  );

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
        toast.error(settings.saveError ?? t("settings.saveFailed"));
        void settings.reload();
      }
    },
    [settings, t, toast],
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

      <SettingsSection title={t("settings.displayPreferences")}>
        <SettingsCard>
          <SettingsSelect
            label={t("settings.workspaceSort")}
            value={settings.values.workspaceSort}
            options={sortOptions}
            disabled={settings.saving}
            onValueChange={(workspaceSort) => void savePatch({ workspaceSort })}
          />
          <SettingsSwitch
            label={t("settings.showBackground")}
            value={settings.values.showBackground}
            disabled={settings.saving}
            onValueChange={(showBackground) => void savePatch({ showBackground })}
          />
          <SettingsSwitch
            label={t("settings.showEmptyProjects")}
            value={settings.values.showEmptyProjects}
            disabled={settings.saving}
            onValueChange={(showEmptyProjects) => void savePatch({ showEmptyProjects })}
          />
          <SettingsSwitch
            label={t("settings.showEmptyTopLevel")}
            value={settings.values.showEmptyTopLevel}
            disabled={settings.saving}
            onValueChange={(showEmptyTopLevel) => void savePatch({ showEmptyTopLevel })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.explicitCollections")}>
        <SettingsCard>
          <SettingsAction
            label={t("settings.createOverride")}
            hint={t("settings.createOverrideHint")}
            actionLabel={t("settings.newAction")}
            disabled={settings.saving}
            onPress={() => setManageState({ mode: "create" })}
          />
          {settings.values.collections.length === 0 ? (
            <SettingsRow
              label={t("settings.noOverrides")}
              hint={t("settings.noOverridesHint")}
            />
          ) : (
            settings.values.collections.map((entry, index) => (
              <SettingsRow
                key={entry.id}
                label={entry.name}
                hint={t("settings.entryHint", {
                  roots: entry.rootBindings.length,
                  remotes: entry.childRemoteKeys.length,
                })}
              >
                <View style={styles.rowActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("settings.moveUpA11y", { name: entry.name })}
                    disabled={index === 0 || settings.saving}
                    onPress={() => void moveCollection(index, -1)}
                    style={styles.iconBtn}
                  >
                    <Icon name="ArrowUp" size={14} color={theme.colors.foregroundMuted} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("settings.moveDownA11y", { name: entry.name })}
                    disabled={index === settings.values.collections.length - 1 || settings.saving}
                    onPress={() => void moveCollection(index, 1)}
                    style={styles.iconBtn}
                  >
                    <Icon name="ArrowDown" size={14} color={theme.colors.foregroundMuted} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("settings.editA11y", { name: entry.name })}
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
                    accessibilityLabel={t("settings.deleteA11y", { name: entry.name })}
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
        <SettingsSection title={t("settings.excludedRoots")}>
          <SettingsCard>
            <SettingsAction
              label={t("settings.excludedCount", {
                count: settings.values.excludedAutoRootKeys.length,
              })}
              actionLabel={t("settings.restoreAll")}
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
        <Text style={mutedStyle}>{t("settings.persistedHint")}</Text>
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
  const { t } = useTranslation(messages);
  const textStyle = useMemo(
    () => ({ color: theme.colors.foreground, fontSize: theme.fontSize?.base ?? 14 }),
    [theme.colors.foreground, theme.fontSize?.base],
  );

  if (settings.status === "loading") {
    return (
      <View style={styles.stateBox}>
        <Text style={textStyle}>{t("settings.loading")}</Text>
      </View>
    );
  }
  if (settings.status !== "ready") {
    return (
      <SettingsSection title={t("plugin.name")}>
        <Text style={textStyle}>{settings.error}</Text>
        <SettingsAction
          label={t("settings.retryLoading")}
          actionLabel={t("common.reload")}
          onPress={settings.reload}
        />
        {settings.status === "invalid" ? (
          <SettingsAction
            label={t("settings.resetHostSettings")}
            actionLabel={t("common.reset")}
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
