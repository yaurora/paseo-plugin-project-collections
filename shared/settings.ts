import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const PRESET_COLLECTION_ICONS = [
  "FolderKanban",
  "Layers",
  "Briefcase",
  "Boxes",
  "Code2",
  "Rocket",
  "Globe",
  "Cpu",
  "Database",
  "Smartphone",
] as const;

export const PRESET_COLLECTION_COLORS = [
  { key: "blue", label: "Blue", hex: "#3B82F6" },
  { key: "purple", label: "Purple", hex: "#8B5CF6" },
  { key: "emerald", label: "Emerald", hex: "#10B981" },
  { key: "amber", label: "Amber", hex: "#F59E0B" },
  { key: "rose", label: "Rose", hex: "#F43F5E" },
  { key: "cyan", label: "Cyan", hex: "#06B6D4" },
  { key: "slate", label: "Slate", hex: "#64748B" },
] as const;

export type CollectionColorKey = (typeof PRESET_COLLECTION_COLORS)[number]["key"];

export const RootBindingSchema = z.object({
  hostId: z.string().min(1),
  projectId: z.string().min(1),
  lastKnownName: z.string().optional(),
  lastKnownRootPath: z.string().optional(),
});

export type RootBinding = z.infer<typeof RootBindingSchema>;

export const CollectionConfigEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  icon: z.string().default("FolderKanban"),
  color: z.string().nullable().default(null),
  rootBindings: z.array(RootBindingSchema).default([]),
  childRemoteKeys: z.array(z.string()).default([]),
  extraProjectKeys: z.array(z.string()).default([]),
  excludedProjectKeys: z.array(z.string()).default([]),
});

export type CollectionConfigEntry = z.infer<typeof CollectionConfigEntrySchema>;

export const WorkspaceSortSchema = z.enum(["lastPrompt", "created", "name"]);
export type WorkspaceSortMode = z.infer<typeof WorkspaceSortSchema>;

export const CollectionsConfigSchema = z.object({
  collections: z.array(CollectionConfigEntrySchema).default([]),
  excludedAutoRootKeys: z.array(z.string()).default([]),
  workspaceSort: WorkspaceSortSchema.default("lastPrompt"),
  showBackground: z.boolean().default(false),
  showEmptyProjects: z.boolean().default(true),
  showEmptyTopLevel: z.boolean().default(false),
});

export type CollectionsConfigValues = z.infer<typeof CollectionsConfigSchema>;

export const DEFAULT_COLLECTIONS_CONFIG: CollectionsConfigValues = {
  collections: [],
  excludedAutoRootKeys: [],
  workspaceSort: "lastPrompt",
  showBackground: false,
  showEmptyProjects: true,
  showEmptyTopLevel: false,
};

export const collectionsConfig = defineSettings({
  id: "collections",
  scope: "host",
  version: 1,
  schema: CollectionsConfigSchema,
});

export const SidebarViewStateSchema = z.object({
  /** null = all collections, "__standalone__" = standalone only, otherwise logical collection id */
  activeFilter: z.string().nullable().default(null),
  collapsedCollections: z.array(z.string()).default([]),
  collapsedTopLevels: z.array(z.string()).default([]),
  collapsedSubProjects: z.array(z.string()).default([]),
  collapsedSections: z.array(z.string()).default([]),
  expandedDiscoveredDirs: z.array(z.string()).default([]),
  collapsedDiscoveredDirs: z.array(z.string()).default([]),
});

export type SidebarViewStateValues = z.infer<typeof SidebarViewStateSchema>;

export const DEFAULT_SIDEBAR_VIEW_STATE: SidebarViewStateValues = {
  activeFilter: null,
  collapsedCollections: [],
  collapsedTopLevels: [],
  collapsedSubProjects: [],
  collapsedSections: [],
  expandedDiscoveredDirs: [],
  collapsedDiscoveredDirs: [],
};

export const sidebarViewState = defineSettings({
  id: "view-state",
  scope: "device",
  version: 1,
  schema: SidebarViewStateSchema,
});

export const STANDALONE_FILTER_ID = "__standalone__";
