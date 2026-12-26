import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import type { HostProjectRecord } from "../shared/aggregate";
import { buildScanCacheKey, selectScanPlacement } from "../shared/directory-tree";
import { scanSubReposRpc, type ScannedSubRepo } from "../shared/rpc";

export function pickScanPlacement(
  placements: readonly HostProjectRecord[],
  activeHostId: string | null,
  scanCache?: Pick<SubReposCache, "getScan" | "pluginHostId">,
): HostProjectRecord | null {
  return selectScanPlacement(placements, activeHostId, {
    pluginHostId: scanCache?.pluginHostId ?? null,
    isErrored: scanCache
      ? (hostId, rootPath) => scanCache.getScan(hostId, rootPath)?.status === "error"
      : undefined,
  });
}

export interface DirectoryScanEntry {
  status: "loading" | "ready" | "error";
  items: ScannedSubRepo[];
  error?: string;
}

export interface SubReposCache {
  pluginHostId: string | null;
  pluginHostLabel: string | null;
  pluginHostError: string | null;
  getScan(hostId: string, rootPath: string): DirectoryScanEntry | null;
  ensureScan(hostId: string, rootPath: string): void;
  refreshScan(hostId: string, rootPath: string): Promise<ScannedSubRepo[] | null>;
  clearAll(): void;
}

interface PluginHostIdentity {
  resolved: boolean;
  serverId: string | null;
  label: string | null;
  error: string | null;
}

function shouldSkipScan(
  cache: Readonly<Record<string, DirectoryScanEntry>>,
  inFlight: ReadonlySet<string>,
  key: string,
  force: boolean,
): { skip: boolean; cached: ScannedSubRepo[] | null } {
  if (force) return { skip: false, cached: null };
  const existing = cache[key];
  if (existing && (existing.status === "ready" || existing.status === "loading")) {
    return { skip: true, cached: existing.status === "ready" ? existing.items : null };
  }
  return { skip: inFlight.has(key), cached: null };
}

async function fetchPluginHostIdentity(
  paseo: ReturnType<typeof usePaseo>,
): Promise<PluginHostIdentity> {
  try {
    const directory = await paseo.hosts.list();
    const serverId = directory.self?.serverId ?? null;
    if (!serverId) {
      const message = "Host directory response did not include self.serverId";
      console.warn("[project-collections] Failed to resolve plugin host identity:", message);
      return { resolved: true, serverId: null, label: null, error: message };
    }
    return {
      resolved: true,
      serverId,
      label: directory.self?.label ?? null,
      error: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[project-collections] Failed to resolve plugin host identity:", message);
    return { resolved: true, serverId: null, label: null, error: message };
  }
}

function usePluginHostIdentity(): {
  pluginHost: PluginHostIdentity;
  refreshPluginHost(): void;
} {
  const paseo = usePaseo();
  const [pluginHost, setPluginHost] = useState<PluginHostIdentity>({
    resolved: false,
    serverId: null,
    label: null,
    error: null,
  });
  const reqSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const seq = ++reqSeqRef.current;
    void (async () => {
      const next = await fetchPluginHostIdentity(paseo);
      if (mountedRef.current && seq === reqSeqRef.current) {
        setPluginHost(next);
      }
    })();
    return () => {
      mountedRef.current = false;
    };
  }, [paseo]);

  const refreshPluginHost = useCallback(() => {
    const seq = ++reqSeqRef.current;
    setPluginHost((current) =>
      current.serverId === null
        ? { resolved: false, serverId: null, label: null, error: null }
        : { ...current, error: null },
    );
    void (async () => {
      const next = await fetchPluginHostIdentity(paseo);
      if (mountedRef.current && seq === reqSeqRef.current) {
        setPluginHost(next);
      }
    })();
  }, [paseo]);

  return { pluginHost, refreshPluginHost };
}

export function useSubReposCache(): SubReposCache {
  const scanSubRepos = useRpc(scanSubReposRpc);
  const { pluginHost, refreshPluginHost } = usePluginHostIdentity();
  const [entries, setEntries] = useState<Readonly<Record<string, DirectoryScanEntry>>>({});
  const cacheRef = useRef<Readonly<Record<string, DirectoryScanEntry>>>({});
  const inFlightRef = useRef<Set<string>>(new Set());
  const generationRef = useRef(0);

  const canScanHost = useCallback(
    (hostId: string): boolean => {
      if (!pluginHost.resolved) return false;
      if (pluginHost.serverId !== null && hostId !== pluginHost.serverId) return false;
      return true;
    },
    [pluginHost.resolved, pluginHost.serverId],
  );

  const writeEntry = useCallback((key: string, entry: DirectoryScanEntry) => {
    const next = { ...cacheRef.current, [key]: entry };
    cacheRef.current = next;
    setEntries(next);
  }, []);

  const runScan = useCallback(
    async (hostId: string, rootPath: string, force: boolean): Promise<ScannedSubRepo[] | null> => {
      if (!canScanHost(hostId)) return null;
      const key = buildScanCacheKey(hostId, rootPath);
      if (!key) return null;
      const gate = shouldSkipScan(cacheRef.current, inFlightRef.current, key, force);
      if (gate.skip) return gate.cached;

      const gen = generationRef.current;
      inFlightRef.current.add(key);
      writeEntry(key, { status: "loading", items: cacheRef.current[key]?.items ?? [] });

      try {
        const result = await scanSubRepos({ rootPath });
        if (gen !== generationRef.current) return null;
        writeEntry(key, { status: "ready", items: result.subRepos });
        return result.subRepos;
      } catch (error) {
        if (gen !== generationRef.current) return null;
        const message = error instanceof Error ? error.message : String(error);
        writeEntry(key, { status: "error", items: [], error: message });
        return null;
      } finally {
        if (gen === generationRef.current) {
          inFlightRef.current.delete(key);
        }
      }
    },
    [canScanHost, scanSubRepos, writeEntry],
  );

  const getScan = useCallback(
    (hostId: string, rootPath: string): DirectoryScanEntry | null => {
      const key = buildScanCacheKey(hostId, rootPath);
      if (!key) return null;
      return entries[key] ?? null;
    },
    [entries],
  );

  const ensureScan = useCallback(
    (hostId: string, rootPath: string) => {
      if (!canScanHost(hostId)) return;
      const key = buildScanCacheKey(hostId, rootPath);
      if (!key) return;
      if (cacheRef.current[key] || inFlightRef.current.has(key)) return;
      void runScan(hostId, rootPath, false);
    },
    [canScanHost, runScan],
  );

  const refreshScan = useCallback(
    (hostId: string, rootPath: string) => runScan(hostId, rootPath, true),
    [runScan],
  );

  const clearAll = useCallback(() => {
    generationRef.current += 1;
    inFlightRef.current.clear();
    cacheRef.current = {};
    setEntries({});
    refreshPluginHost();
  }, [refreshPluginHost]);

  return useMemo(
    () => ({
      pluginHostId: pluginHost.serverId,
      pluginHostLabel: pluginHost.label,
      pluginHostError: pluginHost.error,
      getScan,
      ensureScan,
      refreshScan,
      clearAll,
    }),
    [clearAll, ensureScan, getScan, pluginHost.error, pluginHost.label, pluginHost.serverId, refreshScan],
  );
}
