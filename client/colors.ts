import type { PluginHostProps } from "@getpaseo/plugin/client";
import type { WorkspaceStatusIndicator } from "../shared/aggregate";
import { PRESET_COLLECTION_COLORS } from "../shared/settings";

type PluginColors = PluginHostProps["theme"]["colors"];

export function resolveIndicatorColor(
  indicator: WorkspaceStatusIndicator,
  colors: PluginColors,
): string {
  switch (indicator) {
    case "needs_input":
      return colors.statusWarning;
    case "failed":
      return colors.statusDanger;
    case "running":
      return colors.accent;
    case "waiting":
      return colors.statusWarning;
    case "attention":
      return colors.statusSuccess;
    case "done":
      return colors.foregroundMuted;
  }
}

export function resolveCollectionColor(
  colorKey: string | null | undefined,
  fallback: string,
): string {
  if (!colorKey) return fallback;
  const preset = PRESET_COLLECTION_COLORS.find((entry) => entry.key === colorKey);
  if (preset) return preset.hex;
  if (/^#[0-9a-fA-F]{6}$/.test(colorKey)) return colorKey;
  return fallback;
}
