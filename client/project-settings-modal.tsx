import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  openExternalUrl,
  useRpc,
  useTranslation,
  type PluginHostProps,
} from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import type { HostProjectRecord } from "../shared/aggregate";
import { readProjectConfigRpc, writeProjectConfigRpc } from "../shared/rpc";
import { messages } from "./messages";

export interface ProjectSettingsModalTarget {
  label: string;
  project: HostProjectRecord;
}

interface ScriptRow {
  id: string;
  name: string;
  command: string;
}

interface StructuredFields {
  setup: string;
  teardown: string;
  teardownTimeoutMs: string;
  servicePorts: string;
  scripts: ScriptRow[];
  branchName: string;
  commitMessage: string;
  pullRequest: string;
}

interface FileMeta {
  filePath: string;
  exists: boolean;
  mtimeMs: number | null;
  size: number | null;
}

function asStringField(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string").join("\n");
  return "";
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function fieldsFromObject(root: Record<string, unknown>): StructuredFields {
  const worktree =
    root.worktree && typeof root.worktree === "object" && !Array.isArray(root.worktree)
      ? (root.worktree as Record<string, unknown>)
      : {};
  const meta =
    root.metadataGeneration &&
    typeof root.metadataGeneration === "object" &&
    !Array.isArray(root.metadataGeneration)
      ? (root.metadataGeneration as Record<string, unknown>)
      : {};
  const scriptsObj =
    root.scripts && typeof root.scripts === "object" && !Array.isArray(root.scripts)
      ? (root.scripts as Record<string, unknown>)
      : {};

  const scripts: ScriptRow[] = Object.entries(scriptsObj).map(([name, val], idx) => ({
    id: `script_${idx}_${name}`,
    name,
    command:
      typeof val === "string"
        ? val
        : val && typeof val === "object" && typeof (val as { command?: unknown }).command === "string"
          ? String((val as { command: unknown }).command)
          : "",
  }));

  const ports = Array.isArray(worktree.servicePorts)
    ? worktree.servicePorts.map((item) => String(item)).join(", ")
    : typeof worktree.servicePorts === "string"
      ? worktree.servicePorts
      : "";

  return {
    setup: asStringField(worktree.setup),
    teardown: asStringField(worktree.teardown),
    teardownTimeoutMs:
      typeof worktree.teardownTimeoutMs === "number" ? String(worktree.teardownTimeoutMs) : "",
    servicePorts: ports,
    scripts,
    branchName: asStringField(meta.branchName),
    commitMessage: asStringField(meta.commitMessage),
    pullRequest: asStringField(meta.pullRequest),
  };
}

function applyFieldsToObject(
  base: Record<string, unknown>,
  fields: StructuredFields,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...base };

  const existingWorktree =
    base.worktree && typeof base.worktree === "object" && !Array.isArray(base.worktree)
      ? ({ ...(base.worktree as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  if (fields.setup.trim()) {
    const lines = fields.setup
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    existingWorktree.setup = lines.length === 1 ? lines[0] : lines;
  } else {
    delete existingWorktree.setup;
  }

  if (fields.teardown.trim()) {
    const lines = fields.teardown
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    existingWorktree.teardown = lines.length === 1 ? lines[0] : lines;
  } else {
    delete existingWorktree.teardown;
  }

  if (fields.teardownTimeoutMs.trim()) {
    const num = Number(fields.teardownTimeoutMs.trim());
    if (Number.isFinite(num) && num >= 0) {
      existingWorktree.teardownTimeoutMs = Math.round(num);
    }
  } else {
    delete existingWorktree.teardownTimeoutMs;
  }

  if (fields.servicePorts.trim()) {
    const ports = fields.servicePorts
      .split(/[,\n]+/u)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const asNum = Number(p);
        return Number.isInteger(asNum) && asNum > 0 ? asNum : p;
      });
    if (ports.length > 0) existingWorktree.servicePorts = ports;
    else delete existingWorktree.servicePorts;
  } else {
    delete existingWorktree.servicePorts;
  }

  if (Object.keys(existingWorktree).length > 0) {
    next.worktree = existingWorktree;
  } else {
    delete next.worktree;
  }

  const nextScripts: Record<string, string> = {};
  for (const row of fields.scripts) {
    const key = row.name.trim();
    if (!key) continue;
    nextScripts[key] = row.command;
  }
  if (Object.keys(nextScripts).length > 0) {
    next.scripts = nextScripts;
  } else {
    delete next.scripts;
  }

  const existingMeta =
    base.metadataGeneration &&
    typeof base.metadataGeneration === "object" &&
    !Array.isArray(base.metadataGeneration)
      ? ({ ...(base.metadataGeneration as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  if (fields.branchName.trim()) existingMeta.branchName = fields.branchName.trim();
  else delete existingMeta.branchName;

  if (fields.commitMessage.trim()) existingMeta.commitMessage = fields.commitMessage.trim();
  else delete existingMeta.commitMessage;

  if (fields.pullRequest.trim()) existingMeta.pullRequest = fields.pullRequest.trim();
  else delete existingMeta.pullRequest;

  if (Object.keys(existingMeta).length > 0) {
    next.metadataGeneration = existingMeta;
  } else {
    delete next.metadataGeneration;
  }

  return next;
}

const EMPTY_FIELDS: StructuredFields = {
  setup: "",
  teardown: "",
  teardownTimeoutMs: "",
  servicePorts: "",
  scripts: [],
  branchName: "",
  commitMessage: "",
  pullRequest: "",
};

export function ProjectSettingsModal({
  target,
  theme,
  onClose,
}: {
  target: ProjectSettingsModalTarget | null;
  theme: PluginHostProps["theme"];
  onClose(): void;
}) {
  const readConfig = useRpc(readProjectConfigRpc);
  const writeConfig = useRpc(writeProjectConfigRpc);
  const toast = useToast();
  const { t } = useTranslation(messages);

  const [tab, setTab] = useState<"form" | "json">("form");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<FileMeta | null>(null);
  const [baseObject, setBaseObject] = useState<Record<string, unknown>>({});
  const [fields, setFields] = useState<StructuredFields>(EMPTY_FIELDS);
  const [rawJson, setRawJson] = useState("{}");

  const load = useCallback(
    async (rootPath: string) => {
      setLoading(true);
      setError(null);
      try {
        const result = await readConfig({ rootPath });
        setMeta({
          filePath: result.filePath,
          exists: result.exists,
          mtimeMs: result.mtimeMs,
          size: result.size,
        });
        setRawJson(result.raw);
        const parsed = parseJsonObject(result.raw);
        if (parsed) {
          setBaseObject(parsed);
          setFields(fieldsFromObject(parsed));
        } else {
          setTab("json");
          setError(t("projectSettings.invalidExistingJson"));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [readConfig, t],
  );

  useEffect(() => {
    if (!target) return;
    setTab("form");
    setError(null);
    void load(target.project.rootPath);
  }, [load, target]);

  const switchTab = useCallback(
    (nextTab: "form" | "json") => {
      if (nextTab === tab) return;
      if (nextTab === "json") {
        const merged = applyFieldsToObject(baseObject, fields);
        setBaseObject(merged);
        setRawJson(`${JSON.stringify(merged, null, 2)}\n`);
        setTab("json");
        setError(null);
        return;
      }
      const parsed = parseJsonObject(rawJson);
      if (!parsed) {
        setError(t("projectSettings.invalidJsonSwitch"));
        return;
      }
      setBaseObject(parsed);
      setFields(fieldsFromObject(parsed));
      setTab("form");
      setError(null);
    },
    [baseObject, fields, rawJson, t, tab],
  );

  const handleSave = useCallback(async () => {
    if (!target || !meta || saving) return;
    let payloadRaw = rawJson;
    if (tab === "form") {
      if (fields.teardownTimeoutMs.trim()) {
        const parsedNum = Number(fields.teardownTimeoutMs.trim());
        if (!Number.isFinite(parsedNum) || parsedNum < 0) {
          setError(t("projectSettings.invalidTimeout"));
          return;
        }
      }
      const merged = applyFieldsToObject(baseObject, fields);
      payloadRaw = `${JSON.stringify(merged, null, 2)}\n`;
      setBaseObject(merged);
      setRawJson(payloadRaw);
    } else if (!parseJsonObject(rawJson)) {
      setError(t("projectSettings.invalidJsonSave"));
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const saved = await writeConfig({
        rootPath: target.project.rootPath,
        raw: payloadRaw,
        expectedExists: meta.exists,
        expectedMtimeMs: meta.mtimeMs,
        expectedSize: meta.size,
      });
      setMeta({
        filePath: saved.filePath,
        exists: saved.exists,
        mtimeMs: saved.mtimeMs,
        size: saved.size,
      });
      setRawJson(saved.raw);
      const parsed = parseJsonObject(saved.raw);
      if (parsed) {
        setBaseObject(parsed);
        setFields(fieldsFromObject(parsed));
      }
      toast.show(t("projectSettings.savedToast"), { variant: "success" });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [baseObject, fields, meta, rawJson, saving, t, tab, target, toast, writeConfig]);

  const labelStyle = useMemo(
    () => ({
      color: theme.colors.foregroundMuted,
      fontSize: (theme.fontSize?.sm ?? 12) - 1,
      fontWeight: "600" as const,
      marginTop: 8,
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
  const buttonStyle = useMemo(
    () => [
      styles.btn,
      { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
    ],
    [theme.colors.border, theme.colors.surface1],
  );

  return (
    <Modal
      title={
        target
          ? t("projectSettings.titleWithName", { name: target.label })
          : t("projectSettings.title")
      }
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content scrollable={false}>
        <View style={styles.container}>
          <View style={[styles.topBar, { borderBottomColor: theme.colors.border }]}>
            <View style={styles.tabRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => switchTab("form")}
                style={[
                  styles.tabBtn,
                  {
                    borderColor: tab === "form" ? theme.colors.accent : theme.colors.border,
                    backgroundColor:
                      tab === "form" ? theme.colors.surface2 : theme.colors.surface1,
                  },
                ]}
              >
                <Text style={tab === "form" ? textStyle : mutedStyle}>
                  {t("projectSettings.formTab")}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => switchTab("json")}
                style={[
                  styles.tabBtn,
                  {
                    borderColor: tab === "json" ? theme.colors.accent : theme.colors.border,
                    backgroundColor:
                      tab === "json" ? theme.colors.surface2 : theme.colors.surface1,
                  },
                ]}
              >
                <Text style={tab === "json" ? textStyle : mutedStyle}>
                  {t("projectSettings.jsonTab")}
                </Text>
              </Pressable>
            </View>
            <View style={styles.tabRow}>
              <Pressable
                accessibilityRole="button"
                disabled={!target || loading}
                onPress={() => target && void load(target.project.rootPath)}
                style={buttonStyle}
              >
                <Icon name="RefreshCw" size={12} color={theme.colors.foregroundMuted} />
                <Text style={mutedStyle}>{t("common.reload")}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => void openExternalUrl("paseo://settings/hosts")}
                style={buttonStyle}
              >
                <Icon name="Settings" size={12} color={theme.colors.foregroundMuted} />
                <Text style={mutedStyle}>{t("projectSettings.hostsSettings")}</Text>
              </Pressable>
            </View>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            {meta ? (
              <Text numberOfLines={1} style={mutedStyle}>
                {meta.filePath} ·{" "}
                {meta.exists ? t("projectSettings.existingFile") : t("projectSettings.newFile")}
              </Text>
            ) : null}

            {error ? (
              <View
                style={[
                  styles.errorBox,
                  {
                    borderColor: theme.colors.statusDanger,
                    backgroundColor: theme.colors.surface1,
                  },
                ]}
              >
                <Text style={{ color: theme.colors.statusDanger, fontSize: theme.fontSize?.sm ?? 12 }}>
                  {error}
                </Text>
              </View>
            ) : null}

            {loading ? (
              <Text style={mutedStyle}>{t("projectSettings.loading")}</Text>
            ) : tab === "form" ? (
              <>
                <Text style={labelStyle}>{t("projectSettings.worktreeSetup")}</Text>
                <TextInput
                  value={fields.setup}
                  onChangeText={(setup) => setFields((f) => ({ ...f, setup }))}
                  placeholder="npm install"
                  placeholderTextColor={theme.colors.foregroundMuted}
                  multiline
                  style={[inputStyle, styles.multiline]}
                />

                <Text style={labelStyle}>{t("projectSettings.worktreeTeardown")}</Text>
                <TextInput
                  value={fields.teardown}
                  onChangeText={(teardown) => setFields((f) => ({ ...f, teardown }))}
                  placeholder="rm -rf .tmp"
                  placeholderTextColor={theme.colors.foregroundMuted}
                  multiline
                  style={[inputStyle, styles.multiline]}
                />

                <View style={styles.twoCol}>
                  <View style={styles.col}>
                    <Text style={labelStyle}>{t("projectSettings.teardownTimeout")}</Text>
                    <TextInput
                      value={fields.teardownTimeoutMs}
                      onChangeText={(teardownTimeoutMs) =>
                        setFields((f) => ({ ...f, teardownTimeoutMs }))
                      }
                      placeholder="10000"
                      placeholderTextColor={theme.colors.foregroundMuted}
                      keyboardType="numeric"
                      style={inputStyle}
                    />
                  </View>
                  <View style={styles.col}>
                    <Text style={labelStyle}>{t("projectSettings.servicePorts")}</Text>
                    <TextInput
                      value={fields.servicePorts}
                      onChangeText={(servicePorts) => setFields((f) => ({ ...f, servicePorts }))}
                      placeholder="3000, 5432"
                      placeholderTextColor={theme.colors.foregroundMuted}
                      style={inputStyle}
                    />
                  </View>
                </View>

                <View style={styles.sectionHeader}>
                  <Text style={labelStyle}>{t("projectSettings.scripts")}</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      setFields((f) => ({
                        ...f,
                        scripts: [
                          ...f.scripts,
                          { id: `script_${Date.now()}`, name: "", command: "" },
                        ],
                      }))
                    }
                    style={buttonStyle}
                  >
                    <Icon name="Plus" size={12} color={theme.colors.foregroundMuted} />
                    <Text style={mutedStyle}>{t("projectSettings.addScript")}</Text>
                  </Pressable>
                </View>
                {fields.scripts.length === 0 ? (
                  <Text style={mutedStyle}>{t("projectSettings.noScripts")}</Text>
                ) : (
                  fields.scripts.map((row) => (
                    <View key={row.id} style={styles.scriptRow}>
                      <TextInput
                        value={row.name}
                        onChangeText={(name) =>
                          setFields((f) => ({
                            ...f,
                            scripts: f.scripts.map((s) => (s.id === row.id ? { ...s, name } : s)),
                          }))
                        }
                        placeholder="dev"
                        placeholderTextColor={theme.colors.foregroundMuted}
                        style={[inputStyle, styles.scriptName]}
                      />
                      <TextInput
                        value={row.command}
                        onChangeText={(command) =>
                          setFields((f) => ({
                            ...f,
                            scripts: f.scripts.map((s) =>
                              s.id === row.id ? { ...s, command } : s,
                            ),
                          }))
                        }
                        placeholder="npm run dev"
                        placeholderTextColor={theme.colors.foregroundMuted}
                        style={[inputStyle, styles.scriptCmd]}
                      />
                      <Pressable
                        accessibilityRole="button"
                        onPress={() =>
                          setFields((f) => ({
                            ...f,
                            scripts: f.scripts.filter((s) => s.id !== row.id),
                          }))
                        }
                        style={styles.iconBtn}
                      >
                        <Icon name="Trash2" size={14} color={theme.colors.foregroundMuted} />
                      </Pressable>
                    </View>
                  ))
                )}

                <Text style={labelStyle}>{t("projectSettings.metaBranch")}</Text>
                <TextInput
                  value={fields.branchName}
                  onChangeText={(branchName) => setFields((f) => ({ ...f, branchName }))}
                  placeholder={t("projectSettings.metaPlaceholder")}
                  placeholderTextColor={theme.colors.foregroundMuted}
                  multiline
                  style={[inputStyle, styles.multiline]}
                />

                <Text style={labelStyle}>{t("projectSettings.metaCommit")}</Text>
                <TextInput
                  value={fields.commitMessage}
                  onChangeText={(commitMessage) => setFields((f) => ({ ...f, commitMessage }))}
                  placeholder={t("projectSettings.metaPlaceholder")}
                  placeholderTextColor={theme.colors.foregroundMuted}
                  multiline
                  style={[inputStyle, styles.multiline]}
                />

                <Text style={labelStyle}>{t("projectSettings.metaPr")}</Text>
                <TextInput
                  value={fields.pullRequest}
                  onChangeText={(pullRequest) => setFields((f) => ({ ...f, pullRequest }))}
                  placeholder={t("projectSettings.metaPlaceholder")}
                  placeholderTextColor={theme.colors.foregroundMuted}
                  multiline
                  style={[inputStyle, styles.multiline]}
                />
              </>
            ) : (
              <TextInput
                value={rawJson}
                onChangeText={setRawJson}
                multiline
                style={[inputStyle, styles.jsonArea]}
                placeholder="{}"
                placeholderTextColor={theme.colors.foregroundMuted}
              />
            )}
          </ScrollView>

          <View style={[styles.footer, { borderTopColor: theme.colors.border }]}>
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={[buttonStyle, styles.footerBtn]}
            >
              <Text style={mutedStyle}>{t("common.close")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={loading || saving || !meta}
              onPress={() => void handleSave()}
              style={[
                styles.primaryBtn,
                styles.footerBtn,
                { backgroundColor: theme.colors.accent },
                loading || saving || !meta ? styles.disabled : undefined,
              ]}
            >
              <Text
                style={{
                  color: theme.colors.accentForeground,
                  fontSize: theme.fontSize?.sm ?? 12,
                  fontWeight: "600",
                }}
              >
                {saving ? t("common.saving") : t("projectSettings.saveButton")}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
    maxHeight: 540,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  tabRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  tabBtn: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 8,
  },
  errorBox: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  multiline: {
    minHeight: 54,
    textAlignVertical: "top",
  },
  jsonArea: {
    minHeight: 300,
    textAlignVertical: "top",
  },
  twoCol: {
    flexDirection: "row",
    gap: 8,
  },
  col: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 6,
  },
  scriptRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  scriptName: {
    width: 110,
  },
  scriptCmd: {
    flex: 1,
    minWidth: 0,
  },
  iconBtn: {
    padding: 6,
  },
  footer: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  footerBtn: {
    flex: 1,
  },
  primaryBtn: {
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: {
    opacity: 0.45,
  },
});
