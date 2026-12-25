# Project Collections for Paseo

A Paseo sidebar plugin that groups umbrella multi-repository directories into 3-level collapsible trees (`Collection` -> `Top-level / Sub-project` -> `Workspace`), lets you start sessions from either the umbrella root or any sub-project, and aggregates matching projects across machines using Paseo's native Git remote fingerprints.

Remote hosts do not need this plugin installed to participate in cross-host aggregation.

## Features

- **Umbrella multi-repo auto-detection**: Detects parent directories containing child Git repositories on each host using strict path-boundary matching.
- **3-level collapsible sidebar view**: `Collection` -> `Top-level` / `Sub-project` -> `Workspace`, with device-local collapse state and urgency-ordered status indicators (`needs_input` > `failed` > `running` > `waiting` > `attention` > `done`).
- **Top-level or sub-project session creation**: Clicking `+` on a collection offers either the top-level directory or any sub-project (plus target host when multiple online hosts match) and opens Paseo's native New Workspace screen.
- **Cross-host Git fingerprint aggregation**: Calls `projects.list()` on every connected host to read native `projectKey` (`remote:<host>/<path>`) values, clustering umbrellas across machines when child remote overlap is at least 50% and attaching remote-only sub-repos that match a collection's remote set.
- **Sub-repo discovery**: Scans a local umbrella directory (1 level deep) via a read-only daemon RPC to surface unregistered Git repositories and origin remotes.
- **Explicit overrides**: Host-scoped settings store custom collection names, icons, colors, ordering, top-level bindings, extra sub-projects, and exclusions across desktop, web, and mobile clients.

## Architecture

- `shared/settings.ts`: Dual-scope settings schemas (`collections` on host, `view-state` on device).
- `shared/rpc.ts`: Zod RPC contract for `umbrella.scan_sub_repos`.
- `shared/aggregate.ts`: Pure path-containment, cross-host fingerprint clustering, and status aggregation engine.
- `server/scan.ts` & `index.server.ts`: Registers host settings and handles read-only 1-level Git subdirectory scanning.
- `client/` & `index.client.tsx`: Cross-platform React Native sidebar view, settings screen, creation/management/workspace-action modals, and Command Center/keyboard shortcut integration (`Mod+Shift+G`).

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
