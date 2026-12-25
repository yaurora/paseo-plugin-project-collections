import { useCallback, useMemo, useRef, useState } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import { normalizePathForContainment, type HostProjectRecord } from "../shared/aggregate";
import { scanSubReposRpc, type ScannedSubRepo } from "../shared/rpc";

export function pickScanPlacement(
  placements: readonly HostProjectRecord[],
  activeHostId: string | null,
): HostProjectRecord | null {
  if (placements.length === 0) return null;
  return (
    placements.find((p) => p.isHostOnline && p.hostId === activeHostId) ??
    placements.find((p) => p.isHostOnline) ??
    placements[0] ??
    null
  );
}

export interface DirectoryScanEntry {
  status: "loading" | "ready" | "error";
  items: ScannedSubRepo[];
  error?: string;
}

export interface SubReposCache {
  getScan(rootPath: string): DirectoryScanEntry | null;
  ensureScan(rootPath: string): void;
  refreshScan(rootPath: string): Promise<ScannedSubRepo[] | null>;
  clearAll(): void;
}

export function useSubReposCache(): SubReposCache {
  const scanSubRepos = useRpc(scanSubReposRpc);
  const [entries, setEntries] = useState<Readonly<Record<string, DirectoryScanEntry>>>({});
  const inFlightRef = useRef<Set<string>>(new Set());
  const generationRef = useRef(0);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const runScan = useCallback(
    async (rootPath: string, force: boolean): Promise<ScannedSubRepo[] | null> => {
      const key = normalizePathForContainment(rootPath);
      if (!key) return null;
      if (!force) {
        const existing = entriesRef.current[key];
        if (existing && (existing.status === "ready" || existing.status === "loading")) {
          return existing.status === "ready" ? existing.items : null;
        }
        if (inFlightRef.current.has(key)) return null;
      }

      const gen = generationRef.current;
      inFlightRef.current.add(key);
      setEntries((current) => ({
        ...current,
        [key]: { status: "loading", items: current[key]?.items ?? [] },
      }));

      try {
        const result = await scanSubRepos({ rootPath });
        if (gen !== generationRef.current) return null;
        setEntries((current) => ({
          ...current,
          [key]: { status: "ready", items: result.subRepos },
        }));
        return result.subRepos;
      } catch (error) {
        if (gen !== generationRef.current) return null;
        const message = error instanceof Error ? error.message : String(error);
        setEntries((current) => ({
          ...current,
          [key]: { status: "error", items: [], error: message },
        }));
        return null;
      } finally {
        if (gen === generationRef.current) {
          inFlightRef.current.delete(key);
        }
      }
    },
    [scanSubRepos],
  );

  const getScan = useCallback(
    (rootPath: string): DirectoryScanEntry | null => {
      const key = normalizePathForContainment(rootPath);
      if (!key) return null;
      return entries[key] ?? null;
    },
    [entries],
  );

  const ensureScan = useCallback(
    (rootPath: string) => {
      const key = normalizePathForContainment(rootPath);
      if (!key) return;
      if (entriesRef.current[key] || inFlightRef.current.has(key)) return;
      void runScan(rootPath, false);
    },
    [runScan],
  );

  const refreshScan = useCallback(
    (rootPath: string) => runScan(rootPath, true),
    [runScan],
  );

  const clearAll = useCallback(() => {
    generationRef.current += 1;
    inFlightRef.current.clear();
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
