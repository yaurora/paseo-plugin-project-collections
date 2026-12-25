import { useEffect, useMemo, useState } from "react";
import {
  getPaseoClient,
  useHosts,
  useProject,
  useProjects,
  type PluginHostSummary,
  type ProjectRef,
} from "@getpaseo/plugin/client";
import { projectBindingKey, type HostProjectRecord, type ProjectKind } from "../shared/aggregate";

interface RemoteProjectMeta {
  hostId: string;
  projectId: string;
  displayName: string;
  rootPath: string;
  kind: ProjectKind;
  projectKey: string | null;
}

type FallbackMetaMap = Readonly<Record<string, RemoteProjectMeta>>;

function normalizeMeta(
  hostId: string,
  project: {
    projectId: string;
    projectDisplayName: string;
    projectCustomName?: string | null;
    projectRootPath: string;
    projectKind: ProjectKind;
    projectKey?: string;
  },
): RemoteProjectMeta {
  return {
    hostId,
    projectId: project.projectId,
    displayName: project.projectCustomName ?? project.projectDisplayName,
    rootPath: project.projectRootPath,
    kind: project.projectKind,
    projectKey: project.projectKey ?? null,
  };
}

function sameMeta(left: RemoteProjectMeta | undefined, right: RemoteProjectMeta): boolean {
  return (
    left !== undefined &&
    left.hostId === right.hostId &&
    left.projectId === right.projectId &&
    left.displayName === right.displayName &&
    left.rootPath === right.rootPath &&
    left.kind === right.kind &&
    left.projectKey === right.projectKey
  );
}

/**
 * Headless fallback bridge mounted only when `projects.list()` has not yet returned
 * metadata for a project ref (e.g. initial load or offline/errored host).
 */
function ProjectSnapshotBridge({
  reference,
  onMeta,
}: {
  reference: ProjectRef;
  onMeta(key: string, meta: RemoteProjectMeta | null): void;
}) {
  const snapshot = useProject(reference, (project) => ({
    displayName: project.displayName,
    rootPath: project.rootPath,
    kind: project.kind,
  }));

  const displayName = snapshot?.displayName ?? null;
  const rootPath = snapshot?.rootPath ?? null;
  const kind = snapshot?.kind ?? null;

  useEffect(() => {
    if (displayName === null || rootPath === null || kind === null) {
      onMeta(reference.key, null);
      return;
    }
    onMeta(reference.key, {
      hostId: reference.hostId,
      projectId: reference.id,
      displayName,
      rootPath,
      kind,
      projectKey: null,
    });
  }, [displayName, kind, onMeta, reference.hostId, reference.id, reference.key, rootPath]);

  return null;
}

export function ProjectSnapshotFallbacks({
  refs,
  onMeta,
}: {
  refs: readonly ProjectRef[];
  onMeta(key: string, meta: RemoteProjectMeta | null): void;
}) {
  if (refs.length === 0) return null;
  return (
    <>
      {refs.map((ref) => (
        <ProjectSnapshotBridge key={ref.key} reference={ref} onMeta={onMeta} />
      ))}
    </>
  );
}

export interface AggregatedProjectsState {
  hosts: readonly PluginHostSummary[];
  hostsById: ReadonlyMap<string, PluginHostSummary>;
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  records: HostProjectRecord[];
  missingFallbackRefs: ProjectRef[];
  onFallbackMeta(key: string, meta: RemoteProjectMeta | null): void;
  refreshProjectKeys(): void;
}

/**
 * Reads native `projectKey` (`remote:host/repo`) from every online host using
 * `getPaseoClient(serverId).projects.list()` so remote machines do not need this plugin.
 */
export function useAggregatedProjects(): AggregatedProjectsState {
  const hosts = useHosts();
  const projectRefs = useProjects();
  const [remoteByHost, setRemoteByHost] = useState<
    Readonly<Record<string, Readonly<Record<string, RemoteProjectMeta>>>>
  >({});
  const [fallbackByKey, setFallbackByKey] = useState<FallbackMetaMap>({});
  const [refreshTick, setRefreshTick] = useState(0);

  const onlineHostIdsKey = useMemo(
    () =>
      hosts
        .filter((host) => host.status === "online")
        .map((host) => host.serverId)
        .sort()
        .join("\0"),
    [hosts],
  );

  useEffect(() => {
    const onlineIds = onlineHostIdsKey ? onlineHostIdsKey.split("\0") : [];
    const activeSet = new Set(onlineIds);

    // Drop stale remote caches only for hosts no longer present at all.
    setRemoteByHost((current) => {
      const next: Record<string, Readonly<Record<string, RemoteProjectMeta>>> = {};
      let changed = false;
      for (const [hostId, entries] of Object.entries(current)) {
        if (activeSet.has(hostId)) {
          next[hostId] = entries;
        } else {
          changed = true;
        }
      }
      return changed ? next : current;
    });

    if (onlineIds.length === 0) return;

    let disposed = false;
    const unsubscribes: Array<() => void> = [];

    for (const hostId of onlineIds) {
      let client: ReturnType<typeof getPaseoClient>;
      try {
        client = getPaseoClient(hostId);
      } catch {
        continue;
      }

      const fetchHostProjects = async () => {
        try {
          const response = await client.projects.list();
          if (disposed) return;
          const map: Record<string, RemoteProjectMeta> = {};
          for (const project of response.projects) {
            const meta = normalizeMeta(hostId, project);
            map[projectBindingKey(hostId, meta.projectId)] = meta;
          }
          setRemoteByHost((current) => ({ ...current, [hostId]: map }));
        } catch {
          // Degrade gracefully: fallback bridges keep projects visible without projectKey.
        }
      };

      void fetchHostProjects();

      try {
        const unsubscribe = client.projects.subscribe((event) => {
          if (disposed) return;
          setRemoteByHost((current) => {
            const hostMap = { ...(current[hostId] ?? {}) };
            if (event.kind === "upsert") {
              const meta = normalizeMeta(hostId, event.project);
              const key = projectBindingKey(hostId, meta.projectId);
              if (sameMeta(hostMap[key], meta)) return current;
              hostMap[key] = meta;
              return { ...current, [hostId]: hostMap };
            }
            const key = projectBindingKey(hostId, event.projectId);
            if (!(key in hostMap)) return current;
            delete hostMap[key];
            return { ...current, [hostId]: hostMap };
          });
        });
        unsubscribes.push(unsubscribe);
      } catch {
        // Subscription unavailable on this connection; initial list still succeeded or degraded.
      }
    }

    return () => {
      disposed = true;
      for (const unsubscribe of unsubscribes) {
        try {
          unsubscribe();
        } catch {
          // Ignore teardown errors from disconnected hosts.
        }
      }
    };
  }, [onlineHostIdsKey, refreshTick]);

  const onFallbackMeta = useMemo(
    () => (key: string, meta: RemoteProjectMeta | null) => {
      setFallbackByKey((current) => {
        if (meta === null) {
          if (!(key in current)) return current;
          const next = { ...current };
          delete next[key];
          return next;
        }
        if (sameMeta(current[key], meta)) return current;
        return { ...current, [key]: meta };
      });
    },
    [],
  );

  const hostsById = useMemo(() => {
    const map = new Map<string, PluginHostSummary>();
    for (const host of hosts) map.set(host.serverId, host);
    return map;
  }, [hosts]);

  const projectRefsByKey = useMemo(() => {
    const map = new Map<string, ProjectRef>();
    for (const ref of projectRefs) map.set(ref.key, ref);
    return map;
  }, [projectRefs]);

  const { records, missingFallbackRefs } = useMemo(() => {
    const mergedByKey = new Map<string, HostProjectRecord>();
    const missing: ProjectRef[] = [];

    for (const [hostId, hostMap] of Object.entries(remoteByHost)) {
      const host = hostsById.get(hostId);
      for (const [key, meta] of Object.entries(hostMap)) {
        mergedByKey.set(key, {
          hostId: meta.hostId,
          hostLabel: host?.label ?? meta.hostId,
          projectId: meta.projectId,
          displayName: meta.displayName,
          rootPath: meta.rootPath,
          kind: meta.kind,
          projectKey: meta.projectKey,
          isHostOnline: host?.status === "online",
        });
      }
    }

    for (const ref of projectRefs) {
      if (mergedByKey.has(ref.key)) continue;
      missing.push(ref);
      const fallback = fallbackByKey[ref.key];
      if (!fallback) continue;
      const host = hostsById.get(ref.hostId);
      mergedByKey.set(ref.key, {
        hostId: fallback.hostId,
        hostLabel: host?.label ?? fallback.hostId,
        projectId: fallback.projectId,
        displayName: fallback.displayName,
        rootPath: fallback.rootPath,
        kind: fallback.kind,
        projectKey: fallback.projectKey,
        isHostOnline: host?.status === "online",
      });
    }

    return {
      records: Array.from(mergedByKey.values()),
      missingFallbackRefs: missing,
    };
  }, [fallbackByKey, hostsById, projectRefs, remoteByHost]);

  const refreshProjectKeys = useMemo(() => () => setRefreshTick((value) => value + 1), []);

  return {
    hosts,
    hostsById,
    projectRefsByKey,
    records,
    missingFallbackRefs,
    onFallbackMeta,
    refreshProjectKeys,
  };
}
