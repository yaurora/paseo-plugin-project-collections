import { useMemo } from "react";
import { View } from "react-native";
import { useWorkspaces, type PluginHostProps } from "@getpaseo/plugin/client";
import { aggregateIndicator, type WorkspaceStatusIndicator } from "../shared/aggregate";
import { resolveIndicatorColor } from "./colors";

export function StatusDot({
  indicator,
  theme,
  size = 7,
}: {
  indicator: WorkspaceStatusIndicator;
  theme: PluginHostProps["theme"];
  size?: number;
}) {
  const style = useMemo(
    () => ({
      width: size,
      height: size,
      borderRadius: size / 2,
      backgroundColor: resolveIndicatorColor(indicator, theme.colors),
      opacity: indicator === "done" ? 0.35 : 1,
      flexShrink: 0,
    }),
    [indicator, size, theme.colors],
  );
  return <View style={style} />;
}

/**
 * Subscribes only to indicator buckets for a set of project ref keys so agent text
 * streaming never re-renders the parent header.
 */
export function GroupStatusDot({
  projectKeys,
  showBackground,
  theme,
  size = 7,
  hideWhenDone = true,
}: {
  projectKeys: ReadonlySet<string>;
  showBackground: boolean;
  theme: PluginHostProps["theme"];
  size?: number;
  hideWhenDone?: boolean;
}) {
  const groups = useWorkspaces({
    where: (item) => {
      if (!item.project) return false;
      if (!showBackground && item.background) return false;
      return projectKeys.has(item.project.key);
    },
    groupBy: (item) => item.indicator,
  });

  const indicator = aggregateIndicator(
    groups.map((group) => group.key as WorkspaceStatusIndicator),
  );
  if (!indicator) return null;
  if (hideWhenDone && indicator === "done") return null;
  return <StatusDot indicator={indicator} theme={theme} size={size} />;
}
