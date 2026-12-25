import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  useAgent,
  useAgents,
  useRpc,
  useWorkspace,
  useWorkspaces,
  type AgentRef,
  type PluginHostSummary,
  type PluginSidebarViewProps,
  type SettingsState,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import {
  extractRemoteKey,
  projectBindingKey,
  type AggregatedSidebarTree,
  type HostProjectRecord,
  type LogicalCollection,
} from "../shared/aggregate";
import { exportSessionFileRpc, openInFileManagerRpc } from "../shared/rpc";
import {
  formatSessionsAsJson,
  formatSessionsAsMarkdown,
  suggestExportFilename,
  type ExportableSession,
  type SessionExportMeta,
} from "../shared/session-export";
import type { CollectionConfigEntry, collectionsConfig } from "../shared/settings";
import {
  executeSessionTransfer,
  fetchFullAgentTimeline,
  fetchProviderOptionsForHost,
  resolveInitialProviderSelection,
  type ProviderModelChoice,
  type SessionSourceAgent,
  type TransferDestination,
} from "./session-transfer";
import type { WorkspaceTarget } from "./workspace-row";

type ReadySettings = Extract<SettingsState<typeof collectionsConfig.schema>, { status: "ready" }>;

function makeCollectionId(): string {
  return `col_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function AgentMetaCollector({
  reference,
  onMeta,
}: {
  reference: AgentRef;
  onMeta(meta: SessionSourceAgent): void;
}) {
  const snapshot = useAgent(reference, (agent) => ({
    title: agent.title,
    provider: agent.provider,
    model: agent.model,
    createdAt: agent.createdAt,
  }));

  const title = snapshot?.title ?? null;
  const provider = snapshot?.provider ?? "";
  const model = snapshot?.model ?? null;
  const createdAt = snapshot?.createdAt;

  useEffect(() => {
    if (!provider) return;
    onMeta({
      agentId: reference.id,
      title,
      provider,
      model,
      createdAt,
    });
  }, [createdAt, model, onMeta, provider, reference.id, title]);

  return null;
}

function AgentSelectionRow({
  agent,
  selected,
  theme,
  onPress,
}: {
  agent: SessionSourceAgent;
  selected: boolean;
  theme: PluginSidebarViewProps["theme"];
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={[
        styles.optionRow,
        {
          backgroundColor: theme.colors.surface1,
          borderColor: selected ? theme.colors.accent : theme.colors.border,
        },
      ]}
    >
      <Icon
        name={selected ? "Check" : "MessageSquare"}
        size={14}
        color={selected ? theme.colors.accent : theme.colors.foregroundMuted}
      />
      <View style={styles.optionText}>
        <Text
          numberOfLines={1}
          style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 12 }}
        >
          {agent.title?.trim() || agent.agentId}
        </Text>
        <Text
          numberOfLines={1}
          style={{ color: theme.colors.foregroundMuted, fontSize: (theme.fontSize?.sm ?? 12) - 1 }}
        >
          {agent.model ? `${agent.provider}/${agent.model}` : agent.provider}
        </Text>
      </View>
    </Pressable>
  );
}

function ExportSessionModalBody({
  target,
  hostLabel,
  projectName,
  theme,
  onClose,
}: {
  target: WorkspaceTarget;
  hostLabel: string;
  projectName: string | null;
  theme: PluginSidebarViewProps["theme"];
  onClose(): void;
}) {
  const toast = useToast();
  const exportFile = useRpc(exportSessionFileRpc);
  const openFolder = useRpc(openInFileManagerRpc);
  const agentRefs = useAgents({
    where: (a) => a.workspace.key === target.reference.key && !a.background,
    orderBy: ["lastActivityAt", "desc"],
  });
  const [agentsById, setAgentsById] = useState<Readonly<Record<string, SessionSourceAgent>>>({});
  const [scope, setScope] = useState<string>("all");
  const [format, setFormat] = useState<"md" | "json">("md");
  const [includeToolCalls, setIncludeToolCalls] = useState(true);
  const [includeReasoning, setIncludeReasoning] = useState(false);
  const [exportDir, setExportDir] = useState(() =>
    target.snapshot.directory
      ? `${target.snapshot.directory}/.paseo-exports`
      : "~/Downloads",
  );
  const [busy, setBusy] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);

  const onAgentMeta = useCallback((meta: SessionSourceAgent) => {
    setAgentsById((current) => {
      const prev = current[meta.agentId];
      if (
        prev &&
        prev.title === meta.title &&
        prev.provider === meta.provider &&
        prev.model === meta.model &&
        prev.createdAt === meta.createdAt
      ) {
        return current;
      }
      return { ...current, [meta.agentId]: meta };
    });
  }, []);

  const orderedAgents = useMemo(
    () =>
      agentRefs
        .map((ref) => agentsById[ref.id])
        .filter((item): item is SessionSourceAgent => Boolean(item)),
    [agentRefs, agentsById],
  );

  const buildOutput = useCallback(async () => {
    const selectedAgents =
      scope === "all"
        ? orderedAgents
        : orderedAgents.filter((agent) => agent.agentId === scope);
    if (selectedAgents.length === 0) {
      throw new Error("No session found to export");
    }

    const sessions: ExportableSession[] = [];
    for (const agent of selectedAgents) {
      const entries = await fetchFullAgentTimeline(target.reference.hostId, agent.agentId);
      sessions.push({
        agentId: agent.agentId,
        title: agent.title,
        provider: agent.provider,
        model: agent.model,
        createdAt: agent.createdAt,
        entries,
      });
    }

    const meta: SessionExportMeta = {
      workspaceTitle: target.snapshot.title || "Workspace",
      projectName,
      directory: target.snapshot.directory,
      branch: target.snapshot.branch,
      hostLabel,
      exportedAt: new Date().toISOString(),
    };
    const options = { includeToolCalls, includeReasoning };
    const content =
      format === "md"
        ? formatSessionsAsMarkdown(meta, sessions, options)
        : formatSessionsAsJson(meta, sessions, options);
    const filename = suggestExportFilename(meta.workspaceTitle, format, meta.exportedAt);
    return { content, filename };
  }, [
    format,
    hostLabel,
    includeReasoning,
    includeToolCalls,
    orderedAgents,
    projectName,
    scope,
    target.reference.hostId,
    target.snapshot.branch,
    target.snapshot.directory,
    target.snapshot.title,
  ]);

  const handleCopy = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { content } = await buildOutput();
      await copyText(content);
      toast.show("Copied session export to clipboard", { variant: "success" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [buildOutput, busy, toast]);

  const handleSave = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { content, filename } = await buildOutput();
      const result = await exportFile({
        directory: exportDir.trim() || "~/Downloads",
        filename,
        content,
      });
      setSavedPath(result.filePath);
      toast.show(`Saved ${filename}`, { variant: "success" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [buildOutput, busy, exportDir, exportFile, toast]);

  const sectionStyle = useMemo(
    () => ({
      color: theme.colors.foregroundMuted,
      fontSize: (theme.fontSize?.sm ?? 12) - 1,
      fontWeight: "600" as const,
      marginTop: 6,
    }),
    [theme.colors.foregroundMuted, theme.fontSize?.sm],
  );
  const textStyle = useMemo(
    () => ({ color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 12 }),
    [theme.colors.foreground, theme.fontSize?.sm],
  );
  const mutedStyle = useMemo(
    () => ({ color: theme.colors.foregroundMuted, fontSize: (theme.fontSize?.sm ?? 12) - 1 }),
    [theme.colors.foregroundMuted, theme.fontSize?.sm],
  );
  const inputStyle = useMemo(
    () => [
      styles.input,
      {
        color: theme.colors.foreground,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        fontSize: theme.fontSize?.sm ?? 12,
      },
    ],
    [theme.colors.border, theme.colors.foreground, theme.colors.surface1, theme.fontSize?.sm],
  );

  return (
    <View style={styles.container}>
      {agentRefs.map((ref) => (
        <AgentMetaCollector key={ref.key} reference={ref} onMeta={onAgentMeta} />
      ))}

      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <Text style={sectionStyle}>SESSIONS</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => setScope("all")}
          style={[
            styles.optionRow,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: scope === "all" ? theme.colors.accent : theme.colors.border,
            },
          ]}
        >
          <Icon
            name={scope === "all" ? "Check" : "Layers"}
            size={14}
            color={scope === "all" ? theme.colors.accent : theme.colors.foregroundMuted}
          />
          <Text style={textStyle}>All sessions in workspace ({orderedAgents.length})</Text>
        </Pressable>
        {orderedAgents.map((agent) => (
          <AgentSelectionRow
            key={agent.agentId}
            agent={agent}
            selected={scope === agent.agentId}
            theme={theme}
            onPress={() => setScope(agent.agentId)}
          />
        ))}

        <Text style={sectionStyle}>FORMAT</Text>
        <View style={styles.rowGap}>
          {(["md", "json"] as const).map((entry) => (
            <Pressable
              key={entry}
              accessibilityRole="button"
              onPress={() => setFormat(entry)}
              style={[
                styles.chipButton,
                {
                  backgroundColor: format === entry ? theme.colors.surface2 : theme.colors.surface1,
                  borderColor: format === entry ? theme.colors.accent : theme.colors.border,
                },
              ]}
            >
              <Text style={textStyle}>
                {entry === "md" ? "Markdown (.md)" : "JSON (.json)"}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={sectionStyle}>INCLUDE</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => setIncludeToolCalls((v) => !v)}
          style={[
            styles.optionRow,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: includeToolCalls ? theme.colors.accent : theme.colors.border,
            },
          ]}
        >
          <Icon
            name={includeToolCalls ? "Check" : "Wrench"}
            size={14}
            color={includeToolCalls ? theme.colors.accent : theme.colors.foregroundMuted}
          />
          <Text style={textStyle}>Include tool calls</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => setIncludeReasoning((v) => !v)}
          style={[
            styles.optionRow,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: includeReasoning ? theme.colors.accent : theme.colors.border,
            },
          ]}
        >
          <Icon
            name={includeReasoning ? "Check" : "Brain"}
            size={14}
            color={includeReasoning ? theme.colors.accent : theme.colors.foregroundMuted}
          />
          <Text style={textStyle}>Include reasoning traces</Text>
        </Pressable>

        <Text style={sectionStyle}>SAVE DIRECTORY (DAEMON HOST)</Text>
        <TextInput
          value={exportDir}
          onChangeText={setExportDir}
          placeholder="~/Downloads"
          placeholderTextColor={theme.colors.foregroundMuted}
          style={inputStyle}
        />

        {savedPath ? (
          <View
            style={[
              styles.savedBox,
              { backgroundColor: theme.colors.surface1, borderColor: theme.colors.statusSuccess },
            ]}
          >
            <Text numberOfLines={2} style={[textStyle, { flex: 1 }]}>
              Saved: {savedPath}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                void openFolder({ path: exportDir.trim() || "~/Downloads" }).catch((err) =>
                  toast.error(err instanceof Error ? err.message : String(err)),
                )
              }
            >
              <Icon name="FolderOpen" size={16} color={theme.colors.accent} />
            </Pressable>
          </View>
        ) : null}
      </ScrollView>

      <View
        style={[
          styles.footer,
          { borderTopColor: theme.colors.border, backgroundColor: theme.colors.surface0 },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          disabled={busy || orderedAgents.length === 0}
          onPress={() => void handleCopy()}
          style={[
            styles.optionRow,
            styles.flexButton,
            { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
            busy || orderedAgents.length === 0 ? styles.disabled : undefined,
          ]}
        >
          <Icon name="Copy" size={14} color={theme.colors.foreground} />
          <Text style={textStyle}>{busy ? "Working…" : "Copy"}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={busy || orderedAgents.length === 0}
          onPress={() => void handleSave()}
          style={[
            styles.primaryButton,
            styles.flexButton,
            { backgroundColor: theme.colors.accent },
            busy || orderedAgents.length === 0 ? styles.disabled : undefined,
          ]}
        >
          <Text
            style={{
              color: theme.colors.accentForeground,
              fontSize: theme.fontSize?.sm ?? 12,
              fontWeight: "600",
            }}
          >
            {busy ? "Saving…" : "Save file"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          style={[
            styles.optionRow,
            { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
          ]}
        >
          <Text style={mutedStyle}>Close</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function ExportSessionModal({
  target,
  hostLabel,
  projectName,
  theme,
  onClose,
}: {
  target: WorkspaceTarget | null;
  hostLabel: string;
  projectName: string | null;
  theme: PluginSidebarViewProps["theme"];
  onClose(): void;
}) {
  return (
    <Modal
      title={target ? `Export · ${target.snapshot.title}` : "Export session"}
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content scrollable={false}>
        {target ? (
          <ExportSessionModalBody
            target={target}
            hostLabel={hostLabel}
            projectName={projectName}
            theme={theme}
            onClose={onClose}
          />
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

export interface SessionTransferModalState {
  mode: "move" | "handoff";
  target: WorkspaceTarget;
}

function ExistingWorkspaceMetaRow({
  reference,
  hostLabel,
  selected,
  theme,
  onSelect,
}: {
  reference: WorkspaceRef;
  hostLabel: string;
  selected: boolean;
  theme: PluginSidebarViewProps["theme"];
  onSelect(): void;
}) {
  const ws = useWorkspace(reference, (item) => ({
    title: item.title,
    name: item.name,
    projectDisplayName: item.projectDisplayName,
  }));
  const displayTitle = ws ? (ws.title ?? ws.name) : reference.id;
  const metaParts = [ws?.projectDisplayName ?? null, hostLabel].filter(Boolean);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onSelect}
      style={[
        styles.optionRow,
        {
          backgroundColor: theme.colors.surface1,
          borderColor: selected ? theme.colors.accent : theme.colors.border,
        },
      ]}
    >
      <Icon
        name={selected ? "Check" : "GitBranch"}
        size={14}
        color={selected ? theme.colors.accent : theme.colors.foregroundMuted}
      />
      <View style={styles.optionText}>
        <Text
          numberOfLines={1}
          style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 12 }}
        >
          {displayTitle}
        </Text>
        <Text
          numberOfLines={1}
          style={{ color: theme.colors.foregroundMuted, fontSize: (theme.fontSize?.sm ?? 12) - 1 }}
        >
          {metaParts.join(" · ")}
        </Text>
      </View>
    </Pressable>
  );
}

function SessionTransferModalBody({
  mode,
  target,
  allProjects,
  hostsById,
  view,
  onClose,
  onArchiveWarnings,
}: {
  mode: "move" | "handoff";
  target: WorkspaceTarget;
  allProjects: readonly HostProjectRecord[];
  hostsById: ReadonlyMap<string, PluginHostSummary>;
  view: PluginSidebarViewProps;
  onClose(): void;
  onArchiveWarnings(reference: WorkspaceRef, title: string, warnings: string[]): void;
}) {
  const toast = useToast();
  const agentRefs = useAgents({
    where: (a) => a.workspace.key === target.reference.key && !a.background,
    orderBy: ["lastActivityAt", "desc"],
  });
  const otherWorkspaceRefs = useWorkspaces({
    where: (w) => w.ref.key !== target.reference.key && !w.background,
    orderBy: (a, b) =>
      (b.lastPromptAt ?? b.createdAt ?? "").localeCompare(a.lastPromptAt ?? a.createdAt ?? ""),
  });

  const [agentsById, setAgentsById] = useState<Readonly<Record<string, SessionSourceAgent>>>({});
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [destKind, setDestKind] = useState<"project" | "workspace">("project");
  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);
  const [selectedWorkspaceKey, setSelectedWorkspaceKey] = useState<string | null>(null);
  const [isolation, setIsolation] = useState<"directory" | "worktree">("directory");
  const [providerChoices, setProviderChoices] = useState<ProviderModelChoice[]>([]);
  const [providerSelection, setProviderSelection] = useState<string | null>(null);
  const [loadingProviders, setLoadingProviders] = useState(false);
  const [titleDraft, setTitleDraft] = useState(() =>
    mode === "handoff"
      ? `[Handoff] ${target.snapshot.title || "Task"}`
      : target.snapshot.title || "Moved session",
  );
  const [instructions, setInstructions] = useState("");
  const [archiveSource, setArchiveSource] = useState(mode === "move");
  const [busy, setBusy] = useState(false);

  const onAgentMeta = useCallback((meta: SessionSourceAgent) => {
    setAgentsById((current) => {
      const prev = current[meta.agentId];
      if (
        prev &&
        prev.title === meta.title &&
        prev.provider === meta.provider &&
        prev.model === meta.model &&
        prev.createdAt === meta.createdAt
      ) {
        return current;
      }
      return { ...current, [meta.agentId]: meta };
    });
  }, []);

  const orderedAgents = useMemo(
    () =>
      agentRefs
        .map((ref) => agentsById[ref.id])
        .filter((item): item is SessionSourceAgent => Boolean(item)),
    [agentRefs, agentsById],
  );

  useEffect(() => {
    if (!selectedAgentId && orderedAgents.length > 0) {
      setSelectedAgentId(orderedAgents[0]!.agentId);
    }
  }, [orderedAgents, selectedAgentId]);

  const onlineProjects = useMemo(
    () => allProjects.filter((p) => p.isHostOnline),
    [allProjects],
  );

  useEffect(() => {
    if (!selectedProjectKey && onlineProjects.length > 0) {
      const preferred =
        onlineProjects.find((p) => p.hostId === target.reference.hostId) ?? onlineProjects[0]!;
      setSelectedProjectKey(projectBindingKey(preferred.hostId, preferred.projectId));
    }
  }, [onlineProjects, selectedProjectKey, target.reference.hostId]);

  const selectedProject = useMemo(
    () =>
      onlineProjects.find(
        (p) => projectBindingKey(p.hostId, p.projectId) === selectedProjectKey,
      ) ?? null,
    [onlineProjects, selectedProjectKey],
  );

  const selectedWorkspaceRef = useMemo(
    () => otherWorkspaceRefs.find((ref) => ref.key === selectedWorkspaceKey) ?? null,
    [otherWorkspaceRefs, selectedWorkspaceKey],
  );

  const targetHostId =
    destKind === "workspace"
      ? (selectedWorkspaceRef?.hostId ?? null)
      : (selectedProject?.hostId ?? null);

  const sourceAgent = useMemo(
    () =>
      orderedAgents.find((a) => a.agentId === selectedAgentId) ?? orderedAgents[0] ?? null,
    [orderedAgents, selectedAgentId],
  );

  useEffect(() => {
    if (!targetHostId) {
      setProviderChoices([]);
      setProviderSelection(null);
      return;
    }
    let cancelled = false;
    setLoadingProviders(true);
    void fetchProviderOptionsForHost(targetHostId)
      .then((choices) => {
        if (cancelled) return;
        setProviderChoices(choices);
        setProviderSelection((current) => {
          if (current && choices.some((c) => c.selection === current)) return current;
          return resolveInitialProviderSelection(
            choices,
            sourceAgent?.provider ?? null,
            sourceAgent?.model ?? null,
          );
        });
      })
      .catch(() => {
        if (!cancelled) setProviderChoices([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingProviders(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sourceAgent?.model, sourceAgent?.provider, targetHostId]);

  useEffect(() => {
    if (selectedProject && selectedProject.kind !== "git" && isolation === "worktree") {
      setIsolation("directory");
    }
  }, [isolation, selectedProject]);

  const handleSubmit = useCallback(async () => {
    if (busy || !sourceAgent || !providerSelection) return;
    let destination: TransferDestination | null = null;
    if (destKind === "workspace" && selectedWorkspaceRef) {
      destination = {
        kind: "existing_workspace",
        hostId: selectedWorkspaceRef.hostId,
        workspaceId: selectedWorkspaceRef.id,
      };
    } else if (destKind === "project" && selectedProject) {
      destination = {
        kind: isolation,
        project: selectedProject,
      };
    }
    if (!destination) {
      toast.error("Choose a target project or workspace");
      return;
    }

    setBusy(true);
    try {
      const sourceProject = allProjects.find(
        (p) => p.hostId === target.reference.hostId && p.rootPath === target.snapshot.directory,
      );
      const result = await executeSessionTransfer({
        mode,
        sourceHostId: target.reference.hostId,
        sourceWorkspaceId: target.reference.id,
        sourceMeta: {
          workspaceTitle: target.snapshot.title || "Workspace",
          projectName: sourceProject?.displayName ?? null,
          directory: target.snapshot.directory,
          branch: target.snapshot.branch,
          hostLabel: hostsById.get(target.reference.hostId)?.label ?? target.reference.hostId,
          exportedAt: new Date().toISOString(),
        },
        sourceLabels: target.snapshot.labels,
        sourcePinned: target.snapshot.pinned,
        sourceAgents: [sourceAgent],
        destination,
        providerModel: providerSelection,
        workspaceTitle: titleDraft,
        agentTitle: titleDraft,
        instructions,
        archiveSource,
      });

      toast.show(
        mode === "move" ? "Moved session context to target" : "Handoff session created",
        { variant: "success" },
      );
      onClose();
      if (result.archiveWarnings.length > 0) {
        onArchiveWarnings(
          target.reference,
          target.snapshot.title,
          result.archiveWarnings,
        );
      }
      view.navigation.openWorkspace({
        kind: "workspace",
        hostId: result.targetHostId,
        id: result.workspaceId,
        key: JSON.stringify([result.targetHostId, result.workspaceId]),
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }, [
    allProjects,
    archiveSource,
    busy,
    destKind,
    hostsById,
    instructions,
    isolation,
    mode,
    onArchiveWarnings,
    onClose,
    providerSelection,
    selectedProject,
    selectedWorkspaceRef,
    sourceAgent,
    target.reference,
    target.snapshot.branch,
    target.snapshot.directory,
    target.snapshot.labels,
    target.snapshot.pinned,
    target.snapshot.title,
    titleDraft,
    toast,
    view.navigation,
  ]);

  const sectionStyle = useMemo(
    () => ({
      color: view.theme.colors.foregroundMuted,
      fontSize: (view.theme.fontSize?.sm ?? 12) - 1,
      fontWeight: "600" as const,
      marginTop: 6,
    }),
    [view.theme.colors.foregroundMuted, view.theme.fontSize?.sm],
  );
  const textStyle = useMemo(
    () => ({ color: view.theme.colors.foreground, fontSize: view.theme.fontSize?.sm ?? 12 }),
    [view.theme.colors.foreground, view.theme.fontSize?.sm],
  );
  const mutedStyle = useMemo(
    () => ({
      color: view.theme.colors.foregroundMuted,
      fontSize: (view.theme.fontSize?.sm ?? 12) - 1,
    }),
    [view.theme.colors.foregroundMuted, view.theme.fontSize?.sm],
  );
  const inputStyle = useMemo(
    () => [
      styles.input,
      {
        color: view.theme.colors.foreground,
        backgroundColor: view.theme.colors.surface1,
        borderColor: view.theme.colors.border,
        fontSize: view.theme.fontSize?.sm ?? 12,
      },
    ],
    [
      view.theme.colors.border,
      view.theme.colors.foreground,
      view.theme.colors.surface1,
      view.theme.fontSize?.sm,
    ],
  );

  return (
    <View style={styles.container}>
      {agentRefs.map((ref) => (
        <AgentMetaCollector key={ref.key} reference={ref} onMeta={onAgentMeta} />
      ))}

      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <Text style={mutedStyle}>
          {mode === "move"
            ? "Creates a fresh session in the target project/workspace with transferred conversation context (Paseo workspaces cannot be reparented in place)."
            : "Hands off the selected session's context to a fresh agent (same or different provider/model) with optional instructions."}
        </Text>

        <Text style={sectionStyle}>SOURCE SESSION</Text>
        {orderedAgents.length === 0 ? (
          <Text style={mutedStyle}>No non-background sessions found in this workspace.</Text>
        ) : (
          orderedAgents.map((agent) => (
            <AgentSelectionRow
              key={agent.agentId}
              agent={agent}
              selected={sourceAgent?.agentId === agent.agentId}
              theme={view.theme}
              onPress={() => setSelectedAgentId(agent.agentId)}
            />
          ))
        )}

        <Text style={sectionStyle}>DESTINATION</Text>
        <View style={styles.rowGap}>
          {(["project", "workspace"] as const).map((kind) => (
            <Pressable
              key={kind}
              accessibilityRole="button"
              onPress={() => setDestKind(kind)}
              style={[
                styles.chipButton,
                {
                  backgroundColor:
                    destKind === kind ? view.theme.colors.surface2 : view.theme.colors.surface1,
                  borderColor:
                    destKind === kind ? view.theme.colors.accent : view.theme.colors.border,
                },
              ]}
            >
              <Text style={textStyle}>
                {kind === "project" ? "Target project" : "Existing workspace"}
              </Text>
            </Pressable>
          ))}
        </View>

        {destKind === "project" ? (
          <>
            {onlineProjects.map((project) => {
              const key = projectBindingKey(project.hostId, project.projectId);
              const selected = selectedProjectKey === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  onPress={() => setSelectedProjectKey(key)}
                  style={[
                    styles.optionRow,
                    {
                      backgroundColor: view.theme.colors.surface1,
                      borderColor: selected ? view.theme.colors.accent : view.theme.colors.border,
                    },
                  ]}
                >
                  <Icon
                    name={selected ? "Check" : "Folder"}
                    size={14}
                    color={selected ? view.theme.colors.accent : view.theme.colors.foregroundMuted}
                  />
                  <View style={styles.optionText}>
                    <Text numberOfLines={1} style={textStyle}>
                      {project.displayName} · {project.hostLabel}
                    </Text>
                    <Text numberOfLines={1} style={mutedStyle}>
                      {project.rootPath}
                    </Text>
                  </View>
                </Pressable>
              );
            })}

            {selectedProject?.kind === "git" ? (
              <View style={styles.rowGap}>
                {(["directory", "worktree"] as const).map((choice) => (
                  <Pressable
                    key={choice}
                    accessibilityRole="button"
                    onPress={() => setIsolation(choice)}
                    style={[
                      styles.chipButton,
                      {
                        backgroundColor:
                          isolation === choice
                            ? view.theme.colors.surface2
                            : view.theme.colors.surface1,
                        borderColor:
                          isolation === choice
                            ? view.theme.colors.accent
                            : view.theme.colors.border,
                      },
                    ]}
                  >
                    <Text style={textStyle}>
                      {choice === "directory" ? "Project directory" : "New worktree"}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </>
        ) : otherWorkspaceRefs.length === 0 ? (
          <Text style={mutedStyle}>No other active workspaces available.</Text>
        ) : (
          otherWorkspaceRefs.slice(0, 30).map((wsRef) => (
            <ExistingWorkspaceMetaRow
              key={wsRef.key}
              reference={wsRef}
              hostLabel={hostsById.get(wsRef.hostId)?.label ?? wsRef.hostId}
              selected={selectedWorkspaceKey === wsRef.key}
              theme={view.theme}
              onSelect={() => setSelectedWorkspaceKey(wsRef.key)}
            />
          ))
        )}

        <Text style={sectionStyle}>TARGET PROVIDER / MODEL</Text>
        {loadingProviders ? (
          <Text style={mutedStyle}>Loading providers for target host…</Text>
        ) : providerChoices.length === 0 ? (
          <Text style={mutedStyle}>No selectable models reported on target host.</Text>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
            {providerChoices.map((choice) => {
              const selected = providerSelection === choice.selection;
              return (
                <Pressable
                  key={choice.selection}
                  accessibilityRole="button"
                  onPress={() => setProviderSelection(choice.selection)}
                  style={[
                    styles.chipButton,
                    {
                      backgroundColor: selected
                        ? view.theme.colors.surface2
                        : view.theme.colors.surface1,
                      borderColor: selected ? view.theme.colors.accent : view.theme.colors.border,
                    },
                  ]}
                >
                  <Text style={textStyle} numberOfLines={1}>
                    {choice.providerLabel}: {choice.modelLabel}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        <Text style={sectionStyle}>TITLE</Text>
        <TextInput
          value={titleDraft}
          onChangeText={setTitleDraft}
          placeholder="Session title"
          placeholderTextColor={view.theme.colors.foregroundMuted}
          style={inputStyle}
        />

        <Text style={sectionStyle}>
          {mode === "handoff" ? "HANDOFF INSTRUCTIONS (OPTIONAL)" : "NOTES (OPTIONAL)"}
        </Text>
        <TextInput
          value={instructions}
          onChangeText={setInstructions}
          placeholder={
            mode === "handoff"
              ? "What should the receiving agent focus on next?"
              : "Any extra note for the moved session"
          }
          placeholderTextColor={view.theme.colors.foregroundMuted}
          multiline
          style={[inputStyle, styles.multilineInput]}
        />

        <Pressable
          accessibilityRole="button"
          onPress={() => setArchiveSource((v) => !v)}
          style={[
            styles.optionRow,
            {
              backgroundColor: view.theme.colors.surface1,
              borderColor: archiveSource ? view.theme.colors.accent : view.theme.colors.border,
            },
          ]}
        >
          <Icon
            name={archiveSource ? "Check" : "Archive"}
            size={14}
            color={archiveSource ? view.theme.colors.accent : view.theme.colors.foregroundMuted}
          />
          <Text style={textStyle}>Archive original workspace after transfer</Text>
        </Pressable>
      </ScrollView>

      <View
        style={[
          styles.footer,
          { borderTopColor: view.theme.colors.border, backgroundColor: view.theme.colors.surface0 },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          style={[
            styles.optionRow,
            styles.flexButton,
            { backgroundColor: view.theme.colors.surface1, borderColor: view.theme.colors.border },
          ]}
        >
          <Text style={mutedStyle}>Cancel</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={busy || !sourceAgent || !providerSelection}
          onPress={() => void handleSubmit()}
          style={[
            styles.primaryButton,
            styles.flexButton,
            { backgroundColor: view.theme.colors.accent },
            busy || !sourceAgent || !providerSelection ? styles.disabled : undefined,
          ]}
        >
          <Text
            style={{
              color: view.theme.colors.accentForeground,
              fontSize: view.theme.fontSize?.sm ?? 12,
              fontWeight: "600",
            }}
          >
            {busy
              ? "Transferring…"
              : mode === "move"
                ? "Move session"
                : "Create handoff"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function SessionTransferModal({
  state,
  allProjects,
  hostsById,
  view,
  onClose,
  onArchiveWarnings,
}: {
  state: SessionTransferModalState | null;
  allProjects: readonly HostProjectRecord[];
  hostsById: ReadonlyMap<string, PluginHostSummary>;
  view: PluginSidebarViewProps;
  onClose(): void;
  onArchiveWarnings(reference: WorkspaceRef, title: string, warnings: string[]): void;
}) {
  const title = !state
    ? "Transfer session"
    : state.mode === "move"
      ? `Move · ${state.target.snapshot.title}`
      : `Handoff · ${state.target.snapshot.title}`;

  return (
    <Modal
      title={title}
      open={state !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content scrollable={false}>
        {state ? (
          <SessionTransferModalBody
            mode={state.mode}
            target={state.target}
            allProjects={allProjects}
            hostsById={hostsById}
            view={view}
            onClose={onClose}
            onArchiveWarnings={onArchiveWarnings}
          />
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

export interface MoveProjectTarget {
  label: string;
  project: HostProjectRecord;
}

export function MoveProjectToCollectionModal({
  target,
  tree,
  settings,
  theme,
  onCreateNewCollection,
  onClose,
}: {
  target: MoveProjectTarget | null;
  tree: AggregatedSidebarTree;
  settings: ReadySettings | null;
  theme: PluginSidebarViewProps["theme"];
  onCreateNewCollection(project: HostProjectRecord): void;
  onClose(): void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const projectKey = target
    ? (extractRemoteKey(target.project.projectKey) ??
      projectBindingKey(target.project.hostId, target.project.projectId))
    : null;
  const bindingKey = target
    ? projectBindingKey(target.project.hostId, target.project.projectId)
    : null;

  const moveToCollection = useCallback(
    async (destination: LogicalCollection | "standalone") => {
      if (!target || !settings || !projectKey || !bindingKey || busy) return;
      setBusy(true);
      const remote = extractRemoteKey(target.project.projectKey);
      const matchesProject = (key: string) =>
        key === projectKey || key === bindingKey || (remote !== null && key === remote);

      let nextCollections: CollectionConfigEntry[] = settings.values.collections.map((entry) => ({
        ...entry,
        rootBindings: entry.rootBindings.filter(
          (b) => projectBindingKey(b.hostId, b.projectId) !== bindingKey,
        ),
        extraProjectKeys: entry.extraProjectKeys.filter((k) => !matchesProject(k)),
        childRemoteKeys: entry.childRemoteKeys.filter((k) => !matchesProject(k)),
        excludedProjectKeys:
          destination === "standalone"
            ? entry.excludedProjectKeys
            : entry.excludedProjectKeys.filter((k) => !matchesProject(k)),
      }));

      if (destination === "standalone") {
        // Also exclude from any explicit collection whose umbrella root contains this project.
        nextCollections = nextCollections.map((entry) => {
          const collectionObj = tree.collections.find((c) => c.configId === entry.id);
          const containsProject = collectionObj?.subProjects.some((sub) =>
            sub.placements.some(
              (p) => projectBindingKey(p.hostId, p.projectId) === bindingKey,
            ),
          );
          if (!containsProject) return entry;
          return {
            ...entry,
            excludedProjectKeys: Array.from(new Set([...entry.excludedProjectKeys, projectKey])),
          };
        });
      } else {
        const destId = destination.configId ?? makeCollectionId();
        const existingIdx = nextCollections.findIndex((entry) => entry.id === destId);
        if (existingIdx >= 0) {
          const current = nextCollections[existingIdx]!;
          nextCollections[existingIdx] = {
            ...current,
            extraProjectKeys: Array.from(new Set([...current.extraProjectKeys, projectKey])),
            childRemoteKeys: remote
              ? Array.from(new Set([...current.childRemoteKeys, remote]))
              : current.childRemoteKeys,
            excludedProjectKeys: current.excludedProjectKeys.filter((k) => !matchesProject(k)),
          };
        } else {
          // Materialize auto-detected collection into an explicit override.
          nextCollections.push({
            id: destId,
            name: destination.displayName,
            icon: destination.icon || "FolderKanban",
            color: destination.color,
            rootBindings: destination.topLevelPlacements.map((p) => ({
              hostId: p.hostId,
              projectId: p.projectId,
              lastKnownName: p.displayName,
              lastKnownRootPath: p.rootPath,
            })),
            childRemoteKeys: Array.from(
              new Set([
                ...destination.childRemoteKeys,
                ...(remote ? [remote] : []),
              ]),
            ),
            extraProjectKeys: [projectKey],
            excludedProjectKeys: [],
          });
        }
      }

      const ok = await settings.save(
        { ...settings.values, collections: nextCollections },
        settings.revision,
      );
      setBusy(false);
      if (ok) {
        toast.show(
          destination === "standalone"
            ? `Moved ${target.label} to Standalone`
            : `Moved ${target.label} to ${destination.displayName}`,
          { variant: "success" },
        );
        onClose();
      } else {
        toast.error(settings.saveError ?? "Failed to update collection");
        void settings.reload();
      }
    },
    [bindingKey, busy, onClose, projectKey, settings, target, toast, tree.collections],
  );

  const textStyle = useMemo(
    () => ({ color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 12 }),
    [theme.colors.foreground, theme.fontSize?.sm],
  );
  const mutedStyle = useMemo(
    () => ({ color: theme.colors.foregroundMuted, fontSize: (theme.fontSize?.sm ?? 12) - 1 }),
    [theme.colors.foregroundMuted, theme.fontSize?.sm],
  );

  return (
    <Modal
      title={target ? `Move "${target.label}" to…` : "Move project"}
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content scrollable={false}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
          {!settings ? (
            <Text style={mutedStyle}>Host settings are loading or unavailable.</Text>
          ) : (
            <>
              {tree.collections.map((collection) => (
                <Pressable
                  key={collection.id}
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void moveToCollection(collection)}
                  style={[
                    styles.optionRow,
                    { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
                  ]}
                >
                  <Icon
                    name={collection.icon || "FolderKanban"}
                    size={15}
                    color={theme.colors.foreground}
                  />
                  <Text numberOfLines={1} style={[textStyle, { flex: 1 }]}>
                    {collection.displayName}
                  </Text>
                </Pressable>
              ))}

              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void moveToCollection("standalone")}
                style={[
                  styles.optionRow,
                  { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
                ]}
              >
                <Icon name="FolderMinus" size={15} color={theme.colors.foregroundMuted} />
                <Text style={mutedStyle}>Standalone (remove from collections)</Text>
              </Pressable>

              {target ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => {
                    onClose();
                    onCreateNewCollection(target.project);
                  }}
                  style={[
                    styles.optionRow,
                    { backgroundColor: theme.colors.surface1, borderColor: theme.colors.accent },
                  ]}
                >
                  <Icon name="FolderPlus" size={15} color={theme.colors.accent} />
                  <Text style={[textStyle, { color: theme.colors.accent }]}>
                    New collection…
                  </Text>
                </Pressable>
              ) : null}
            </>
          )}
        </ScrollView>
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
    maxHeight: 520,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 8,
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
  },
  optionText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowGap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  chipButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  multilineInput: {
    minHeight: 72,
    textAlignVertical: "top",
  },
  savedBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  footer: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  flexButton: {
    flex: 1,
    justifyContent: "center",
  },
  primaryButton: {
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: {
    opacity: 0.45,
  },
});
