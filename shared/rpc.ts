import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const ScannedSubRepoSchema = z.object({
  name: z.string(),
  path: z.string(),
  remoteKey: z.string().nullable(),
  isGit: z.boolean(),
  hasChildren: z.boolean().optional(),
});

export type ScannedSubRepo = z.infer<typeof ScannedSubRepoSchema>;

export const scanSubReposRpc = defineRpc({
  name: "umbrella.scan_sub_repos",
  input: z.object({
    rootPath: z.string().min(1),
  }),
  output: z.object({
    rootPath: z.string(),
    subRepos: z.array(ScannedSubRepoSchema),
  }),
});

export const openInFileManagerRpc = defineRpc({
  name: "umbrella.open_in_file_manager",
  input: z.object({
    path: z.string().min(1),
  }),
  output: z.object({
    ok: z.literal(true),
  }),
});

export const exportSessionFileRpc = defineRpc({
  name: "umbrella.export_session_file",
  input: z.object({
    directory: z.string().min(1),
    filename: z.string().min(1).max(160),
    content: z.string().max(10_000_000),
  }),
  output: z.object({
    filePath: z.string(),
    byteLength: z.number().int().nonnegative(),
  }),
});
