import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  getPaseoClient,
  usePaseo,
  useTranslation,
  type PluginSidebarViewProps,
  type ProjectRef,
} from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  ProjectIcon,
  ScrollView,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import {
  extractRemoteKey,
  normalizePathForContainment,
  projectBindingKey,
  type HostProjectRecord,
  type LogicalCollection,
} from "../shared/aggregate";
import { formatScanError, sortSubRepos } from "../shared/directory-tree";
import type { ScannedSubRepo } from "../shared/rpc";
import { messages } from "./messages";
import { pickScanPlacement, type SubReposCache } from "./use-sub-repos";

export type CreateModalTarget =
  | { kind: "collection"; collection: LogicalCollection }
  | { kind: "placements"; label: string; placements: readonly HostProjectRecord[] }
  | {
      kind: "directory";
      label: string;
      hostId: string;
      hostLabel: string;
      rootPath: string;
      isGit?: boolean;
    };

interface HostPickerStep {
  label: string;
  placements: readonly HostProjectRecord[];
}

interface DrillFrame {
  label: string;
  hostId: string;
  hostLabel: string;
  rootPath: string;
  isGit: boolean;
}

function buildCreateTargetKey(target: CreateModalTarget): string {
  if (target.kind === "collection") return `collection:${target.collection.id}`;
  if (target.kind === "directory") return `dir:${target.hostId}:${target.rootPath}`;
  return `placements:${target.label}:${target.placements.map((p) => projectBindingKey(p.hostId, p.projectId)).join(",")}`;
}

function resolveRootScanFrame(
  target: CreateModalTarget,
  activeHostId: string | null,
  scanCache: SubReposCache,
): DrillFrame | null {
  if (target.kind === "directory") {
    return {
      label: target.label,
      hostId: target.hostId,
      hostLabel: target.hostLabel,
      rootPath: target.rootPath,
      isGit: Boolean(target.isGit),
    };
  }
  if (target.kind === "collection") {
    const candidate = pickScanPlacement(target.collection.topLevelPlacements, activeHostId, scanCache);
    if (!candidate?.isHostOnline) return null;
    return {
      label: target.collection.displayName,
      hostId: candidate.hostId,
      hostLabel: candidate.hostLabel,
      rootPath: candidate.rootPath,
      isGit: candidate.kind === "git",
    };
  }
  const online = target.placements.filter((p) => p.isHostOnline);
  if (online.length !== 1) return null;
  const only = online[0]!;
  return {
    label: target.label,
    hostId: only.hostId,
    hostLabel: only.hostLabel,
    rootPath: only.rootPath,
    isGit: only.kind === "git",
  };
}

function buildCollectionRegisteredSets(target: CreateModalTarget): {
  paths: Set<string>;
  remotes: Set<string>;
} {
  const paths = new Set<string>();
  const remotes = new Set<string>();
  if (target.kind !== "collection") return { paths, remotes };
  for (const p of target.collection.topLevelPlacements) {
    paths.add(normalizePathForContainment(p.rootPath));
  }
  for (const sub of target.collection.subProjects) {
    for (const p of sub.placements) {
      paths.add(normalizePathForContainment(p.rootPath));
    }
  }
  for (const remote of target.collection.childRemoteKeys) {
    const normalized = extractRemoteKey(remote);
    if (normalized) remotes.add(normalized);
  }
  return { paths, remotes };
}

function CreateModalNavBar({
  hostStep,
  drillStack,
  rootTitle,
  theme,
  onClearHostStep,
  onJumpBreadcrumb,
}: {
  hostStep: HostPickerStep | null;
  drillStack: readonly DrillFrame[];
  rootTitle: string;
  theme: PluginSidebarViewProps["theme"];
  onClearHostStep(): void;
  onJumpBreadcrumb(index: number): void;
}) {
  const { t } = useTranslation(messages);
  const subStyle = { color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 12 };
  if (hostStep) {
    return (
      <Pressable accessibilityRole="button" onPress={onClearHostStep} style={styles.backRow}>
        <Icon name="ChevronLeft" size={13} color={theme.colors.foregroundMuted} />
        <Text style={subStyle}>{t("create.backToTargets")}</Text>
      </Pressable>
    );
  }
  if (drillStack.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.breadcrumbs}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => onJumpBreadcrumb(-1)}
        style={styles.breadcrumbItem}
      >
        <Icon name="ChevronLeft" size={13} color={theme.colors.foregroundMuted} />
        <Text style={subStyle}>{rootTitle}</Text>
      </Pressable>
      {drillStack.map((frame, index) => {
        const isLast = index === drillStack.length - 1;
        return (
          <View key={`${frame.rootPath}:${index}`} style={styles.breadcrumbItem}>
            <Text style={subStyle}>/</Text>
            <Pressable
              accessibilityRole="button"
              disabled={isLast}
              onPress={() => onJumpBreadcrumb(index)}
            >
              <Text
                numberOfLines={1}
                style={[
                  subStyle,
                  isLast ? { color: theme.colors.foreground, fontWeight: "600" } : undefined,
                ]}
              >
                {frame.label}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </ScrollView>
  );
}

function CreateModalFilterBar({
  filterText,
  theme,
  onChangeFilter,
}: {
  filterText: string;
  theme: PluginSidebarViewProps["theme"];
  onChangeFilter(value: string): void;
}) {
  const { t } = useTranslation(messages);
  return (
    <View style={styles.filterRow}>
      <View
        style={[
          styles.filterBox,
          { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
        ]}
      >
        <Icon name="Search" size={13} color={theme.colors.foregroundMuted} />
        <TextInput
          value={filterText}
          onChangeText={onChangeFilter}
          placeholder={t("create.filterPlaceholder")}
          placeholderTextColor={theme.colors.foregroundMuted}
          style={[styles.filterInput, { color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 12 }]}
        />
        {filterText ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("common.clearFilter")}
            onPress={() => onChangeFilter("")}
          >
            <Icon name="X" size={13} color={theme.colors.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function CreateModalHostList({
  activeHostStep,
  activeHostId,
  theme,
  cardStyle,
  titleStyle,
  subStyle,
  onSelectPlacement,
}: {
  activeHostStep: HostPickerStep;
  activeHostId: string | null;
  theme: PluginSidebarViewProps["theme"];
  cardStyle: object;
  titleStyle: object;
  subStyle: object;
  onSelectPlacement(placement: HostProjectRecord): void;
}) {
  const { t } = useTranslation(messages);
  if (activeHostStep.placements.length === 0) {
    return <Text style={subStyle}>{t("create.noOnlineHost")}</Text>;
  }
  return (
    <>
      {activeHostStep.placements.map((placement) => {
        const isCurrentHost = placement.hostId === activeHostId;
        return (
          <Pressable
            key={projectBindingKey(placement.hostId, placement.projectId)}
            accessibilityRole="button"
            onPress={() => onSelectPlacement(placement)}
            style={[cardStyle, isCurrentHost ? { borderColor: theme.colors.accent } : undefined]}
          >
            <Icon name="Server" size={15} color={theme.colors.foreground} />
            <View style={styles.optionText}>
              <Text style={titleStyle}>
                {placement.hostLabel}
                {isCurrentHost ? t("common.activeSuffix") : ""}
              </Text>
              <Text numberOfLines={1} style={subStyle}>
                {placement.rootPath}
              </Text>
            </View>
            <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
        );
      })}
    </>
  );
}

function CreateModalSubProjectRow({
  sub,
  activeHostId,
  scanCache,
  projectRefsByKey,
  theme,
  cardStyle,
  titleStyle,
  subStyle,
  onSelectPlacements,
  onDrillInto,
}: {
  sub: LogicalCollection["subProjects"][number];
  activeHostId: string | null;
  scanCache: SubReposCache;
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  theme: PluginSidebarViewProps["theme"];
  cardStyle: object;
  titleStyle: object;
  subStyle: object;
  onSelectPlacements(placements: readonly HostProjectRecord[], label: string): void;
  onDrillInto(frame: DrillFrame): void;
}) {
  const { t } = useTranslation(messages);
  const onlinePlacements = sub.placements.filter((p) => p.isHostOnline);
  const primaryOnline = pickScanPlacement(onlinePlacements, activeHostId, scanCache);
  const ref = onlinePlacements[0]
    ? projectRefsByKey.get(projectBindingKey(onlinePlacements[0].hostId, onlinePlacements[0].projectId))
    : null;
  return (
    <View style={styles.splitRow}>
      <Pressable
        accessibilityRole="button"
        disabled={onlinePlacements.length === 0}
        onPress={() => onSelectPlacements(sub.placements, sub.displayName)}
        style={[cardStyle, styles.splitPrimary, onlinePlacements.length === 0 ? styles.disabled : undefined]}
      >
        {ref ? (
          <ProjectIcon project={ref} size={15} displayName={sub.displayName} />
        ) : (
          <Icon name="Folder" size={15} color={theme.colors.foregroundMuted} />
        )}
        <View style={styles.optionText}>
          <Text style={titleStyle}>{sub.displayName}</Text>
          <Text numberOfLines={1} style={subStyle}>
            {onlinePlacements.length > 0
              ? onlinePlacements.map((p) => p.hostLabel).join(", ")
              : t("common.hostOffline")}
          </Text>
        </View>
      </Pressable>
      {primaryOnline ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("create.browseInsideA11y", { name: sub.displayName })}
          onPress={() =>
            onDrillInto({
              label: sub.displayName,
              hostId: primaryOnline.hostId,
              hostLabel: primaryOnline.hostLabel,
              rootPath: primaryOnline.rootPath,
              isGit: primaryOnline.kind === "git",
            })
          }
          style={[styles.drillBtn, { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border }]}
        >
          <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

function CreateModalTargetSection({
  target,
  currentDrillFrame,
  activeScanFrame,
  visibleSubProjects,
  creatingPath,
  activeHostId,
  scanCache,
  projectRefsByKey,
  theme,
  sectionStyle,
  cardStyle,
  titleStyle,
  subStyle,
  onSelectPlacements,
  onCreateOrOpenDirectory,
  onDrillInto,
}: {
  target: CreateModalTarget;
  currentDrillFrame: DrillFrame | null;
  activeScanFrame: DrillFrame | null;
  visibleSubProjects: LogicalCollection["subProjects"];
  creatingPath: string | null;
  activeHostId: string | null;
  scanCache: SubReposCache;
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  theme: PluginSidebarViewProps["theme"];
  sectionStyle: object;
  cardStyle: object;
  titleStyle: object;
  subStyle: object;
  onSelectPlacements(placements: readonly HostProjectRecord[], label: string): void;
  onCreateOrOpenDirectory(input: { hostId: string; path: string; name: string }): void;
  onDrillInto(frame: DrillFrame): void;
}) {
  const { t } = useTranslation(messages);
  if (currentDrillFrame) {
    return (
      <>
        <Text style={sectionStyle}>{t("create.thisLevel")}</Text>
        <Pressable
          accessibilityRole="button"
          disabled={creatingPath !== null}
          onPress={() =>
            onCreateOrOpenDirectory({
              hostId: currentDrillFrame.hostId,
              path: currentDrillFrame.rootPath,
              name: currentDrillFrame.label,
            })
          }
          style={[cardStyle, { borderColor: theme.colors.accent }]}
        >
          <Icon
            name={currentDrillFrame.isGit ? "GitBranch" : "Layers"}
            size={15}
            color={theme.colors.accent}
          />
          <View style={styles.optionText}>
            <Text style={titleStyle}>{currentDrillFrame.label}</Text>
            <Text numberOfLines={1} style={subStyle}>
              {currentDrillFrame.rootPath}
            </Text>
          </View>
        </Pressable>
      </>
    );
  }
  if (target.kind === "collection") {
    const onlineTop = target.collection.topLevelPlacements.filter((p) => p.isHostOnline);
    return (
      <>
        <Text style={sectionStyle}>{t("create.topLevelCrossRepo")}</Text>
        <Pressable
          accessibilityRole="button"
          disabled={onlineTop.length === 0}
          onPress={() => onSelectPlacements(target.collection.topLevelPlacements, t("common.topLevel"))}
          style={[cardStyle, onlineTop.length === 0 ? styles.disabled : undefined]}
        >
          <Icon name="Layers" size={15} color={theme.colors.accent} />
          <View style={styles.optionText}>
            <Text style={titleStyle}>
              {target.collection.displayName} ({t("common.topLevel")})
            </Text>
            <Text style={subStyle}>
              {onlineTop.length > 0
                ? t("create.availableOn", { hosts: onlineTop.map((p) => p.hostLabel).join(", ") })
                : t("create.noTopLevelOnline")}
            </Text>
          </View>
        </Pressable>
        {visibleSubProjects.length > 0 ? (
          <>
            <Text style={sectionStyle}>{t("create.subProjects")}</Text>
            {visibleSubProjects.map((sub) => (
              <CreateModalSubProjectRow
                key={sub.id}
                sub={sub}
                activeHostId={activeHostId}
                scanCache={scanCache}
                projectRefsByKey={projectRefsByKey}
                theme={theme}
                cardStyle={cardStyle}
                titleStyle={titleStyle}
                subStyle={subStyle}
                onSelectPlacements={onSelectPlacements}
                onDrillInto={onDrillInto}
              />
            ))}
          </>
        ) : null}
      </>
    );
  }
  if (target.kind === "directory") {
    return (
      <>
        <Text style={sectionStyle}>{t("create.topLevel")}</Text>
        <Pressable
          accessibilityRole="button"
          disabled={creatingPath !== null}
          onPress={() =>
            onCreateOrOpenDirectory({ hostId: target.hostId, path: target.rootPath, name: target.label })
          }
          style={[cardStyle, { borderColor: theme.colors.accent }]}
        >
          <Icon name={target.isGit ? "GitBranch" : "Layers"} size={15} color={theme.colors.accent} />
          <View style={styles.optionText}>
            <Text style={titleStyle}>
              {target.label} ({t("common.topLevel")})
            </Text>
            <Text numberOfLines={1} style={subStyle}>
              {target.rootPath}
            </Text>
          </View>
        </Pressable>
      </>
    );
  }
  if (activeScanFrame) {
    return (
      <>
        <Text style={sectionStyle}>{t("create.topLevel")}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => onSelectPlacements(target.placements, target.label)}
          style={[cardStyle, { borderColor: theme.colors.accent }]}
        >
          <Icon
            name={activeScanFrame.isGit ? "GitBranch" : "Layers"}
            size={15}
            color={theme.colors.accent}
          />
          <View style={styles.optionText}>
            <Text style={titleStyle}>
              {target.label} ({t("common.topLevel")})
            </Text>
            <Text numberOfLines={1} style={subStyle}>
              {activeScanFrame.rootPath}
            </Text>
          </View>
        </Pressable>
      </>
    );
  }
  return null;
}

function DiscoveredRepoRow({
  repo,
  activeScanFrame,
  creatingPath,
  theme,
  cardStyle,
  titleStyle,
  subStyle,
  onCreateOrOpenDirectory,
  onDrillInto,
}: {
  repo: ScannedSubRepo;
  activeScanFrame: DrillFrame;
  creatingPath: string | null;
  theme: PluginSidebarViewProps["theme"];
  cardStyle: object;
  titleStyle: object;
  subStyle: object;
  onCreateOrOpenDirectory(input: { hostId: string; path: string; name: string }): void;
  onDrillInto(frame: DrillFrame): void;
}) {
  const { t } = useTranslation(messages);
  const busy = creatingPath === repo.path;
  const isBusyAny = creatingPath !== null;
  return (
    <View style={styles.splitRow}>
      <Pressable
        accessibilityRole="button"
        disabled={isBusyAny}
        onPress={() =>
          onCreateOrOpenDirectory({ hostId: activeScanFrame.hostId, path: repo.path, name: repo.name })
        }
        style={[cardStyle, styles.splitPrimary, isBusyAny ? styles.disabled : undefined]}
      >
        <Icon
          name={repo.isGit ? "GitBranch" : "Folder"}
          size={15}
          color={repo.isGit ? theme.colors.accent : theme.colors.foregroundMuted}
        />
        <View style={styles.optionText}>
          <Text numberOfLines={1} style={titleStyle}>
            {repo.name}
            {busy ? "…" : ""}
          </Text>
          <Text numberOfLines={1} style={subStyle}>
            {repo.remoteKey ?? repo.path}
          </Text>
        </View>
        {repo.isGit ? (
          <Text
            style={[
              styles.badge,
              { color: theme.colors.foregroundMuted, borderColor: theme.colors.border },
            ]}
          >
            git
          </Text>
        ) : null}
      </Pressable>
      {repo.hasChildren ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("create.browseInsideA11y", { name: repo.name })}
          disabled={isBusyAny}
          onPress={() =>
            onDrillInto({
              label: repo.name,
              hostId: activeScanFrame.hostId,
              hostLabel: activeScanFrame.hostLabel,
              rootPath: repo.path,
              isGit: repo.isGit,
            })
          }
          style={[styles.drillBtn, { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border }]}
        >
          <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

function resolveCreateScanErrorText(
  t: TranslateFn,
  hostLabel: string,
  rawError: string | undefined,
  isKnownLocalHost: boolean,
): string {
  const { message, isMissing } = formatScanError(rawError);
  if (isMissing) {
    const hintKey = isKnownLocalHost ? "sidebar.scanMissingLocalHint" : "sidebar.scanMissingHint";
    const hint = t(hintKey, { host: hostLabel });
    return message ? `${hint} ${message}` : hint;
  }
  return t("create.scanFailed", { host: hostLabel, error: message });
}

function CreateModalDiscoveredSection({
  activeScanEntry,
  activeScanFrame,
  isKnownLocalHost,
  remotePluginHostLabel,
  discoveredGitRepos,
  visibleSubProjectsCount,
  isAtCollectionRoot,
  normalizedFilter,
  creatingPath,
  theme,
  sectionStyle,
  cardStyle,
  titleStyle,
  subStyle,
  onRefreshScan,
  onCreateOrOpenDirectory,
  onDrillInto,
}: {
  activeScanEntry: ReturnType<SubReposCache["getScan"]>;
  activeScanFrame: DrillFrame;
  isKnownLocalHost: boolean;
  remotePluginHostLabel: string | null;
  discoveredGitRepos: readonly ScannedSubRepo[];
  visibleSubProjectsCount: number;
  isAtCollectionRoot: boolean;
  normalizedFilter: string;
  creatingPath: string | null;
  theme: PluginSidebarViewProps["theme"];
  sectionStyle: object;
  cardStyle: object;
  titleStyle: object;
  subStyle: object;
  onRefreshScan(): void;
  onCreateOrOpenDirectory(input: { hostId: string; path: string; name: string }): void;
  onDrillInto(frame: DrillFrame): void;
}) {
  const { t } = useTranslation(messages);
  if (remotePluginHostLabel) {
    return (
      <Text style={[subStyle, styles.statusText]}>
        {t("create.scanRemoteHostHint", {
          host: activeScanFrame.hostLabel,
          pluginHost: remotePluginHostLabel,
        })}
      </Text>
    );
  }
  return (
    <>
      {activeScanEntry?.status === "loading" ? (
        <Text style={[subStyle, styles.statusText]}>{t("create.scanning")}</Text>
      ) : activeScanEntry?.status === "error" ? (
        <View style={styles.statusRow}>
          <Text style={[subStyle, { flex: 1 }]}>
            {resolveCreateScanErrorText(
              t,
              activeScanFrame.hostLabel,
              activeScanEntry.error,
              isKnownLocalHost,
            )}
          </Text>
          <Pressable accessibilityRole="button" onPress={onRefreshScan}>
            <Icon name="RefreshCw" size={13} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      ) : null}

      {discoveredGitRepos.length > 0 ? (
        <>
          <View style={styles.sectionHeaderRow}>
            <Text style={sectionStyle}>
              {isAtCollectionRoot ? t("create.discoveredGitRepos") : t("create.gitRepositories")}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("create.refreshScanA11y")}
              onPress={onRefreshScan}
              hitSlop={6}
            >
              <Icon name="RefreshCw" size={12} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
          {discoveredGitRepos.map((repo) => (
            <DiscoveredRepoRow
              key={normalizePathForContainment(repo.path)}
              repo={repo}
              activeScanFrame={activeScanFrame}
              creatingPath={creatingPath}
              theme={theme}
              cardStyle={cardStyle}
              titleStyle={titleStyle}
              subStyle={subStyle}
              onCreateOrOpenDirectory={onCreateOrOpenDirectory}
              onDrillInto={onDrillInto}
            />
          ))}
        </>
      ) : null}

      {activeScanEntry?.status === "ready" &&
      discoveredGitRepos.length === 0 &&
      visibleSubProjectsCount === 0 &&
      normalizedFilter ? (
        <Text style={subStyle}>{t("create.noMatches")}</Text>
      ) : null}
    </>
  );
}

function useAppTranslation() {
  return useTranslation(messages);
}
type TranslateFn = ReturnType<typeof useAppTranslation>["t"];

function resolveCreateModalTitle(input: {
  activeHostStep: HostPickerStep | null;
  currentDrillFrame: DrillFrame | null;
  rootTitle: string;
  t: TranslateFn;
}): string {
  const { activeHostStep, currentDrillFrame, rootTitle, t } = input;
  if (activeHostStep) return t("create.chooseHost", { label: activeHostStep.label });
  if (currentDrillFrame) return t("create.titleWithName", { name: currentDrillFrame.label });
  return t("create.titleWithName", { name: rootTitle });
}

function resolveActiveHostStep(
  target: CreateModalTarget,
  drillStackLength: number,
  hostStep: HostPickerStep | null,
): HostPickerStep | null {
  if (hostStep) return hostStep;
  if (target.kind !== "placements" || drillStackLength > 0) return null;
  const onlinePlacements = target.placements.filter((p) => p.isHostOnline);
  return onlinePlacements.length > 1 ? { label: target.label, placements: onlinePlacements } : null;
}

function resolveRemotePluginHostLabel(
  scanCache: Pick<SubReposCache, "pluginHostId" | "pluginHostLabel">,
  hostId: string,
): string | null {
  if (!scanCache.pluginHostId || hostId === scanCache.pluginHostId) return null;
  return scanCache.pluginHostLabel ?? scanCache.pluginHostId;
}

function buildCreateModalStyles(theme: PluginSidebarViewProps["theme"]) {
  const smFont = theme.fontSize?.sm ?? 12;
  return {
    titleStyle: {
      color: theme.colors.foreground,
      fontSize: theme.fontSize?.base ?? 14,
      fontWeight: "500" as const,
    },
    subStyle: {
      color: theme.colors.foregroundMuted,
      fontSize: smFont,
    },
    sectionStyle: {
      color: theme.colors.foregroundMuted,
      fontSize: smFont - 1,
      fontWeight: "600" as const,
      marginTop: 8,
      marginBottom: 4,
    },
    cardStyle: [
      styles.optionRow,
      { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
    ],
  };
}

function CreateModalBody({
  target,
  allProjects,
  projectRefsByKey,
  activeHostId,
  scanCache,
  view,
  onCreated,
  onClose,
  onTitleChange,
}: {
  target: CreateModalTarget;
  allProjects: readonly HostProjectRecord[];
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  activeHostId: string | null;
  scanCache: SubReposCache;
  view: PluginSidebarViewProps;
  onCreated?(): void;
  onClose(): void;
  onTitleChange(title: string): void;
}) {
  const paseo = usePaseo();
  const toast = useToast();
  const { t } = useTranslation(messages);
  const [hostStep, setHostStep] = useState<HostPickerStep | null>(null);
  const [drillStack, setDrillStack] = useState<DrillFrame[]>([]);
  const [filterText, setFilterText] = useState("");
  const [creatingPath, setCreatingPath] = useState<string | null>(null);

  const registeredByHostPath = useMemo(() => {
    const map = new Map<string, HostProjectRecord>();
    for (const p of allProjects) {
      map.set(`${p.hostId}\0${normalizePathForContainment(p.rootPath)}`, p);
    }
    return map;
  }, [allProjects]);

  const openProjectPlacement = useCallback(
    (placement: HostProjectRecord) => {
      const ref = projectRefsByKey.get(projectBindingKey(placement.hostId, placement.projectId));
      if (!ref) {
        toast.error(t("create.projectRefUnavailable"));
        return;
      }
      onClose();
      view.navigation.openProject(ref);
    },
    [onClose, projectRefsByKey, t, toast, view.navigation],
  );

  const selectPlacements = useCallback(
    (placements: readonly HostProjectRecord[], label: string) => {
      const online = placements.filter((p) => p.isHostOnline);
      if (online.length === 0) {
        toast.error(t("create.noOnlineHostForLabel", { label }));
        return;
      }
      if (online.length === 1) {
        openProjectPlacement(online[0]!);
        return;
      }
      setHostStep({ label, placements: online });
    },
    [openProjectPlacement, t, toast],
  );

  const createOrOpenDirectory = useCallback(
    async (input: { hostId: string; path: string; name: string }) => {
      const registered = registeredByHostPath.get(
        `${input.hostId}\0${normalizePathForContainment(input.path)}`,
      );
      if (registered?.isHostOnline) {
        const ref = projectRefsByKey.get(projectBindingKey(registered.hostId, registered.projectId));
        if (ref) {
          onClose();
          view.navigation.openProject(ref);
          return;
        }
      }
      if (creatingPath) return;
      setCreatingPath(input.path);
      try {
        let client: ReturnType<typeof getPaseoClient> | typeof paseo = paseo;
        try {
          client = getPaseoClient(input.hostId);
        } catch {
          client = paseo;
        }
        const created = await client.workspaces.create({
          source: { kind: "directory", path: input.path },
        });
        toast.show(t("sidebar.createdWorkspaceToast", { name: input.name }), { variant: "success" });
        onCreated?.();
        onClose();
        if (created?.id) {
          view.navigation.openWorkspace({
            kind: "workspace",
            hostId: input.hostId,
            id: created.id,
            key: JSON.stringify([input.hostId, created.id]),
          });
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      } finally {
        setCreatingPath(null);
      }
    },
    [creatingPath, onClose, onCreated, paseo, projectRefsByKey, registeredByHostPath, t, toast, view.navigation],
  );

  const rootScanFrame = useMemo(
    () => resolveRootScanFrame(target, activeHostId, scanCache),
    [activeHostId, scanCache, target],
  );
  const currentDrillFrame = drillStack.length > 0 ? drillStack[drillStack.length - 1]! : null;
  const activeScanFrame = currentDrillFrame ?? rootScanFrame;
  const isAtCollectionRoot = target.kind === "collection" && drillStack.length === 0;
  const activeHostStep = useMemo(
    () => resolveActiveHostStep(target, drillStack.length, hostStep),
    [drillStack.length, hostStep, target],
  );

  useEffect(() => {
    if (activeHostStep || !activeScanFrame) return;
    scanCache.ensureScan(activeScanFrame.hostId, activeScanFrame.rootPath);
  }, [activeHostStep, activeScanFrame, scanCache]);

  const activeScanEntry = activeScanFrame
    ? scanCache.getScan(activeScanFrame.hostId, activeScanFrame.rootPath)
    : null;
  const { paths: registeredPaths, remotes: registeredRemotes } = useMemo(
    () => buildCollectionRegisteredSets(target),
    [target],
  );
  const normalizedFilter = filterText.trim().toLowerCase();
  const visibleSubProjects = useMemo(() => {
    if (!isAtCollectionRoot || target.kind !== "collection") return [];
    if (!normalizedFilter) return target.collection.subProjects;
    return target.collection.subProjects.filter((sub) =>
      sub.displayName.toLowerCase().includes(normalizedFilter),
    );
  }, [isAtCollectionRoot, normalizedFilter, target]);
  const discoveredGitRepos = useMemo(() => {
    if (!activeScanEntry || activeScanEntry.status !== "ready") return [] as ScannedSubRepo[];
    const filtered = activeScanEntry.items.filter((repo) => {
      if (!repo.isGit) return false;
      if (isAtCollectionRoot) {
        if (registeredPaths.has(normalizePathForContainment(repo.path))) return false;
        const normalizedRemote = extractRemoteKey(repo.remoteKey);
        if (normalizedRemote && registeredRemotes.has(normalizedRemote)) return false;
      }
      return !normalizedFilter || repo.name.toLowerCase().includes(normalizedFilter);
    });
    return sortSubRepos(filtered);
  }, [activeScanEntry, isAtCollectionRoot, normalizedFilter, registeredPaths, registeredRemotes]);

  const totalItemsCount =
    visibleSubProjects.length +
    (activeScanEntry?.status === "ready" ? activeScanEntry.items.length : 0);
  const rootTitle = target.kind === "collection" ? target.collection.displayName : target.label;

  useEffect(() => {
    onTitleChange(resolveCreateModalTitle({ activeHostStep, currentDrillFrame, rootTitle, t }));
  }, [activeHostStep, currentDrillFrame, onTitleChange, rootTitle, t]);

  const handleDrillInto = useCallback((frame: DrillFrame) => {
    setFilterText("");
    setDrillStack((current) => [...current, frame]);
  }, []);
  const handleJumpBreadcrumb = useCallback((index: number) => {
    setFilterText("");
    setDrillStack((current) => (index < 0 ? [] : current.slice(0, index + 1)));
  }, []);
  const handleRefreshScan = useCallback(() => {
    if (activeScanFrame) void scanCache.refreshScan(activeScanFrame.hostId, activeScanFrame.rootPath);
  }, [activeScanFrame, scanCache]);
  const modalStyles = useMemo(() => buildCreateModalStyles(view.theme), [view.theme]);

  return (
    <View style={styles.container}>
      <CreateModalNavBar
        hostStep={hostStep}
        drillStack={drillStack}
        rootTitle={rootTitle}
        theme={view.theme}
        onClearHostStep={() => setHostStep(null)}
        onJumpBreadcrumb={handleJumpBreadcrumb}
      />
      {!activeHostStep && totalItemsCount > 6 ? (
        <CreateModalFilterBar
          filterText={filterText}
          theme={view.theme}
          onChangeFilter={setFilterText}
        />
      ) : null}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {activeHostStep ? (
          <CreateModalHostList
            activeHostStep={activeHostStep}
            activeHostId={activeHostId}
            theme={view.theme}
            cardStyle={modalStyles.cardStyle}
            titleStyle={modalStyles.titleStyle}
            subStyle={modalStyles.subStyle}
            onSelectPlacement={openProjectPlacement}
          />
        ) : (
          <CreateModalTargetSection
            target={target}
            currentDrillFrame={currentDrillFrame}
            activeScanFrame={activeScanFrame}
            visibleSubProjects={visibleSubProjects}
            creatingPath={creatingPath}
            activeHostId={activeHostId}
            scanCache={scanCache}
            projectRefsByKey={projectRefsByKey}
            theme={view.theme}
            sectionStyle={modalStyles.sectionStyle}
            cardStyle={modalStyles.cardStyle}
            titleStyle={modalStyles.titleStyle}
            subStyle={modalStyles.subStyle}
            onSelectPlacements={selectPlacements}
            onCreateOrOpenDirectory={(input) => void createOrOpenDirectory(input)}
            onDrillInto={handleDrillInto}
          />
        )}
        {!activeHostStep && activeScanFrame ? (
          <CreateModalDiscoveredSection
            activeScanEntry={activeScanEntry}
            activeScanFrame={activeScanFrame}
            isKnownLocalHost={Boolean(
              scanCache.pluginHostId && activeScanFrame.hostId === scanCache.pluginHostId,
            )}
            remotePluginHostLabel={resolveRemotePluginHostLabel(scanCache, activeScanFrame.hostId)}
            discoveredGitRepos={discoveredGitRepos}
            visibleSubProjectsCount={visibleSubProjects.length}
            isAtCollectionRoot={isAtCollectionRoot}
            normalizedFilter={normalizedFilter}
            creatingPath={creatingPath}
            theme={view.theme}
            sectionStyle={modalStyles.sectionStyle}
            cardStyle={modalStyles.cardStyle}
            titleStyle={modalStyles.titleStyle}
            subStyle={modalStyles.subStyle}
            onRefreshScan={handleRefreshScan}
            onCreateOrOpenDirectory={(input) => void createOrOpenDirectory(input)}
            onDrillInto={handleDrillInto}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

export function CreateModal({
  target,
  allProjects,
  projectRefsByKey,
  activeHostId,
  scanCache,
  view,
  onCreated,
  onClose,
}: {
  target: CreateModalTarget | null;
  allProjects: readonly HostProjectRecord[];
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  activeHostId: string | null;
  scanCache: SubReposCache;
  view: PluginSidebarViewProps;
  onCreated?(): void;
  onClose(): void;
}) {
  const { t } = useTranslation(messages);
  const targetKey = target ? buildCreateTargetKey(target) : "";
  const [dynamicTitle, setDynamicTitle] = useState<{ key: string; title: string } | null>(null);
  const fallbackTitle = target
    ? t("create.titleWithName", {
        name: target.kind === "collection" ? target.collection.displayName : target.label,
      })
    : t("create.title");
  const modalTitle =
    target && dynamicTitle?.key === targetKey ? dynamicTitle.title : fallbackTitle;
  const handleTitleChange = useCallback(
    (title: string) => {
      setDynamicTitle((current) =>
        current?.key === targetKey && current.title === title ? current : { key: targetKey, title },
      );
    },
    [targetKey],
  );

  return (
    <Modal
      title={modalTitle}
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content scrollable={false}>
        {target ? (
          <CreateModalBody
            key={targetKey}
            target={target}
            allProjects={allProjects}
            projectRefsByKey={projectRefsByKey}
            activeHostId={activeHostId}
            scanCache={scanCache}
            view={view}
            onCreated={onCreated}
            onClose={onClose}
            onTitleChange={handleTitleChange}
          />
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
    maxHeight: 500,
  },
  backRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  breadcrumbs: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  breadcrumbItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  filterRow: {
    paddingHorizontal: 16,
    paddingTop: 6,
  },
  filterBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    height: 30,
  },
  filterInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 0,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 8,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  splitRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 6,
  },
  splitPrimary: {
    flex: 1,
    minWidth: 0,
  },
  drillBtn: {
    width: 34,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  optionText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  badge: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    fontSize: 10,
    overflow: "hidden",
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 4,
  },
  statusText: {
    paddingVertical: 4,
  },
  disabled: {
    opacity: 0.45,
  },
});
