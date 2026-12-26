Project Collections replaces Paseo's flat sidebar with a three-level collapsible view for umbrella multi-repository directories: collection, top-level or Git sub-repository, and workspace. It aggregates matching projects across connected hosts by their normalized Git remote fingerprints, without requiring the plugin on remote hosts.

## How it works

On each host, the plugin groups projects whose paths sit inside another registered project on the same host into an umbrella collection. Across connected hosts, it reads each host's project records and clusters umbrellas that share at least half of their child Git remote keys. Unassigned remote repositories matching a collection's remote keys attach under the matching sub-project. When an explicit collection attaches a parent directory through `extraProjectKeys`, its host-local umbrella and child Git repositories are absorbed into that collection instead of creating a duplicate auto-detected group.

In the sidebar, only Git repositories appear as sub-projects under an umbrella or container directory. Plain non-Git subdirectories are not listed as peer projects, and any existing workspaces created under them fold silently into the top-level group so they remain accessible. Nested Git repositories expand automatically by default.

From a collection header, you can open a multi-level session picker that lists the top-level directory, registered sub-projects, and unregistered Git repositories discovered on the daemon host. Clicking `+` directly on a Git sub-repository opens or creates a session in that repository. Desktop right-click and mobile long-press context menus cover collections, projects, discovered repositories, and workspaces, including rename, pin, labels, archive with warning review, open in file manager, move project to collection, move session, handoff session, export session (Markdown or JSON), and an in-plugin `paseo.json` editor (`Project settings`).

For interactive agent sessions opened inside a directory containing Git sub-repositories, the plugin registers a `collection_create_session` tool and appends a short list of those repositories to the launch prompt when the provider supports tools.

## Setup and requirements

Requires Paseo 0.22.2 or newer. Install on the daemon host you treat as primary for collection overrides; remote hosts only need to be connected in the app to contribute projects and workspaces.

Select the view under Settings, Sidebar, Sidebar view, Project Collections, or toggle it with the Command Center action or Mod+Shift+G. The plugin supports English and Simplified Chinese (`zh-CN`) and follows Paseo's language setting.

## Settings, RPCs, and data

- Host settings (`collections`) are stored under the daemon's plugin settings directory and sync across clients connected to that host. They hold explicit collection overrides, icons, colors, display order, excluded auto-detected roots, workspace sort order, and visibility toggles.
- Device settings (`view-state`) are stored locally on each device and hold the active filter chip, collapsed state for collections, top-level groups, sub-projects, and sections, and expanded or collapsed discovered directory paths.
- `umbrella.scan_sub_repos` runs on the daemon host and performs a read-only one-level scan of a directory to detect `.git` entries, nested Git repositories, and `origin` remote URLs.
- `umbrella.open_in_file_manager` opens a local folder in the host operating system's file manager.
- `umbrella.export_session_file` writes exported Markdown or JSON session transcripts to a chosen directory on the daemon host.
- `umbrella.read_project_config` and `umbrella.write_project_config` read and atomically write `<project>/paseo.json` with `mtimeMs` and `size` conflict detection covering `worktree`, `scripts`, and `metadataGeneration`.
- The `agent.open.before` hook and `collection_create_session` tool create workspaces and agents only inside Git sub-repositories belonging to the caller's current collection root.
- Untitled workspaces whose default name matches the project or directory name fall back to their first titled agent's title, then their branch name, and finally a muted placeholder tagged with timestamp and short workspace ID.
- No data is sent to external services.

## Known limits

- Reordering explicit collections uses move up and move down buttons rather than drag handles.
- Multi-host projects without a Git remote remain scoped to their own host rather than merging automatically.
- Sub-repository scanning, file manager opening, transcript file export, and `paseo.json` editing run against the daemon where this plugin is installed.
- Native project rename, icon, and removal still live under Paseo's Hosts settings screen, linked from the project context menu and modal.
- Because the plugin registers `agent.open.before`, reloading it causes open idle agents to reopen before their next prompt without interrupting running turns.
