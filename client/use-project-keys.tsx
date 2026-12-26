import { useEffect, useMemo, useRef, useState } from "react";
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
  failedHostIds: readonly string[];
  onFallbackMeta(key: string, meta: RemoteProjectMeta | null): void;
  refreshProjectKeys(): void;
}

const RETRY_DELAYS_MS = [1500, 3000, 6000, 12000, 20000] as const;
const RESYNC_COOLDOWN_MS = 15000;

type HostProjectEvent =
  | {
      kind: "upsert";
      project: Parameters<typeof normalizeMeta>[1];
    }
  | {
      kind: "remove";
      projectId: string;
    };

function applyHostProjectEvent(
  hostId: string,
  hostMap: Record<string, RemoteProjectMeta>,
  event: HostProjectEvent,
): boolean {
  if (event.kind === "upsert") {
    const meta = normalizeMeta(hostId, event.project);
    const key = projectBindingKey(hostId, meta.projectId);
    if (sameMeta(hostMap[key], meta)) return false;
    hostMap[key] = meta;
    return true;
  }
  const key = projectBindingKey(hostId, event.projectId);
  if (!(key in hostMap)) return false;
  delete hostMap[key];
  return true;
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
  const [failedHostMap, setFailedHostMap] = useState<Readonly<Record<string, true>>>({});
  const [fallbackByKey, setFallbackByKey] = useState<FallbackMetaMap>({});
  const [refreshTick, setRefreshTick] = useState(0);
  const lastAutoResyncRef = useRef<Map<string, number>>(new Map());
  const resyncHostRef = useRef<Map<string, () => void>>(new Map());

  const onlineHostIdsKey = useMemo(
    () =>
      hosts
        .filter((host) => host.status === "online")
        .map((host) => host.serverId)
        .sort()
        .join("\0"),
    [hosts],
  );

  const onlineHostIdSet = useMemo(
    () => new Set(onlineHostIdsKey ? onlineHostIdsKey.split("\0") : []),
    [onlineHostIdsKey],
  );

  const knownHostIdSet = useMemo(
    () => new Set(hosts.map((host) => host.serverId)),
    [hosts],
  );

  useEffect(() => {
    const onlineIds = onlineHostIdsKey ? onlineHostIdsKey.split("\0") : [];
    if (onlineIds.length === 0) return;

    let disposed = false;
    const unsubscribes: Array<() => void> = [];
    const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const resyncHandlers = new Map<string, () => void>();
    resyncHostRef.current = resyncHandlers;

    const clearRetry = (hostId: string) => {
      const existing = retryTimers.get(hostId);
      if (existing !== undefined) {
        clearTimeout(existing);
        retryTimers.delete(hostId);
      }
    };

    const setHostFailed = (hostId: string, failed: boolean) => {
      setFailedHostMap((current) => {
        if (failed) {
          if (current[hostId]) return current;
          return { ...current, [hostId]: true };
        }
        if (!current[hostId]) return current;
        const next = { ...current };
        delete next[hostId];
        return next;
      });
    };

    for (const hostId of onlineIds) {
      let subscribed = false;
      let listReady = false;
      let inFlight = false;
      let fetchSeq = 0;
      let bufferedEvents: HostProjectEvent[] = [];

      const ensureSubscription = (client: ReturnType<typeof getPaseoClient>) => {
        if (subscribed) return;
        try {
          const unsubscribe = client.projects.subscribe((event) => {
            if (disposed) return;
            if (!listReady || inFlight) {
              bufferedEvents.push(event);
              return;
            }
            setRemoteByHost((current) => {
              const hostMap = { ...(current[hostId] ?? {}) };
              if (!applyHostProjectEvent(hostId, hostMap, event)) return current;
              return { ...current, [hostId]: hostMap };
            });
          });
          subscribed = true;
          unsubscribes.push(unsubscribe);
        } catch {
          // Subscription unavailable on this connection; initial list still succeeded or retries.
        }
      };

      const fetchHostProjects = async (attempt: number) => {
        if (disposed) return;
        const mySeq = ++fetchSeq;
        let client: ReturnType<typeof getPaseoClient>;
        try {
          client = getPaseoClient(hostId);
        } catch {
          if (mySeq !== fetchSeq) return;
          setHostFailed(hostId, true);
          scheduleRetry(attempt);
          return;
        }

        ensureSubscription(client);
        inFlight = true;
        bufferedEvents = [];

        try {
          const response = await client.projects.list();
          if (disposed || mySeq !== fetchSeq) return;
          const map: Record<string, RemoteProjectMeta> = {};
          for (const project of response.projects) {
            const meta = normalizeMeta(hostId, project);
            map[projectBindingKey(hostId, meta.projectId)] = meta;
          }
          const pending = bufferedEvents;
          bufferedEvents = [];
          for (const event of pending) {
            applyHostProjectEvent(hostId, map, event);
          }
          inFlight = false;
          listReady = true;
          clearRetry(hostId);
          setHostFailed(hostId, false);
          setRemoteByHost((current) => ({ ...current, [hostId]: map }));
        } catch {
          if (disposed || mySeq !== fetchSeq) return;
          inFlight = false;
          bufferedEvents = [];
          setHostFailed(hostId, true);
          scheduleRetry(attempt);
        }
      };

      const scheduleRetry = (attempt: number) => {
        if (disposed || attempt >= RETRY_DELAYS_MS.length) return;
        clearRetry(hostId);
        const delay = RETRY_DELAYS_MS[attempt]!;
        const timer = setTimeout(() => {
          retryTimers.delete(hostId);
          void fetchHostProjects(attempt + 1);
        }, delay);
        retryTimers.set(hostId, timer);
      };

      resyncHandlers.set(hostId, () => {
        if (disposed || inFlight) return;
        clearRetry(hostId);
        void fetchHostProjects(0);
      });

      void fetchHostProjects(0);
    }

    return () => {
      disposed = true;
      resyncHostRef.current = new Map();
      for (const timer of retryTimers.values()) {
        clearTimeout(timer);
      }
      retryTimers.clear();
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
      // Keep cached projectKeys for hosts that are currently offline/reconnecting so
      // cross-host umbrellas do not split into duplicates on transient disconnects.
      if (!knownHostIdSet.has(hostId)) continue;
      const host = hostsById.get(hostId);
      const isHostOnline = host?.status === "online";
      for (const [key, meta] of Object.entries(hostMap)) {
        mergedByKey.set(key, {
          hostId: meta.hostId,
          hostLabel: host?.label ?? meta.hostId,
          projectId: meta.projectId,
          displayName: meta.displayName,
          rootPath: meta.rootPath,
          kind: meta.kind,
          projectKey: meta.projectKey,
          isHostOnline,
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
  }, [fallbackByKey, hostsById, knownHostIdSet, projectRefs, remoteByHost]);

  // If an online host already completed an initial list yet still has refs falling back
  // without projectKey, trigger one cooldown-gated resync.
  useEffect(() => {
    if (missingFallbackRefs.length === 0) return;
    const now = Date.now();
    const toResync = new Set<string>();
    for (const ref of missingFallbackRefs) {
      if (!onlineHostIdSet.has(ref.hostId)) continue;
      if (!remoteByHost[ref.hostId]) continue;
      if (failedHostMap[ref.hostId]) continue;
      const lastAt = lastAutoResyncRef.current.get(ref.hostId) ?? 0;
      if (now - lastAt < RESYNC_COOLDOWN_MS) continue;
      lastAutoResyncRef.current.set(ref.hostId, now);
      toResync.add(ref.hostId);
    }
    if (toResync.size === 0) return;
    for (const hostId of toResync) {
      resyncHostRef.current.get(hostId)?.();
    }
  }, [failedHostMap, missingFallbackRefs, onlineHostIdSet, remoteByHost]);

  const failedHostIds = useMemo(
    () =>
      Object.keys(failedHostMap)
        .filter((hostId) => onlineHostIdSet.has(hostId))
        .sort(),
    [failedHostMap, onlineHostIdSet],
  );

  const refreshProjectKeys = useMemo(
    () => () => {
      lastAutoResyncRef.current.clear();
      setRefreshTick((value) => value + 1);
    },
    [],
  );

  return {
    hosts,
    hostsById,
    projectRefsByKey,
    records,
    missingFallbackRefs,
    failedHostIds,
    onFallbackMeta,
    refreshProjectKeys,
  };
}
