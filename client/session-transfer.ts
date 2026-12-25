import { getPaseoClient } from "@getpaseo/plugin/client";
import {
  buildHandoffPrompt,
  type ExportableSession,
  type ExportableTimelineEntry,
  type SessionExportMeta,
} from "../shared/session-export";
import type { HostProjectRecord } from "../shared/aggregate";

export interface ProviderModelChoice {
  providerId: string;
  providerLabel: string;
  modelId: string;
  modelLabel: string;
  /** Strictly `provider/model` as required by Paseo SDK `parseProviderModel`. */
  selection: string;
  isDefault: boolean;
}

export async function fetchFullAgentTimeline(
  hostId: string,
  agentId: string,
  maxEntries = 2000,
): Promise<ExportableTimelineEntry[]> {
  const client = getPaseoClient(hostId);
  const agent = client.agents.ref(agentId);
  const bySeq = new Map<number, ExportableTimelineEntry>();

  let page = await agent.timeline.refetch({ direction: "tail", limit: 200 });
  for (const entry of page.entries) {
    bySeq.set(entry.seqStart, {
      timestamp: entry.timestamp,
      provider: entry.provider,
      item: entry.item as unknown as Record<string, unknown>,
    });
  }

  let pagesFetched = 1;
  while (page.hasOlder && page.startCursor && bySeq.size < maxEntries && pagesFetched < 10) {
    page = await agent.timeline.refetch({
      direction: "before",
      cursor: page.startCursor,
      limit: 200,
    });
    if (page.entries.length === 0) break;
    let added = 0;
    for (const entry of page.entries) {
      if (!bySeq.has(entry.seqStart)) {
        bySeq.set(entry.seqStart, {
          timestamp: entry.timestamp,
          provider: entry.provider,
          item: entry.item as unknown as Record<string, unknown>,
        });
        added += 1;
      }
    }
    if (added === 0) break;
    pagesFetched += 1;
  }

  return Array.from(bySeq.entries())
    .sort(([left], [right]) => left - right)
    .map(([, entry]) => entry);
}

export async function fetchProviderOptionsForHost(hostId: string): Promise<ProviderModelChoice[]> {
  const snapshot = await getPaseoClient(hostId).providers.snapshot();
  const entries = snapshot.entries ?? [];
  const activeEntries = entries.filter(
    (entry) => entry.enabled && entry.status !== "unavailable" && entry.status !== "error",
  );
  const source = activeEntries.length > 0 ? activeEntries : entries.filter((entry) => entry.enabled);

  const choices: ProviderModelChoice[] = [];
  for (const entry of source) {
    const providerLabel = entry.label ?? entry.provider;
    const models = (entry.models ?? []).filter((m) => m.isSelectable !== false);
    for (const model of models) {
      choices.push({
        providerId: entry.provider,
        providerLabel,
        modelId: model.id,
        modelLabel: model.label || model.id,
        selection: `${entry.provider}/${model.id}`,
        isDefault: Boolean(model.isDefault),
      });
    }
  }
  return choices;
}

export function resolveInitialProviderSelection(
  choices: readonly ProviderModelChoice[],
  sourceProvider: string | null,
  sourceModel: string | null,
): string | null {
  if (choices.length === 0) return null;
  if (sourceProvider && sourceModel) {
    const exact = choices.find(
      (c) => c.providerId === sourceProvider && c.modelId === sourceModel,
    );
    if (exact) return exact.selection;
  }
  if (sourceProvider) {
    const sameProviderDefault = choices.find(
      (c) => c.providerId === sourceProvider && c.isDefault,
    );
    if (sameProviderDefault) return sameProviderDefault.selection;
    const sameProvider = choices.find((c) => c.providerId === sourceProvider);
    if (sameProvider) return sameProvider.selection;
  }
  return choices.find((c) => c.isDefault)?.selection ?? choices[0]!.selection;
}

export interface SessionSourceAgent {
  agentId: string;
  title: string | null;
  provider: string;
  model: string | null;
  createdAt?: string;
}

export type TransferDestination =
  | {
      kind: "directory";
      project: HostProjectRecord;
    }
  | {
      kind: "worktree";
      project: HostProjectRecord;
    }
  | {
      kind: "existing_workspace";
      hostId: string;
      workspaceId: string;
    };

export interface ExecuteSessionTransferInput {
  mode: "move" | "handoff";
  sourceHostId: string;
  sourceWorkspaceId: string;
  sourceMeta: SessionExportMeta;
  sourceLabels: readonly string[];
  sourcePinned: boolean;
  sourceAgents: readonly SessionSourceAgent[];
  destination: TransferDestination;
  providerModel: string;
  workspaceTitle: string;
  agentTitle: string;
  instructions?: string;
  archiveSource: boolean;
}

export interface ExecuteSessionTransferResult {
  targetHostId: string;
  workspaceId: string;
  agentId: string;
  archiveWarnings: string[];
}

export async function executeSessionTransfer(
  input: ExecuteSessionTransferInput,
): Promise<ExecuteSessionTransferResult> {
  const sessions: ExportableSession[] = [];
  for (const sourceAgent of input.sourceAgents) {
    const entries = await fetchFullAgentTimeline(input.sourceHostId, sourceAgent.agentId);
    sessions.push({
      agentId: sourceAgent.agentId,
      title: sourceAgent.title,
      provider: sourceAgent.provider,
      model: sourceAgent.model,
      createdAt: sourceAgent.createdAt,
      entries,
    });
  }

  const prompt = buildHandoffPrompt({
    mode: input.mode,
    meta: input.sourceMeta,
    sessions,
    instructions: input.instructions,
  });

  const targetHostId =
    input.destination.kind === "existing_workspace"
      ? input.destination.hostId
      : input.destination.project.hostId;
  const targetClient = getPaseoClient(targetHostId);

  let workspaceHandle: ReturnType<typeof targetClient.workspaces.ref>;
  let createdNewWorkspace = false;

  if (input.destination.kind === "existing_workspace") {
    workspaceHandle = targetClient.workspaces.ref(input.destination.workspaceId);
  } else if (input.destination.kind === "worktree") {
    workspaceHandle = await targetClient.workspaces.create({
      title: input.workspaceTitle.trim() || undefined,
      source: {
        kind: "worktree",
        cwd: input.destination.project.rootPath,
        projectId: input.destination.project.projectId,
      },
    });
    createdNewWorkspace = true;
  } else {
    workspaceHandle = await targetClient.workspaces.create({
      title: input.workspaceTitle.trim() || undefined,
      source: {
        kind: "directory",
        path: input.destination.project.rootPath,
        projectId: input.destination.project.projectId,
      },
    });
    createdNewWorkspace = true;
  }

  if (createdNewWorkspace && input.mode === "move") {
    if (input.sourcePinned) {
      await workspaceHandle.setPinned(true).catch(() => {});
    }
    for (const label of input.sourceLabels) {
      await workspaceHandle.setLabel(label, { assigned: true }).catch(() => {});
    }
  }

  const agentHandle = await workspaceHandle.agents.create({
    config: { provider: input.providerModel },
    title: input.agentTitle.trim() || undefined,
    prompt,
    metadata: {
      "project-collections.transfer": {
        mode: input.mode,
        fromHostId: input.sourceHostId,
        fromWorkspaceId: input.sourceWorkspaceId,
        fromAgentIds: input.sourceAgents.map((a) => a.agentId),
      },
    },
  });

  const archiveWarnings: string[] = [];
  if (input.archiveSource) {
    const sourceClient = getPaseoClient(input.sourceHostId);
    const result = await sourceClient.workspaces.ref(input.sourceWorkspaceId).archive();
    if (!result.archivedAt) {
      if (result.warnings && result.warnings.length > 0) {
        archiveWarnings.push(...result.warnings.map((w) => w.message));
      } else {
        archiveWarnings.push(result.error ?? "Archive was blocked by warnings.");
      }
    }
  }

  return {
    targetHostId,
    workspaceId: workspaceHandle.id,
    agentId: agentHandle.id,
    archiveWarnings,
  };
}
