import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  useAgent,
  useAgents,
  useRpc,
  useTranslation,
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
import { messages } from "./messages";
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

function ExportSessionOptionsSection({
  format,
  includeToolCalls,
  includeReasoning,
  exportDir,
  savedPath,
  theme,
  sectionStyle,
  textStyle,
  inputStyle,
  onChangeFormat,
  onToggleToolCalls,
  onToggleReasoning,
  onChangeExportDir,
  onOpenFolder,
}: {
  format: "md" | "json";
  includeToolCalls: boolean;
  includeReasoning: boolean;
  exportDir: string;
  savedPath: string | null;
  theme: PluginSidebarViewProps["theme"];
  sectionStyle: object;
  textStyle: object;
  inputStyle: object;
  onChangeFormat(value: "md" | "json"): void;
  onToggleToolCalls(): void;
  onToggleReasoning(): void;
  onChangeExportDir(value: string): void;
  onOpenFolder(): void;
}) {
  const { t } = useTranslation(messages);
  return (
    <>
      <Text style={sectionStyle}>{t("export.format")}</Text>
      <View style={styles.rowGap}>
        {(["md", "json"] as const).map((entry) => (
          <Pressable
            key={entry}
            accessibilityRole="button"
            onPress={() => onChangeFormat(entry)}
            style={[
              styles.chipButton,
              {
                backgroundColor: format === entry ? theme.colors.surface2 : theme.colors.surface1,
                borderColor: format === entry ? theme.colors.accent : theme.colors.border,
              },
            ]}
          >
            <Text style={textStyle}>
              {entry === "md" ? t("export.markdown") : t("export.json")}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={sectionStyle}>{t("export.include")}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onToggleToolCalls}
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
        <Text style={textStyle}>{t("export.includeToolCalls")}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={onToggleReasoning}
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
        <Text style={textStyle}>{t("export.includeReasoning")}</Text>
      </Pressable>

      <Text style={sectionStyle}>{t("export.saveDirectory")}</Text>
      <TextInput
        value={exportDir}
        onChangeText={onChangeExportDir}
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
            {t("export.savedAt", { path: savedPath })}
          </Text>
          <Pressable accessibilityRole="button" onPress={onOpenFolder}>
            <Icon name="FolderOpen" size={16} color={theme.colors.accent} />
          </Pressable>
        </View>
      ) : null}
    </>
  );
}

function ExportSessionFooter({
  busy,
  disabled,
  theme,
  textStyle,
  mutedStyle,
  onCopy,
  onSave,
  onClose,
}: {
  busy: boolean;
  disabled: boolean;
  theme: PluginSidebarViewProps["theme"];
  textStyle: object;
  mutedStyle: object;
  onCopy(): void;
  onSave(): void;
  onClose(): void;
}) {
  const { t } = useTranslation(messages);
  return (
    <View
      style={[
        styles.footer,
        { borderTopColor: theme.colors.border, backgroundColor: theme.colors.surface0 },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        onPress={onCopy}
        style={[
          styles.optionRow,
          styles.flexButton,
          { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
          disabled ? styles.disabled : undefined,
        ]}
      >
        <Icon name="Copy" size={14} color={theme.colors.foreground} />
        <Text style={textStyle}>{busy ? t("common.working") : t("common.copy")}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        onPress={onSave}
        style={[
          styles.primaryButton,
          styles.flexButton,
          { backgroundColor: theme.colors.accent },
          disabled ? styles.disabled : undefined,
        ]}
      >
        <Text
          style={{
            color: theme.colors.accentForeground,
            fontSize: theme.fontSize?.sm ?? 12,
            fontWeight: "600",
          }}
        >
          {busy ? t("common.saving") : t("export.saveFile")}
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
        <Text style={mutedStyle}>{t("common.close")}</Text>
      </Pressable>
    </View>
  );
}

function sameAgentMeta(prev: SessionSourceAgent | undefined, next: SessionSourceAgent): boolean {
  return (
    prev !== undefined &&
    prev.title === next.title &&
    prev.provider === next.provider &&
    prev.model === next.model &&
    prev.createdAt === next.createdAt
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
  const { t } = useTranslation(messages);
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
    target.snapshot.directory ? `${target.snapshot.directory}/.paseo-exports` : "~/Downloads",
  );
  const [busy, setBusy] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);

  const onAgentMeta = useCallback((meta: SessionSourceAgent) => {
    setAgentsById((current) =>
      sameAgentMeta(current[meta.agentId], meta) ? current : { ...current, [meta.agentId]: meta },
    );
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
      scope === "all" ? orderedAgents : orderedAgents.filter((agent) => agent.agentId === scope);
    if (selectedAgents.length === 0) throw new Error(t("export.noSessionError"));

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
      workspaceTitle: target.snapshot.title || t("common.workspaceFallback"),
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
    return { content, filename: suggestExportFilename(meta.workspaceTitle, format, meta.exportedAt) };
  }, [
    format,
    hostLabel,
    includeReasoning,
    includeToolCalls,
    orderedAgents,
    projectName,
    scope,
    t,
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
      toast.show(t("export.copiedToast"), { variant: "success" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [buildOutput, busy, t, toast]);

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
      toast.show(t("export.savedToast", { filename }), { variant: "success" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [buildOutput, busy, exportDir, exportFile, t, toast]);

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
        <Text style={sectionStyle}>{t("export.sessions")}</Text>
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
          <Text style={textStyle}>{t("export.allSessions", { count: orderedAgents.length })}</Text>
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
        <ExportSessionOptionsSection
          format={format}
          includeToolCalls={includeToolCalls}
          includeReasoning={includeReasoning}
          exportDir={exportDir}
          savedPath={savedPath}
          theme={theme}
          sectionStyle={sectionStyle}
          textStyle={textStyle}
          inputStyle={inputStyle}
          onChangeFormat={setFormat}
          onToggleToolCalls={() => setIncludeToolCalls((v) => !v)}
          onToggleReasoning={() => setIncludeReasoning((v) => !v)}
          onChangeExportDir={setExportDir}
          onOpenFolder={() =>
            void openFolder({ path: exportDir.trim() || "~/Downloads" }).catch((err) =>
              toast.error(err instanceof Error ? err.message : String(err)),
            )
          }
        />
      </ScrollView>
      <ExportSessionFooter
        busy={busy}
        disabled={busy || orderedAgents.length === 0}
        theme={theme}
        textStyle={textStyle}
        mutedStyle={mutedStyle}
        onCopy={() => void handleCopy()}
        onSave={() => void handleSave()}
        onClose={onClose}
      />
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
  const { t } = useTranslation(messages);
  return (
    <Modal
      title={
        target ? t("export.titleWithName", { name: target.snapshot.title }) : t("export.title")
      }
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

function resolveTransferDestination(input: {
  destKind: "project" | "workspace";
  selectedWorkspaceRef: WorkspaceRef | null;
  selectedProject: HostProjectRecord | null;
  isolation: "directory" | "worktree";
}): TransferDestination | null {
  if (input.destKind === "workspace" && input.selectedWorkspaceRef) {
    return {
      kind: "existing_workspace",
      hostId: input.selectedWorkspaceRef.hostId,
      workspaceId: input.selectedWorkspaceRef.id,
    };
  }
  if (input.destKind === "project" && input.selectedProject) {
    return { kind: input.isolation, project: input.selectedProject };
  }
  return null;
}

function buildTransferSourceMeta(input: {
  target: WorkspaceTarget;
  allProjects: readonly HostProjectRecord[];
  hostsById: ReadonlyMap<string, PluginHostSummary>;
  fallbackTitle: string;
}): SessionExportMeta {
  const { target, allProjects, hostsById, fallbackTitle } = input;
  const sourceProject = allProjects.find(
    (p) => p.hostId === target.reference.hostId && p.rootPath === target.snapshot.directory,
  );
  return {
    workspaceTitle: target.snapshot.title || fallbackTitle,
    projectName: sourceProject?.displayName ?? null,
    directory: target.snapshot.directory,
    branch: target.snapshot.branch,
    hostLabel: hostsById.get(target.reference.hostId)?.label ?? target.reference.hostId,
    exportedAt: new Date().toISOString(),
  };
}

function TransferDestinationSection({
  destKind,
  onlineProjects,
  selectedProjectKey,
  selectedProject,
  isolation,
  otherWorkspaceRefs,
  hostsById,
  selectedWorkspaceKey,
  theme,
  sectionStyle,
  textStyle,
  mutedStyle,
  onChangeDestKind,
  onSelectProjectKey,
  onChangeIsolation,
  onSelectWorkspaceKey,
}: {
  destKind: "project" | "workspace";
  onlineProjects: readonly HostProjectRecord[];
  selectedProjectKey: string | null;
  selectedProject: HostProjectRecord | null;
  isolation: "directory" | "worktree";
  otherWorkspaceRefs: readonly WorkspaceRef[];
  hostsById: ReadonlyMap<string, PluginHostSummary>;
  selectedWorkspaceKey: string | null;
  theme: PluginSidebarViewProps["theme"];
  sectionStyle: object;
  textStyle: object;
  mutedStyle: object;
  onChangeDestKind(kind: "project" | "workspace"): void;
  onSelectProjectKey(key: string): void;
  onChangeIsolation(value: "directory" | "worktree"): void;
  onSelectWorkspaceKey(key: string): void;
}) {
  const { t } = useTranslation(messages);
  return (
    <>
      <Text style={sectionStyle}>{t("transfer.destination")}</Text>
      <View style={styles.rowGap}>
        {(["project", "workspace"] as const).map((kind) => (
          <Pressable
            key={kind}
            accessibilityRole="button"
            onPress={() => onChangeDestKind(kind)}
            style={[
              styles.chipButton,
              {
                backgroundColor: destKind === kind ? theme.colors.surface2 : theme.colors.surface1,
                borderColor: destKind === kind ? theme.colors.accent : theme.colors.border,
              },
            ]}
          >
            <Text style={textStyle}>
              {kind === "project" ? t("transfer.targetProject") : t("transfer.existingWorkspace")}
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
                onPress={() => onSelectProjectKey(key)}
                style={[
                  styles.optionRow,
                  {
                    backgroundColor: theme.colors.surface1,
                    borderColor: selected ? theme.colors.accent : theme.colors.border,
                  },
                ]}
              >
                <Icon
                  name={selected ? "Check" : "Folder"}
                  size={14}
                  color={selected ? theme.colors.accent : theme.colors.foregroundMuted}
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
                  onPress={() => onChangeIsolation(choice)}
                  style={[
                    styles.chipButton,
                    {
                      backgroundColor:
                        isolation === choice ? theme.colors.surface2 : theme.colors.surface1,
                      borderColor:
                        isolation === choice ? theme.colors.accent : theme.colors.border,
                    },
                  ]}
                >
                  <Text style={textStyle}>
                    {choice === "directory"
                      ? t("transfer.projectDirectory")
                      : t("transfer.newWorktree")}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </>
      ) : otherWorkspaceRefs.length === 0 ? (
        <Text style={mutedStyle}>{t("transfer.noOtherWorkspaces")}</Text>
      ) : (
        otherWorkspaceRefs.slice(0, 30).map((wsRef) => (
          <ExistingWorkspaceMetaRow
            key={wsRef.key}
            reference={wsRef}
            hostLabel={hostsById.get(wsRef.hostId)?.label ?? wsRef.hostId}
            selected={selectedWorkspaceKey === wsRef.key}
            theme={theme}
            onSelect={() => onSelectWorkspaceKey(wsRef.key)}
          />
        ))
      )}
    </>
  );
}

function TransferProviderSection({
  loadingProviders,
  providerChoices,
  providerSelection,
  theme,
  sectionStyle,
  textStyle,
  mutedStyle,
  onSelectProvider,
}: {
  loadingProviders: boolean;
  providerChoices: readonly ProviderModelChoice[];
  providerSelection: string | null;
  theme: PluginSidebarViewProps["theme"];
  sectionStyle: object;
  textStyle: object;
  mutedStyle: object;
  onSelectProvider(selection: string): void;
}) {
  const { t } = useTranslation(messages);
  return (
    <>
      <Text style={sectionStyle}>{t("transfer.targetProviderModel")}</Text>
      {loadingProviders ? (
        <Text style={mutedStyle}>{t("transfer.loadingProviders")}</Text>
      ) : providerChoices.length === 0 ? (
        <Text style={mutedStyle}>{t("transfer.noModels")}</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
          {providerChoices.map((choice) => {
            const selected = providerSelection === choice.selection;
            return (
              <Pressable
                key={choice.selection}
                accessibilityRole="button"
                onPress={() => onSelectProvider(choice.selection)}
                style={[
                  styles.chipButton,
                  {
                    backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface1,
                    borderColor: selected ? theme.colors.accent : theme.colors.border,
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
    </>
  );
}

function TransferFooter({
  mode,
  busy,
  disabled,
  theme,
  mutedStyle,
  onClose,
  onSubmit,
}: {
  mode: "move" | "handoff";
  busy: boolean;
  disabled: boolean;
  theme: PluginSidebarViewProps["theme"];
  mutedStyle: object;
  onClose(): void;
  onSubmit(): void;
}) {
  const { t } = useTranslation(messages);
  const submitLabel = busy
    ? t("transfer.transferring")
    : mode === "move"
      ? t("transfer.moveSubmit")
      : t("transfer.handoffSubmit");
  return (
    <View
      style={[
        styles.footer,
        { borderTopColor: theme.colors.border, backgroundColor: theme.colors.surface0 },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        onPress={onClose}
        style={[
          styles.optionRow,
          styles.flexButton,
          { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
        ]}
      >
        <Text style={mutedStyle}>{t("common.cancel")}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        onPress={onSubmit}
        style={[
          styles.primaryButton,
          styles.flexButton,
          { backgroundColor: theme.colors.accent },
          disabled ? styles.disabled : undefined,
        ]}
      >
        <Text
          style={{
            color: theme.colors.accentForeground,
            fontSize: theme.fontSize?.sm ?? 12,
            fontWeight: "600",
          }}
        >
          {submitLabel}
        </Text>
      </Pressable>
    </View>
  );
}

function useHostProviderChoices(
  targetHostId: string | null,
  sourceAgent: SessionSourceAgent | null,
  selectedSelection: string | null,
) {
  const [providerState, setProviderState] = useState<{
    hostId: string | null;
    choices: ProviderModelChoice[];
  }>({ hostId: null, choices: [] });

  useEffect(() => {
    if (!targetHostId) return;
    let cancelled = false;
    void fetchProviderOptionsForHost(targetHostId)
      .then((choices) => {
        if (!cancelled) setProviderState({ hostId: targetHostId, choices });
      })
      .catch(() => {
        if (!cancelled) setProviderState({ hostId: targetHostId, choices: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [targetHostId]);

  const loadingProviders = Boolean(targetHostId && providerState.hostId !== targetHostId);
  const providerChoices = useMemo(
    () => (targetHostId && providerState.hostId === targetHostId ? providerState.choices : []),
    [providerState.choices, providerState.hostId, targetHostId],
  );
  const effectiveProviderSelection = useMemo(() => {
    if (selectedSelection && providerChoices.some((c) => c.selection === selectedSelection)) {
      return selectedSelection;
    }
    return resolveInitialProviderSelection(
      providerChoices,
      sourceAgent?.provider ?? null,
      sourceAgent?.model ?? null,
    );
  }, [providerChoices, selectedSelection, sourceAgent?.model, sourceAgent?.provider]);

  return { loadingProviders, providerChoices, effectiveProviderSelection };
}

function buildTransferModalStyles(theme: PluginSidebarViewProps["theme"]) {
  const smFont = theme.fontSize?.sm ?? 12;
  return {
    sectionStyle: {
      color: theme.colors.foregroundMuted,
      fontSize: smFont - 1,
      fontWeight: "600" as const,
      marginTop: 6,
    },
    textStyle: { color: theme.colors.foreground, fontSize: smFont },
    mutedStyle: { color: theme.colors.foregroundMuted, fontSize: smFont - 1 },
    inputStyle: [
      styles.input,
      {
        color: theme.colors.foreground,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        fontSize: smFont,
      },
    ],
  };
}

function resolveDefaultProjectKey(
  onlineProjects: readonly HostProjectRecord[],
  sourceHostId: string,
): string | null {
  const preferred = onlineProjects.find((p) => p.hostId === sourceHostId) ?? onlineProjects[0];
  return preferred ? projectBindingKey(preferred.hostId, preferred.projectId) : null;
}

function resolveTransferSelection(input: {
  allProjects: readonly HostProjectRecord[];
  otherWorkspaceRefs: readonly WorkspaceRef[];
  orderedAgents: readonly SessionSourceAgent[];
  sourceHostId: string;
  destKind: "project" | "workspace";
  selectedProjectKey: string | null;
  selectedWorkspaceKey: string | null;
  selectedAgentId: string | null;
  isolation: "directory" | "worktree";
}) {
  const onlineProjects = input.allProjects.filter((p) => p.isHostOnline);
  const effectiveProjectKey =
    input.selectedProjectKey ?? resolveDefaultProjectKey(onlineProjects, input.sourceHostId);
  const selectedProject =
    onlineProjects.find((p) => projectBindingKey(p.hostId, p.projectId) === effectiveProjectKey) ??
    null;
  const selectedWorkspaceRef =
    input.otherWorkspaceRefs.find((ref) => ref.key === input.selectedWorkspaceKey) ?? null;
  const effectiveIsolation: "directory" | "worktree" =
    selectedProject?.kind === "git" ? input.isolation : "directory";
  const targetHostId =
    input.destKind === "workspace"
      ? (selectedWorkspaceRef?.hostId ?? null)
      : (selectedProject?.hostId ?? null);
  const sourceAgent =
    input.orderedAgents.find((a) => a.agentId === input.selectedAgentId) ??
    input.orderedAgents[0] ??
    null;
  return {
    onlineProjects,
    effectiveProjectKey,
    selectedProject,
    selectedWorkspaceRef,
    effectiveIsolation,
    targetHostId,
    sourceAgent,
  };
}

function useAppTranslation() {
  return useTranslation(messages);
}
type TranslateFn = ReturnType<typeof useAppTranslation>["t"];

function getTransferInitialTitle(
  mode: "move" | "handoff",
  snapshotTitle: string,
  t: TranslateFn,
): string {
  if (mode === "handoff") {
    return t("transfer.defaultHandoffTitle", { name: snapshotTitle || t("transfer.taskFallback") });
  }
  return snapshotTitle || t("transfer.defaultMovedTitle");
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
  const { t } = useTranslation(messages);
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
  const [providerSelection, setProviderSelection] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState(() =>
    getTransferInitialTitle(mode, target.snapshot.title, t),
  );
  const [instructions, setInstructions] = useState("");
  const [archiveSource, setArchiveSource] = useState(mode === "move");
  const [busy, setBusy] = useState(false);

  const onAgentMeta = useCallback((meta: SessionSourceAgent) => {
    setAgentsById((current) =>
      sameAgentMeta(current[meta.agentId], meta) ? current : { ...current, [meta.agentId]: meta },
    );
  }, []);

  const orderedAgents = useMemo(
    () =>
      agentRefs
        .map((ref) => agentsById[ref.id])
        .filter((item): item is SessionSourceAgent => Boolean(item)),
    [agentRefs, agentsById],
  );
  const {
    onlineProjects,
    effectiveProjectKey,
    selectedProject,
    selectedWorkspaceRef,
    effectiveIsolation,
    targetHostId,
    sourceAgent,
  } = useMemo(
    () =>
      resolveTransferSelection({
        allProjects,
        otherWorkspaceRefs,
        orderedAgents,
        sourceHostId: target.reference.hostId,
        destKind,
        selectedProjectKey,
        selectedWorkspaceKey,
        selectedAgentId,
        isolation,
      }),
    [
      allProjects,
      destKind,
      isolation,
      orderedAgents,
      otherWorkspaceRefs,
      selectedAgentId,
      selectedProjectKey,
      selectedWorkspaceKey,
      target.reference.hostId,
    ],
  );
  const { loadingProviders, providerChoices, effectiveProviderSelection } = useHostProviderChoices(
    targetHostId,
    sourceAgent,
    providerSelection,
  );
  const modalStyles = useMemo(() => buildTransferModalStyles(view.theme), [view.theme]);

  const handleSubmit = useCallback(async () => {
    if (busy || !sourceAgent || !effectiveProviderSelection) return;
    const destination = resolveTransferDestination({
      destKind,
      selectedWorkspaceRef,
      selectedProject,
      isolation: effectiveIsolation,
    });
    if (!destination) {
      toast.error(t("transfer.chooseDestinationError"));
      return;
    }
    setBusy(true);
    try {
      const result = await executeSessionTransfer({
        mode,
        sourceHostId: target.reference.hostId,
        sourceWorkspaceId: target.reference.id,
        sourceMeta: buildTransferSourceMeta({
          target,
          allProjects,
          hostsById,
          fallbackTitle: t("common.workspaceFallback"),
        }),
        sourceLabels: target.snapshot.labels,
        sourcePinned: target.snapshot.pinned,
        sourceAgents: [sourceAgent],
        destination,
        providerModel: effectiveProviderSelection,
        workspaceTitle: titleDraft,
        agentTitle: titleDraft,
        instructions,
        archiveSource,
      });
      toast.show(mode === "move" ? t("transfer.movedToast") : t("transfer.handoffCreatedToast"), {
        variant: "success",
      });
      onClose();
      if (result.archiveWarnings.length > 0) {
        onArchiveWarnings(target.reference, target.snapshot.title, result.archiveWarnings);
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
    effectiveIsolation,
    effectiveProviderSelection,
    hostsById,
    instructions,
    mode,
    onArchiveWarnings,
    onClose,
    selectedProject,
    selectedWorkspaceRef,
    sourceAgent,
    t,
    target,
    titleDraft,
    toast,
    view.navigation,
  ]);

  return (
    <View style={styles.container}>
      {agentRefs.map((ref) => (
        <AgentMetaCollector key={ref.key} reference={ref} onMeta={onAgentMeta} />
      ))}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <Text style={modalStyles.mutedStyle}>
          {mode === "move" ? t("transfer.moveHint") : t("transfer.handoffHint")}
        </Text>
        <Text style={modalStyles.sectionStyle}>{t("transfer.sourceSession")}</Text>
        {orderedAgents.length === 0 ? (
          <Text style={modalStyles.mutedStyle}>{t("transfer.noSessions")}</Text>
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
        <TransferDestinationSection
          destKind={destKind}
          onlineProjects={onlineProjects}
          selectedProjectKey={effectiveProjectKey}
          selectedProject={selectedProject}
          isolation={effectiveIsolation}
          otherWorkspaceRefs={otherWorkspaceRefs}
          hostsById={hostsById}
          selectedWorkspaceKey={selectedWorkspaceKey}
          theme={view.theme}
          sectionStyle={modalStyles.sectionStyle}
          textStyle={modalStyles.textStyle}
          mutedStyle={modalStyles.mutedStyle}
          onChangeDestKind={setDestKind}
          onSelectProjectKey={setSelectedProjectKey}
          onChangeIsolation={setIsolation}
          onSelectWorkspaceKey={setSelectedWorkspaceKey}
        />
        <TransferProviderSection
          loadingProviders={loadingProviders}
          providerChoices={providerChoices}
          providerSelection={effectiveProviderSelection}
          theme={view.theme}
          sectionStyle={modalStyles.sectionStyle}
          textStyle={modalStyles.textStyle}
          mutedStyle={modalStyles.mutedStyle}
          onSelectProvider={setProviderSelection}
        />
        <Text style={modalStyles.sectionStyle}>{t("transfer.titleLabel")}</Text>
        <TextInput
          value={titleDraft}
          onChangeText={setTitleDraft}
          placeholder={t("transfer.titlePlaceholder")}
          placeholderTextColor={view.theme.colors.foregroundMuted}
          style={modalStyles.inputStyle}
        />
        <Text style={modalStyles.sectionStyle}>
          {mode === "handoff" ? t("transfer.handoffInstructions") : t("transfer.moveNotes")}
        </Text>
        <TextInput
          value={instructions}
          onChangeText={setInstructions}
          placeholder={
            mode === "handoff" ? t("transfer.handoffPlaceholder") : t("transfer.movePlaceholder")
          }
          placeholderTextColor={view.theme.colors.foregroundMuted}
          multiline
          style={[modalStyles.inputStyle, styles.multilineInput]}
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
          <Text style={modalStyles.textStyle}>{t("transfer.archiveOriginal")}</Text>
        </Pressable>
      </ScrollView>
      <TransferFooter
        mode={mode}
        busy={busy}
        disabled={busy || !sourceAgent || !effectiveProviderSelection}
        theme={view.theme}
        mutedStyle={modalStyles.mutedStyle}
        onClose={onClose}
        onSubmit={() => void handleSubmit()}
      />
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
  const { t } = useTranslation(messages);
  const title = !state
    ? t("transfer.title")
    : state.mode === "move"
      ? t("transfer.moveTitle", { name: state.target.snapshot.title })
      : t("transfer.handoffTitle", { name: state.target.snapshot.title });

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
  const { t } = useTranslation(messages);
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
        key === projectKey ||
        key === bindingKey ||
        (remote !== null && (key === remote || extractRemoteKey(key) === remote));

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
            ? t("moveProject.movedStandaloneToast", { name: target.label })
            : t("moveProject.movedCollectionToast", {
                name: target.label,
                collection: destination.displayName,
              }),
          { variant: "success" },
        );
        onClose();
      } else {
        toast.error(settings.saveError ?? t("moveProject.updateFailed"));
        void settings.reload();
      }
    },
    [bindingKey, busy, onClose, projectKey, settings, t, target, toast, tree.collections],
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
      title={
        target
          ? t("moveProject.titleWithName", { name: target.label })
          : t("moveProject.title")
      }
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content scrollable={false}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
          {!settings ? (
            <Text style={mutedStyle}>{t("manage.hostSettingsUnavailable")}</Text>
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
                <Text style={mutedStyle}>{t("moveProject.standaloneOption")}</Text>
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
                    {t("moveProject.newCollection")}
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
