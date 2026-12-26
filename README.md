# Project Collections for Paseo

A Paseo sidebar plugin that organizes umbrella multi-repository directories into 3-level collapsible trees (`Collection` -> `Top-level / Git Sub-repo` -> `Workspace`), aggregates matching repositories across connected hosts by native Git remote fingerprints, and adds practical collection, project, and session workflows.

Remote hosts do not need this plugin installed to participate in cross-host aggregation.

## Features

- **Umbrella multi-repo auto-detection**: Groups registered Git sub-repositories under enclosing parent directories on each host using strict path-boundary matching, and absorbs child repos cleanly when a parent directory is attached via `extraProjectKeys`.
- **Git-first sidebar hierarchy**: Shows Git repositories as first-class sub-projects (auto-expanded by default) and excludes plain non-Git subdirectories from the sidebar and create picker. Existing workspaces created under non-Git leaf directories fold silently into `Top-level`.
- **Untitled workspace label cleanup**: Falls back to the first titled agent's title, then branch name, or muted `Untitled session` with timestamp and short ID when an untitled workspace's default name matches its project or directory name.
- **Cross-host Git fingerprint aggregation**: Calls `projects.list()` on every connected host to read native `projectKey` (`remote:<host>/<path>`) values, clustering umbrellas when child remote overlap is at least 50%.
- **Multi-level session creation**: The collection `+` button opens a picker with `Top-level`, registered sub-projects, and discovered unregistered Git repositories (with breadcrumb drill-down for nested repos). Clicking `+` directly on a Git sub-repo opens or creates a session there immediately.
- **Top-level agent dispatch tool**: Registers `collection_create_session` via `agent.open.before` for interactive sessions opened in directories containing Git sub-repositories, requiring an explicit session title and restricting targets to Git repos inside the caller's collection root.
- **Context menus across every level**: Desktop right-click and mobile long-press menus for collections, projects, discovered repos, and workspaces, including rename, pin, labels, force-archive warning flow, open in file manager, move project to collection, move session, handoff session, and Markdown/JSON session export.
- **In-plugin `paseo.json` editor**: **Project settings…** provides a structured form (`worktree`, `scripts`, `metadataGeneration`) plus a raw JSON tab with atomic saves and `mtimeMs`/`size` stale-write conflict checks, plus a shortcut to native Hosts settings.
- **Bilingual UI (EN / `zh-CN`)**: Uses `defineTranslations` to switch automatically between English and Simplified Chinese with parity tests covering keys and `{{placeholder}}` variables.

## Architecture

- `shared/settings.ts`: Dual-scope settings schemas (`collections` on host, `view-state` on device).
- `shared/rpc.ts`: Zod RPC contracts for `umbrella.scan_sub_repos`, `umbrella.open_in_file_manager`, `umbrella.export_session_file`, `umbrella.read_project_config`, and `umbrella.write_project_config`.
- `shared/aggregate.ts`: Pure path-containment, umbrella absorption, cross-host fingerprint clustering, and status aggregation engine.
- `shared/directory-tree.ts`: Pure Git-only child filtering, default expansion policy, and untitled workspace label resolution.
- `shared/session-export.ts`: Markdown/JSON transcript formatter and handoff prompt builder.
- `server/scan.ts`, `server/open-folder.ts`, `server/export-file.ts`, `server/project-config.ts`, `server/collection-tool.ts`, `index.server.ts`: Daemon handlers, atomic `paseo.json` IO, and `agent.open.before` tool injection.
- `client/` & `index.client.tsx`: Cross-platform React Native UI, `client/locales/{en,zh-CN}.json` translations, context menu helpers isolated in `client/web.ts`, and Command Center/shortcut registration (`Mod+Shift+G`).

## Install

Requires Paseo `>=0.22.2` with plugins enabled (`pluginsEnabled: true` in daemon `config.json`).

From GitHub:

```bash
paseo plugin install github:yaurora/paseo-plugin-project-collections
```

Or from a local checkout:

```bash
paseo plugin install /path/to/paseo-plugin-project-collections
```

Then switch views under **Settings -> Sidebar -> Sidebar view -> Project Collections**, from the Command Center (**Toggle Project Collections sidebar**), or with `Mod+Shift+G`.

## Development

```bash
npm install
npm run typecheck
npm test
paseo plugin reload project-collections
```

## License

MIT
