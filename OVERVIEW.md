Project Collections replaces Paseo's flat sidebar with a three-level collapsible view for umbrella multi-repository directories: collection, top-level or sub-project, and workspace. It aggregates matching projects across connected hosts by their normalized Git remote fingerprints, without requiring the plugin on remote hosts.

## How it works

On each host, the plugin groups projects whose paths sit inside another registered project on the same host into an umbrella collection. Across connected hosts, it reads each host's project records and clusters umbrellas that share at least half of their child Git remote keys. Unassigned remote repositories matching a collection's remote keys attach under the matching sub-project.

From a collection header, you can create a workspace at the top-level directory or inside any sub-project, choosing the target host when multiple online hosts carry that project. Paseo's native New Workspace screen opens for the selected host and project. You can also scan a local umbrella directory one level deep to find unregistered child repositories.

## Setup and requirements

Requires Paseo 0.22.2 or newer. Install on the daemon host you treat as primary for collection overrides; remote hosts only need to be connected in the app to contribute projects and workspaces.

Select the view under Settings, Sidebar, Sidebar view, Project Collections, or toggle it with the Command Center action or Mod+Shift+G.

## Settings and data

- Host settings (`collections`) are stored under the daemon's plugin settings directory and sync across clients connected to that host. They hold explicit collection overrides, icons, colors, display order, excluded auto-detected roots, workspace sort order, and visibility toggles.
- Device settings (`view-state`) are stored locally on each device and hold the active filter chip and collapsed state for collections, top-level groups, sub-projects, and sections.
- The `umbrella.scan_sub_repos` RPC runs on the daemon host and performs a read-only one-level scan of a chosen directory to detect `.git` entries and read `origin` remote URLs.
- No data is sent to external services.

## Known limits

- Reordering explicit collections uses move up and move down buttons rather than drag handles.
- Multi-host projects without a Git remote remain scoped to their own host rather than merging automatically.
- Sub-repository scanning runs against the daemon where this plugin is installed.
