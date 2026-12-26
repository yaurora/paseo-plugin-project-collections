import { useCallback, useMemo, useRef, useState } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import type { HostProjectRecord } from "../shared/aggregate";
import { buildScanCacheKey } from "../shared/directory-tree";
import { scanSubReposRpc, type ScannedSubRepo } from "../shared/rpc";

export function pickScanPlacement(
  placements: readonly HostProjectRecord[],
  activeHostId: string | null,
  scanCache?: Pick<SubReposCache, "getScan">,
): HostProjectRecord | null {
  if (placements.length === 0) return null;
  const primaryHost =
    placements.find((p) => p.isHostOnline && p.hostId === activeHostId)?.hostId ??
    placements.find((p) => p.isHostOnline)?.hostId ??
    placements[0]!.hostId;
  const sameHostOnline = placements.filter((p) => p.isHostOnline && p.hostId === primaryHost);
  if (sameHostOnline.length > 0) {
    if (scanCache) {
      const nonErrored = sameHostOnline.find(
        (p) => scanCache.getScan(p.hostId, p.rootPath)?.status !== "error",
      );
      if (nonErrored) return nonErrored;
    }
    return sameHostOnline[0]!;
  }
  return placements[0] ?? null;
}

export interface DirectoryScanEntry {
  status: "loading" | "ready" | "error";
  items: ScannedSubRepo[];
  error?: string;
}

export interface SubReposCache {
  getScan(hostId: string, rootPath: string): DirectoryScanEntry | null;
  ensureScan(hostId: string, rootPath: string): void;
  refreshScan(hostId: string, rootPath: string): Promise<ScannedSubRepo[] | null>;
  clearAll(): void;
}

export function useSubReposCache(): SubReposCache {
  const scanSubRepos = useRpc(scanSubReposRpc);
  const [entries, setEntries] = useState<Readonly<Record<string, DirectoryScanEntry>>>({});
  const cacheRef = useRef<Readonly<Record<string, DirectoryScanEntry>>>({});
  const inFlightRef = useRef<Set<string>>(new Set());
  const generationRef = useRef(0);

  const writeEntry = useCallback((key: string, entry: DirectoryScanEntry) => {
    const next = { ...cacheRef.current, [key]: entry };
    cacheRef.current = next;
    setEntries(next);
  }, []);

  const runScan = useCallback(
    async (hostId: string, rootPath: string, force: boolean): Promise<ScannedSubRepo[] | null> => {
      const key = buildScanCacheKey(hostId, rootPath);
      if (!key) return null;
      if (!force) {
        const existing = cacheRef.current[key];
        if (existing && (existing.status === "ready" || existing.status === "loading")) {
          return existing.status === "ready" ? existing.items : null;
        }
        if (inFlightRef.current.has(key)) return null;
      }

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
    [scanSubRepos, writeEntry],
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
      const key = buildScanCacheKey(hostId, rootPath);
      if (!key) return;
      if (cacheRef.current[key] || inFlightRef.current.has(key)) return;
      void runScan(hostId, rootPath, false);
    },
    [runScan],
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
      getScan,
      ensureScan,
      refreshScan,
      clearAll,
    }),
    [clearAll, ensureScan, getScan, refreshScan],
  );
}
