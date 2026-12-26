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
  pluginHostResolved: boolean;
  getScan(hostId: string, rootPath: string): DirectoryScanEntry | null;
  ensureScan(hostId: string, rootPath: string): void;
  refreshScan(hostId: string, rootPath: string): Promise<ScannedSubRepo[] | null>;
  clearAll(): void;
}

interface PluginHostIdentity {
  resolved: boolean;
  serverId: string | null;
  label: string | null;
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

export function useSubReposCache(): SubReposCache {
  const paseo = usePaseo();
  const scanSubRepos = useRpc(scanSubReposRpc);
  const [pluginHost, setPluginHost] = useState<PluginHostIdentity>({
    resolved: false,
    serverId: null,
    label: null,
  });
  const [entries, setEntries] = useState<Readonly<Record<string, DirectoryScanEntry>>>({});
  const cacheRef = useRef<Readonly<Record<string, DirectoryScanEntry>>>({});
  const inFlightRef = useRef<Set<string>>(new Set());
  const generationRef = useRef(0);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      try {
        const directory = await paseo.hosts.list();
        if (disposed) return;
        setPluginHost({
          resolved: true,
          serverId: directory.self?.serverId ?? null,
          label: directory.self?.label ?? null,
        });
      } catch {
        if (disposed) return;
        setPluginHost({ resolved: true, serverId: null, label: null });
      }
    })();
    return () => {
      disposed = true;
    };
  }, [paseo]);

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
  }, []);

  return useMemo(
    () => ({
      pluginHostId: pluginHost.serverId,
      pluginHostLabel: pluginHost.label,
      pluginHostResolved: pluginHost.resolved,
      getScan,
      ensureScan,
      refreshScan,
      clearAll,
    }),
    [clearAll, ensureScan, getScan, pluginHost.label, pluginHost.resolved, pluginHost.serverId, refreshScan],
  );
}
