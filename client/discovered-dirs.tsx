import { useCallback, useEffect, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { normalizePathForContainment, type ProjectKind } from "../shared/aggregate";
import {
  filterVisibleChildDirs,
  formatScanError,
  getPathBasename,
  isDiscoveredDirExpanded,
  shouldRenderSidebarScanError,
} from "../shared/directory-tree";
import type { ScannedSubRepo } from "../shared/rpc";
import { messages } from "./messages";
import type { SubReposCache } from "./use-sub-repos";
import { webContextMenuProps, type ContextMenuPosition } from "./web";

const MAX_DISCOVERED_DEPTH = 6;

export interface DiscoveredDirTarget {
  name: string;
  path: string;
  hostId: string;
  hostLabel: string;
  isGit: boolean;
  remoteKey: string | null;
  hasChildren: boolean;
}

function RemoteScanNotice({
  hostLabel,
  pluginHostLabel,
  indent,
  theme,
}: {
  hostLabel: string;
  pluginHostLabel: string;
  indent: number;
  theme: PluginSidebarViewProps["theme"];
}) {
  const { t } = useTranslation(messages);
  const fontSize = Math.max(10, (theme.fontSize?.sm ?? 12) - 1);
  return (
    <View
      style={[
        styles.errorBox,
        {
          marginLeft: indent,
          backgroundColor: theme.colors.surface1,
          borderColor: theme.colors.border,
        },
      ]}
    >
      <View style={styles.errorIcon}>
        <Icon name="Info" size={12} color={theme.colors.foregroundMuted} />
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize, lineHeight: 15, flex: 1 }}>
        {t("sidebar.scanRemoteCollectionHint", {
          host: hostLabel,
          pluginHost: pluginHostLabel,
        })}
      </Text>
    </View>
  );
}

function resolveScanHintKey(isMissing: boolean, isKnownLocalHost: boolean) {
  if (!isMissing) return "sidebar.scanFailedHint" as const;
  return isKnownLocalHost ? ("sidebar.scanMissingLocalHint" as const) : ("sidebar.scanMissingHint" as const);
}

function ScanErrorRow({
  rootPath,
  hostLabel,
  isKnownLocalHost,
  error,
  indent,
  theme,
  onRetry,
}: {
  rootPath: string;
  hostLabel: string;
  isKnownLocalHost: boolean;
  error?: string;
  indent: number;
  theme: PluginSidebarViewProps["theme"];
  onRetry(): void;
}) {
  const { t } = useTranslation(messages);
  const fontSize = Math.max(10, (theme.fontSize?.sm ?? 12) - 1);
  const label = getPathBasename(rootPath) || rootPath;
  const { message, isMissing } = formatScanError(error);
  const hintKey = resolveScanHintKey(isMissing, isKnownLocalHost);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("sidebar.scanRetryA11y", { name: label })}
      onPress={onRetry}
      style={[
        styles.errorBox,
        {
          marginLeft: indent,
          backgroundColor: theme.colors.surface1,
          borderColor: theme.colors.statusWarning,
        },
      ]}
    >
      <View style={styles.errorIcon}>
        <Icon name="AlertCircle" size={12} color={theme.colors.statusWarning} />
      </View>
      <View style={styles.errorTextCol}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize, lineHeight: 15 }}>
          {t(hintKey, { host: hostLabel })}
        </Text>
        {message ? (
          <Text
            numberOfLines={2}
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: Math.max(9, fontSize - 1),
              lineHeight: 14,
            }}
          >
            {message}
          </Text>
        ) : null}
      </View>
      <View style={styles.errorIcon}>
        <Icon name="RefreshCw" size={12} color={theme.colors.foregroundMuted} />
      </View>
    </Pressable>
  );
}

export function DiscoveredDirList({
  rootPath,
  parentKind,
  isCollectionRoot = false,
  suppressScanError = false,
  hostId,
  hostLabel,
  depth = 0,
  indent,
  searchQuery,
  registeredPaths,
  registeredRemotes,
  expandedDirs,
  collapsedDirs,
  scanCache,
  view,
  onToggleExpand,
  onCreateAtDir,
  onOpenContextMenu,
}: {
  rootPath: string;
  parentKind: ProjectKind;
  isCollectionRoot?: boolean;
  suppressScanError?: boolean;
  forceShowPlainDirs?: boolean;
  kindFilter?: "all" | "git" | "plain";
  hostId: string;
  hostLabel: string;
  depth?: number;
  indent: number;
  searchQuery: string;
  registeredPaths: ReadonlySet<string>;
  registeredRemotes: ReadonlySet<string>;
  expandedDirs: ReadonlySet<string>;
  collapsedDirs: ReadonlySet<string>;
  scanCache: SubReposCache;
  view: PluginSidebarViewProps;
  onToggleExpand(dirPath: string, currentlyExpanded: boolean): void;
  onCreateAtDir(target: DiscoveredDirTarget): void;
  onOpenContextMenu(target: DiscoveredDirTarget, anchor: ContextMenuPosition | null): void;
}) {
  useEffect(() => {
    scanCache.ensureScan(hostId, rootPath);
  }, [hostId, rootPath, scanCache]);

  const entry = scanCache.getScan(hostId, rootPath);

  const visibleItems = useMemo(() => {
    if (!entry || entry.status !== "ready") return [];
    const filtered = filterVisibleChildDirs({
      parentKind,
      isCollectionRoot,
      scanned: entry.items,
      registeredPaths,
      registeredRemotes,
    });
    const q = searchQuery.trim().toLowerCase();
    if (!q) return filtered;
    return filtered.filter((item) => {
      if (item.name.toLowerCase().includes(q)) return true;
      const normalized = normalizePathForContainment(item.path);
      return isDiscoveredDirExpanded({
        normalizedPath: normalized,
        depth,
        isGit: item.isGit,
        hasChildren: Boolean(item.hasChildren),
        maxDepth: MAX_DISCOVERED_DEPTH,
        expandedDirs,
        collapsedDirs,
      });
    });
  }, [
    collapsedDirs,
    depth,
    entry,
    expandedDirs,
    isCollectionRoot,
    parentKind,
    registeredPaths,
    registeredRemotes,
    searchQuery,
  ]);

  const handleRetryScan = useCallback(() => {
    void scanCache.refreshScan(hostId, rootPath);
  }, [hostId, rootPath, scanCache]);

  const isRemoteHost = Boolean(scanCache.pluginHostId && hostId !== scanCache.pluginHostId);
  if (isRemoteHost) {
    if (isCollectionRoot && !suppressScanError) {
      return (
        <RemoteScanNotice
          hostLabel={hostLabel}
          pluginHostLabel={scanCache.pluginHostLabel ?? scanCache.pluginHostId!}
          indent={indent}
          theme={view.theme}
        />
      );
    }
    return null;
  }

  if (!entry || entry.status === "loading") {
    return null;
  }
  if (entry.status === "error") {
    const { isMissing } = formatScanError(entry.error);
    if (!shouldRenderSidebarScanError({ isCollectionRoot, isMissing, suppressScanError })) {
      return null;
    }
    return (
      <ScanErrorRow
        rootPath={rootPath}
        hostLabel={hostLabel}
        isKnownLocalHost={Boolean(scanCache.pluginHostId && hostId === scanCache.pluginHostId)}
        error={entry.error}
        indent={indent}
        theme={view.theme}
        onRetry={handleRetryScan}
      />
    );
  }
  if (visibleItems.length === 0) return null;

  return (
    <View>
      {visibleItems.map((repo) => (
        <DiscoveredDirRow
          key={normalizePathForContainment(repo.path)}
          repo={repo}
          hostId={hostId}
          hostLabel={hostLabel}
          depth={depth}
          indent={indent}
          searchQuery={searchQuery}
          registeredPaths={registeredPaths}
          registeredRemotes={registeredRemotes}
          expandedDirs={expandedDirs}
          collapsedDirs={collapsedDirs}
          scanCache={scanCache}
          view={view}
          onToggleExpand={onToggleExpand}
          onCreateAtDir={onCreateAtDir}
          onOpenContextMenu={onOpenContextMenu}
        />
      ))}
    </View>
  );
}

function DiscoveredDirRow({
  repo,
  hostId,
  hostLabel,
  depth,
  indent,
  searchQuery,
  registeredPaths,
  registeredRemotes,
  expandedDirs,
  collapsedDirs,
  scanCache,
  view,
  onToggleExpand,
  onCreateAtDir,
  onOpenContextMenu,
}: {
  repo: ScannedSubRepo;
  hostId: string;
  hostLabel: string;
  depth: number;
  indent: number;
  searchQuery: string;
  registeredPaths: ReadonlySet<string>;
  registeredRemotes: ReadonlySet<string>;
  expandedDirs: ReadonlySet<string>;
  collapsedDirs: ReadonlySet<string>;
  scanCache: SubReposCache;
  view: PluginSidebarViewProps;
  onToggleExpand(dirPath: string, currentlyExpanded: boolean): void;
  onCreateAtDir(target: DiscoveredDirTarget): void;
  onOpenContextMenu(target: DiscoveredDirTarget, anchor: ContextMenuPosition | null): void;
}) {
  const { t } = useTranslation(messages);
  const normalizedPath = useMemo(() => normalizePathForContainment(repo.path), [repo.path]);
  const canExpand = Boolean(repo.hasChildren) && depth < MAX_DISCOVERED_DEPTH;
  const isExpanded = useMemo(
    () =>
      isDiscoveredDirExpanded({
        normalizedPath,
        depth,
        isGit: repo.isGit,
        hasChildren: Boolean(repo.hasChildren),
        maxDepth: MAX_DISCOVERED_DEPTH,
        expandedDirs,
        collapsedDirs,
      }),
    [collapsedDirs, depth, expandedDirs, normalizedPath, repo.hasChildren, repo.isGit],
  );

  const target = useMemo<DiscoveredDirTarget>(
    () => ({
      name: repo.name,
      path: repo.path,
      hostId,
      hostLabel,
      isGit: repo.isGit,
      remoteKey: repo.remoteKey,
      hasChildren: Boolean(repo.hasChildren),
    }),
    [hostId, hostLabel, repo.hasChildren, repo.isGit, repo.name, repo.path, repo.remoteKey],
  );

  const handlePress = useCallback(() => {
    if (canExpand) {
      onToggleExpand(repo.path, isExpanded);
      return;
    }
    onCreateAtDir(target);
  }, [canExpand, isExpanded, onCreateAtDir, onToggleExpand, repo.path, target]);

  const handleCreate = useCallback(() => {
    onCreateAtDir(target);
  }, [onCreateAtDir, target]);

  const handleLongPress = useCallback(() => {
    onOpenContextMenu(target, null);
  }, [onOpenContextMenu, target]);

  const contextMenuProps = useMemo(
    () =>
      webContextMenuProps((pos) => {
        onOpenContextMenu(target, pos);
      }),
    [onOpenContextMenu, target],
  );

  const rowStyle = useMemo(
    () => [
      styles.row,
      {
        minHeight: view.layout.compact ? 32 : 24,
        paddingLeft: indent,
      },
    ],
    [indent, view.layout.compact],
  );

  const labelStyle = useMemo(
    () => ({
      color: repo.isGit ? view.theme.colors.foreground : view.theme.colors.foregroundMuted,
      fontSize: view.theme.fontSize?.sm ?? 12,
      lineHeight: 16,
      flexShrink: 1,
    }),
    [
      repo.isGit,
      view.theme.colors.foreground,
      view.theme.colors.foregroundMuted,
      view.theme.fontSize?.sm,
    ],
  );

  const tagStyle = useMemo(
    () => ({
      color: view.theme.colors.foregroundMuted,
      fontSize: Math.max(9, (view.theme.fontSize?.sm ?? 12) - 2),
      borderColor: view.theme.colors.border,
      backgroundColor: view.theme.colors.surface1,
    }),
    [view.theme.colors.border, view.theme.colors.foregroundMuted, view.theme.colors.surface1, view.theme.fontSize?.sm],
  );

  return (
    <View>
      <View style={rowStyle} {...contextMenuProps}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            canExpand
              ? isExpanded
                ? t("sidebar.collapseDirA11y", { name: repo.name })
                : t("sidebar.expandDirA11y", { name: repo.name })
              : t("sidebar.newSessionInA11y", { name: repo.name })
          }
          onPress={handlePress}
          onLongPress={handleLongPress}
          style={styles.pressable}
        >
          {canExpand ? (
            <Icon
              name={isExpanded ? "ChevronDown" : "ChevronRight"}
              size={11}
              color={view.theme.colors.foregroundMuted}
            />
          ) : (
            <View style={styles.chevronPlaceholder} />
          )}
          <Icon
            name={repo.isGit ? "GitBranch" : "Folder"}
            size={13}
            color={repo.isGit ? view.theme.colors.accent : view.theme.colors.foregroundMuted}
          />
          <Text numberOfLines={1} style={labelStyle}>
            {repo.name}
          </Text>
          {repo.isGit ? <Text style={[styles.tag, tagStyle]}>git</Text> : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.newSessionInA11y", { name: repo.name })}
          onPress={handleCreate}
          hitSlop={6}
          style={styles.iconButton}
        >
          <Icon name="Plus" size={12} color={view.theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      {isExpanded ? (
        <DiscoveredDirList
          rootPath={repo.path}
          parentKind={repo.isGit ? "git" : "directory"}
          hostId={hostId}
          hostLabel={hostLabel}
          depth={depth + 1}
          indent={indent + 14}
          searchQuery={searchQuery}
          registeredPaths={registeredPaths}
          registeredRemotes={registeredRemotes}
          expandedDirs={expandedDirs}
          collapsedDirs={collapsedDirs}
          scanCache={scanCache}
          view={view}
          onToggleExpand={onToggleExpand}
          onCreateAtDir={onCreateAtDir}
          onOpenContextMenu={onOpenContextMenu}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 8,
    paddingVertical: 1,
    gap: 4,
  },
  pressable: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 2,
  },
  chevronPlaceholder: {
    width: 11,
    height: 11,
  },
  tag: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 0,
    overflow: "hidden",
  },
  iconButton: {
    paddingHorizontal: 4,
    paddingVertical: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    marginRight: 8,
    marginVertical: 2,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
  errorIcon: {
    marginTop: 2,
  },
  errorTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
});
