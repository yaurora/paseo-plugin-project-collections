import { stat } from "node:fs/promises";
import path from "node:path";
import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { isStrictParentPath } from "../shared/aggregate";
import { scanSubRepos } from "./scan";

export const COLLECTION_CREATE_SESSION_TOOL_NAME = "collection_create_session";

const CollectionCreateSessionInputSchema = z.object({
  repo: z
    .string()
    .min(1)
    .describe("Git sub-repository name (e.g. 'ai-portal') or path inside the current collection."),
  title: z
    .string()
    .min(1)
    .max(80)
    .describe("Explicit concise session title so the workspace is not named after the folder."),
  prompt: z.string().min(1).describe("Initial task prompt sent to the new agent session."),
  provider: z
    .string()
    .min(1)
    .optional()
    .describe("Optional provider/model selection (defaults to the first enabled default model)."),
  isolation: z.enum(["local", "worktree"]).default("local"),
  branchName: z.string().min(1).optional(),
  detached: z
    .boolean()
    .default(false)
    .describe("True creates an independent session; false attaches it as a subagent of the caller."),
});

export interface ResolvedGitTarget {
  name: string;
  path: string;
  remoteKey: string | null;
}

async function isGitDirectory(dirPath: string): Promise<boolean> {
  try {
    await stat(path.join(dirPath, ".git"));
    return true;
  } catch {
    return false;
  }
}

export async function resolveCollectionGitTarget(
  callerCwd: string,
  repoRef: string,
): Promise<ResolvedGitTarget> {
  const trimmedRef = repoRef.trim();
  if (!trimmedRef) {
    throw new Error("Repository name or path is required.");
  }

  const scan = await scanSubRepos({ rootPath: callerCwd });
  const gitRepos = scan.subRepos.filter((r) => r.isGit);

  const byName = gitRepos.find((r) => r.name.toLowerCase() === trimmedRef.toLowerCase());
  if (byName) {
    return { name: byName.name, path: byName.path, remoteKey: byName.remoteKey };
  }

  const resolvedCandidate = path.isAbsolute(trimmedRef)
    ? path.resolve(trimmedRef)
    : path.resolve(callerCwd, trimmedRef);

  if (!isStrictParentPath(callerCwd, resolvedCandidate)) {
    throw new Error(
      `Target "${trimmedRef}" is outside the current collection root (${path.resolve(callerCwd)}).`,
    );
  }

  const candidateStat = await stat(resolvedCandidate).catch(() => null);
  if (!candidateStat || !candidateStat.isDirectory()) {
    throw new Error(`Target directory does not exist: ${resolvedCandidate}`);
  }

  if (!(await isGitDirectory(resolvedCandidate))) {
    throw new Error(
      `Target "${resolvedCandidate}" is not a Git repository. Only Git sub-repositories can receive dispatched collection sessions.`,
    );
  }

  const exactMatch = gitRepos.find((r) => path.resolve(r.path) === resolvedCandidate);
  return {
    name: exactMatch?.name ?? path.basename(resolvedCandidate),
    path: resolvedCandidate,
    remoteKey: exactMatch?.remoteKey ?? null,
  };
}

export function buildCollectionSystemPromptHint(gitRepos: readonly ResolvedGitTarget[]): string {
  const listed = gitRepos
    .slice(0, 30)
    .map((repo) =>
      repo.remoteKey ? `- ${repo.name}: ${repo.path} (${repo.remoteKey})` : `- ${repo.name}: ${repo.path}`,
    )
    .join("\n");
  const extra =
    gitRepos.length > 30 ? `\n- ...and ${gitRepos.length - 30} more Git repositories` : "";
  return [
    "You are running inside a Project Collections top-level umbrella directory containing these Git sub-repositories:",
    listed + extra,
    `To start or delegate work inside one of those repositories, call the \`${COLLECTION_CREATE_SESSION_TOOL_NAME}\` tool with \`repo\`, an explicit \`title\`, and \`prompt\`.`,
  ].join("\n");
}

async function resolveDefaultProviderModel(
  paseo: Parameters<Parameters<typeof defineAgentTool>[0]["execute"]>[1]["paseo"],
  callerProvider: string,
): Promise<string> {
  if (callerProvider.includes("/")) return callerProvider;
  try {
    const snapshot = await paseo.providers.snapshot();
    const entries = (snapshot.entries ?? []).filter(
      (entry) => entry.enabled && entry.status !== "unavailable" && entry.status !== "error",
    );
    const preferred = entries.find((e) => e.provider === callerProvider) ?? entries[0];
    if (preferred) {
      const models = (preferred.models ?? []).filter((m) => m.isSelectable !== false);
      const picked = models.find((m) => m.isDefault) ?? models[0];
      if (picked) {
        return `${preferred.provider}/${picked.id}`;
      }
    }
  } catch {
    // Fall through to explicit error below.
  }
  throw new Error(
    "Could not determine a default provider/model. Pass `provider` in `<provider>/<model>` format.",
  );
}

export const collectionCreateSessionTool = defineAgentTool({
  name: COLLECTION_CREATE_SESSION_TOOL_NAME,
  title: "Create session in sub-repository",
  description:
    "Create a Paseo workspace and start an agent session inside a Git sub-repository of the current collection directory.",
  input: CollectionCreateSessionInputSchema,
  async execute(input, context) {
    try {
      const target = await resolveCollectionGitTarget(context.agent.cwd, input.repo);
      const title = input.title.trim();
      const prompt = input.prompt.trim();
      if (!title || !prompt) {
        return {
          isError: true,
          text: "Both `title` and `prompt` must be non-empty.",
        };
      }

      const provider = input.provider?.trim()
        ? input.provider.trim()
        : await resolveDefaultProviderModel(context.paseo, context.agent.provider);
      if (!provider.includes("/")) {
        return {
          isError: true,
          text: "Invalid `provider`: expected `<provider>/<model>` format.",
        };
      }

      const workspace = await context.paseo.workspaces.create({
        title,
        source:
          input.isolation === "worktree"
            ? {
                kind: "worktree",
                cwd: target.path,
                ...(input.branchName ? { branchName: input.branchName } : {}),
              }
            : {
                kind: "directory",
                path: target.path,
              },
      });

      const agent = await workspace.agents.create({
        config: { provider },
        title,
        prompt,
        ...(input.detached ? {} : { parent: context.agent.id }),
        metadata: {
          "project-collections.dispatch": {
            fromAgentId: context.agent.id,
            fromCwd: context.agent.cwd,
            repoName: target.name,
            repoPath: target.path,
          },
        },
      });

      const summary = {
        repo: target.name,
        path: target.path,
        workspaceId: workspace.id,
        agentId: agent.id,
        title,
        provider,
        isolation: input.isolation,
        detached: input.detached,
      };
      return {
        text: `Created session "${title}" in ${target.name} (${workspace.id} / ${agent.id}).`,
        structuredContent: summary,
      };
    } catch (error) {
      return {
        isError: true,
        text: error instanceof Error ? error.message : String(error),
      };
    }
  },
});

export async function enrichCollectionSessionOpen(request: {
  cwd: string;
  background: boolean;
  purpose: "interactive" | "history";
  capabilities: {
    readonly tools: boolean;
    readonly disabledTools: readonly string[];
    readonly appendSystemPrompt: boolean;
    readonly mcpServers: boolean;
  };
  appendSystemPrompt?: string[];
  tools: Array<typeof collectionCreateSessionTool>;
}): Promise<{
  appendSystemPrompt?: string[];
  tools: Array<typeof collectionCreateSessionTool>;
} | undefined> {
  if (request.background || request.purpose !== "interactive") return undefined;

  let gitRepos: ResolvedGitTarget[] = [];
  try {
    const scan = await scanSubRepos({ rootPath: request.cwd });
    gitRepos = scan.subRepos
      .filter((r) => r.isGit)
      .map((r) => ({ name: r.name, path: r.path, remoteKey: r.remoteKey }));
  } catch {
    return undefined;
  }

  if (gitRepos.length === 0) return undefined;

  const canAttachTool =
    request.capabilities.tools &&
    !request.capabilities.disabledTools.includes(COLLECTION_CREATE_SESSION_TOOL_NAME);

  const nextTools = canAttachTool
    ? [
        ...request.tools.filter((t) => t.name !== COLLECTION_CREATE_SESSION_TOOL_NAME),
        collectionCreateSessionTool,
      ]
    : request.tools;

  const nextPrompt =
    request.capabilities.appendSystemPrompt && canAttachTool
      ? [...(request.appendSystemPrompt ?? []), buildCollectionSystemPromptHint(gitRepos)]
      : request.appendSystemPrompt;

  if (!canAttachTool && nextPrompt === request.appendSystemPrompt) {
    return undefined;
  }

  return {
    tools: nextTools,
    ...(nextPrompt !== undefined ? { appendSystemPrompt: nextPrompt } : {}),
  };
}
