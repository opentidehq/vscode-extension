# opentide for VS Code: product specification

**Status:** draft for review, 2026-11-03.

**Scope:** what the extension does at 1.0, how it is built and shipped, and what comes after.

**Relation to the issues:** the epic [#1](https://github.com/opentidehq/vscode-extension/issues/1) tracks this spec. Its children #2–#21 are the engineering breakdown, updated to match on 2026-11-03. This document refines the earlier design: it reverses one decision (D1, bundling) and adds the workbench (views, panels, the setup wizard and templates). [Milestones and issues](#16-milestones-and-issues) maps each milestone to its issues.

The extension is the opentide workbench inside VS Code and its forks. A detection engineer installs it, opens a folder, and has everything the CLI, the TUI and the language server offer:

- writing objects and queries with live checks;
- creating them from templates;
- seeing how they relate, and what ATT&CK they cover;
- running queries;
- previewing deploys;
- handing the workspace to an agent.

It does this without installing Python and without leaving the editor.

---

## Contents

1. [Principles](#1-principles)
2. [Decisions](#2-decisions)
3. [Distribution: Marketplace and Open VSX](#3-distribution-marketplace-and-open-vsx)
4. [The runtime: resolution, processes, status](#4-the-runtime-resolution-processes-status)
5. [Languages, highlighting and the language server](#5-languages-highlighting-and-the-language-server)
6. [Diagnostics](#6-diagnostics)
7. [New objects: templates, placeholders, snippets](#7-new-objects-templates-placeholders-snippets)
8. [Setup wizard and onboarding](#8-setup-wizard-and-onboarding)
9. [The opentide sidebar](#9-the-opentide-sidebar)
10. [Panels: graph, ATT&CK matrix, search, query results, deploy plan](#10-panels)
11. [Every CLI command has a home](#11-every-cli-command-has-a-home)
12. [Agents](#12-agents)
13. [Trust, remote and web](#13-trust-remote-and-web)
14. [Quality bar: performance, accessibility, tests](#14-quality-bar)
15. [What this needs from opentide and language-server](#15-what-this-needs-from-opentide-and-language-server)
16. [Milestones and issues](#16-milestones-and-issues)
17. [Open questions](#17-open-questions)

---

## 1. Principles

| # | Principle | What it means in practice |
|---|-----------|---------------------------|
| P1 | **Runs the team's opentide** | The extension carries no Python and no opentide. It runs the opentide installed for the repository (`pip install opentide`), as `opentide` or, where that command cannot run, `python -m opentide`. With none, the engine (WASM) gives the editor features on install, offline (D1). |
| P2 | **The workspace's opentide wins** | When the repository has its own opentide, the editor uses it, so the editor checks what CI checks. |
| P3 | **Every action is a real opentide command** | The UI collects input, runs `opentide --json …`, and shows the command line it ran, ready to copy into a terminal or CI. The extension reimplements no check, no generator and no deploy logic. |
| P4 | **One finding, one squiggle** | A problem shows once in the Problems panel, whether the language server or `opentide validate` found it. |
| P5 | **Nothing touches a tenant without a click** | Commands that contact a platform carry a globe icon and say which tenants they reach. Nothing deploys for real from the editor (D6). |
| P6 | **Native first** | Tree views, quick picks, Problems, tasks, walkthroughs and the Testing view come first. Webviews are only for what VS Code cannot draw: the graph, the ATT&CK matrix, result tables and the wizard. |
| P7 | **Honest capabilities** | A platform that opentide cannot validate or query gets no such button. The UI says why instead, as the CLI does (`can_validate`, `can_query`). |
| P8 | **Fast feels finished** | Typing gets answers from the language server in milliseconds. Catalogue data refreshes in the background, and no UI action blocks on a process. |

---

## 2. Decisions

### D1. Run the user's opentide; bundle no runtime. With none installed, run the WASI module

**Amended for opentide 1.0 (UC-6.1, #75).** The extension still bundles no Python and still prefers the user's own opentide (tiers 1–3). What changes is the floor under it: with no opentide installed it runs **opentide's own command line compiled to `wasm32-wasip1`** (tier 4, [§4](#4-the-runtime-resolution-processes-status)), one module for every platform, about 7 MiB compressed, so the commands, the language server and MCP work with nothing installed (a command that contacts a tenant needs the extension to make its HTTP request: it does, for the editor and, with opentide 1.0.0-rc.3 or later, for MCP; not for a terminal or a task). The decision is the maintainer's (opentide ADR 0007, amended 2026-11-13: the extension is WASI-native); this supersedes #75's first plan of `@opentide/opentide` in-process (napi-rs). The module runs under VS Code's WASI host (`@vscode/wasm-wasi` and the `ms-vscode.wasm-wasi-core` extension when it is installed, else VS Code's own Node running the launcher as a child process), pinned to one opentide release (`pins.json` `wasi`), so the extension's coupling to opentide is one version number. It has no network of its own (WASI has no sockets): `serve` asks the extension host to make each tenant request (`opentide/fetch`, `@opentide/wasi-host`'s `FetchHost`), so VS Code's proxy settings and certificate store apply. A tenant command run anywhere else (a terminal, a task) fails with `network_unavailable`, naming the native CLI.

The reasons below for dropping CPython do not apply to the module: it is no executable of its own (data that VS Code's own Node runs, so no unsigned binary under `~/.vscode/extensions`), it is one file for every platform instead of a closure per target, and it is a release asset of opentide rather than something this repository builds.

**Revised in 0.1.2 (2026-11-10).** 0.1.0 and 0.1.1 bundled a CPython runtime and the opentide closure in eight per-platform packages (50 to 58 MiB each, 127 to 151 MiB installed), so a machine with no Python got every feature. That decision is reversed, for three reasons:

- **It did not run where it was most needed.** On machines whose application-control policy (AppLocker, WDAC, Smart App Control, an endpoint agent) blocks unsigned executables in user-writable folders, `opentide` cannot run: pip's console-script launcher is unsigned and lives in the user's scripts folder. Users there run `python -m opentide` with an allowed, signed interpreter. The bundled runtime failed for the same reason: python-build-standalone's `python.exe` and `python313.dll` are unsigned and live under `~/.vscode/extensions`. And the resolver never tried `python -m opentide`, so the extension fell to the engine (editor features only) on exactly those machines.
- **Weight.** Every update re-downloaded tens of MB per user, so releases had to follow opentide's cadence rather than the extension's.
- **Maintenance.** A CPython build, a hashed closure of about 80 packages per target, SBOMs, licence notices, and an x64-under-emulation runtime for Windows on Arm, all owned by this repository, for an opentide the team installs anyway: the one CI runs.

So the extension ships one universal package: its code, the grammars, the engine (WASM) and, from 1.0, the WASI module (13 MiB in all, [PACKAGING.md](PACKAGING.md)). It runs the user's opentide ([§4](#4-the-runtime-resolution-processes-status)): an interpreter's `opentide` command, else `python -m opentide` with that interpreter, and a `python` on `PATH` with opentide installed counts too. With no opentide, it runs the WASI module; where that cannot run (Restricted Mode, `opentide.wasi.enabled` off), the engine gives the editor features, and every action that needs opentide says how to install it.

The bundled-runtime design, its measurements and its build are in the history of this file and of [PACKAGING.md](PACKAGING.md) at v0.1.1.

### D2. Almost every action runs opentide in Python, so one warm process serves them

**What needs the runtime.** Nearly everything. (Written for the Python runtime of tiers 1–3. The WASI module (tier 4) is the same CLI and runs the same three channels in the extension host, below; the costs below are the native Python ones, the module's are in [§14](#14-quality-bar).)

| Works without the Python runtime | Needs it |
|----------------------------------|----------|
| TextMate highlighting, language ids and file associations, language configuration (comments, brackets), placeholder decorations, the workspace's snippet file, walkthrough text, the empty shells of the panels | Everything else, including: the language server itself (`opentide lsp start` is a Python host around the Rust engine), so diagnostics, hover, completion and semantic tokens; configuration checks; every command; all catalogue data (sidebar, graph, matrix, search); MCP |

So without a runtime the extension is a grammar pack and says so. That is the universal package with no opentide installed, and the web.

**What a Python process costs.** Measured on a 500-rule workspace, linux-x64, 4 CPUs, opentide 0.20.1:

| Process | Time | Memory (RSS) |
|---------|-----:|-------------:|
| `opentide lsp start`, first diagnostics, first start (catalog generated, then cached) | 3.0 s | 188 MB |
| `opentide lsp start`, first diagnostics, later starts | 0.7 s | 117 MB |
| `opentide --json explain <code>` | 0.2 s | — |
| `opentide --json new rule` | 0.6 s | — |
| `opentide --json info` | 1.3 s | 95 MB peak |
| `opentide --json validate --file <rule>` | 1.5–1.7 s | 186 MB peak |
| `opentide --json validate` (all objects) | 5–10 s | 186 MB peak |

**Why spawning per action is not enough:**
- Each CLI call starts Python, imports the models and rebuilds the registry from every YAML file.
- That is fine for occasional commands, but wrong for what runs on every save or click:
  - each catalogue refresh or validate-on-save costs 1.3–1.7 s and 100–190 MB, once per workspace folder;
  - the CLI reads only the disk, so it never sees an unsaved buffer;
  - the language server's index, each CLI run and the MCP server's cache are three registries that can disagree.
- On Windows, Python start-up is slower, and endpoint security scans the bundle's 7,500 files on first use.

**Decision: three channels.**

| Channel | Process | Serves |
|---------|---------|--------|
| Language server | One `opentide lsp start` per window. It holds per-folder state; never start one per folder | Everything while typing: diagnostics, hover, completion, outline, links, lenses, inlay hints, quick fixes, semantic tokens |
| **Backend** | One `opentide serve` per window (new in opentide, [§15](#15-what-this-needs-from-opentide-and-language-server) O12). It is JSON-RPC over stdio and runs CLI commands **in-process**: a CLI argv in, the same `--json` document out. Imports and the registry stay warm, and are invalidated by the file changes the extension forwards. `opentide tui` already works this way, calling the same service functions as the CLI | What runs on every save or click: catalogue data for the sidebar, graph, matrix and search (`info catalog`); validate and lint on save; `explain`; `new`; `info` |
| CLI spawn | `opentide --json <command>` per action | Long or outward-facing commands, where a process of their own is the point: `setup`, `generate`, `query`, `deploy --dry-run`, `doctor`, `migrate`, the generic runner's terminal mode. Also **everything**, as the fallback when the active opentide has no `serve` (an older opentide in tier 1 or 2) |

- **P3 holds for both.** A backend request is a CLI argv, and the UI shows it as the command line to copy.
- **Why the backend is a process of its own,** not requests on the language server:
  - A failing command never takes down editing.
  - The language server stays the engine's protocol, shared with Helix, Neovim and Zed.
- **The cost** is two Python processes per window, about 250–400 MB together, plus a third (MCP) while an agent uses it. If memory turns out to be the problem, the backend's requests can move into the language server's host later behind the same client API.

**Capability gating.**
- The extension reads `opentide --json commands` once per opentide version, cached by version.
- It enables each feature only when the commands and options it needs exist. A feature the active opentide is too old for says which version it needs, instead of failing.
- **TypeScript types** for the documents the extension reads are written by hand from [CONTRACTS.md](CONTRACTS.md) and the `output_schema`s, and the tests against the pinned opentide (`OPENTIDE_TEST_BIN`) read its real output through them. Generating the types from the `output_schema`s at build time, and validating real output against those schemas, is open work.

### D3. The UI never writes workspace files itself

Files are created and changed by opentide commands, or by text edits the user applies: quick fixes, snippets, code actions. Settings are the exception: VS Code's own settings and SecretStorage. This keeps the UI and the CLI from drifting apart, and keeps every change something a reviewer can reproduce.

### D4. Native UI first, webviews where native cannot draw

- **Webviews:** the graph, the ATT&CK matrix, query results and the setup wizard.
- **Native:** everything else, including the deploy plan (a tree view in the panel area, each change opening in the diff editor), payloads and compiled queries. They open as read-only virtual documents (`opentide-payload:`, `opentide-compiled:`) in a normal editor, with its search, folding and copy.

### D5. One finding, one squiggle

See [§6](#6-diagnostics). The language server owns open files. `opentide validate` adds only what the language server did not report.

### D6. No real deploys, pushes or retractions from the editor at 1.0

`opentide deploy` sends at once: it has no confirmation, no `--yes` and no per-rule scope. In the opentide workflow, deployment is a reviewed CI step. So at 1.0:

- **The editor previews.** It runs `deploy --dry-run` and `share preview`.
- **CI executes.** A real deploy, `share push`, `share retract`, `deploy migrate-state` and `deploy replay-state` are not offered from any menu.
- **The generic command runner** ([§11](#11-every-cli-command-has-a-home)) runs a deploy or share only as its dry run, behind a modal confirmation that names the platforms and tenants; a dry run plans and compiles locally and sends nothing. A command without a dry run is refused.
- **MCP is opentide's own surface.** The MCP server the extension provides ([§12](#12-agents)) is `opentide mcp start` unchanged, so its `deploy_rule` tool still takes `dry_run: false`. That is by design: the agent host asks before each tool call, and opentide's server instructions tell agents to deploy for real only when a person asks. The extension does not filter opentide's tools.

Whether to add a gated "deploy to a development tenant" later is an [open question](#17-open-questions).

---

## 3. Distribution: Marketplace and Open VSX

**Requirement:** every release is published to both the Visual Studio Marketplace and Open VSX. Open VSX is how Cursor, Windsurf, VSCodium, Gitpod, Theia and other forks install extensions. For an agentic detection-engineering tool, those editors matter as much as VS Code.

### Packages

| Package | Contents | Who gets it |
|---------|----------|-------------|
| 1 universal VSIX per store, from one commit | Extension, grammars, the WASI module and the engine (WASM). Runs the workspace's opentide or `opentide.path`, else the WASI module, else the engine for editor features, and says plainly which. The Marketplace's (`opentide.opentide-vscode`) and Open VSX's (`opentidehq.opentide`) differ only in package.json's `name`, `publisher` and `displayName` ([RELEASING.md](RELEASING.md#two-publishers-and-why)) | Every platform, remotes, and the web entry ([§13](#13-trust-remote-and-web)) |

- **No runtime and no `opentide-lsp` binary** (D1). `opentide.path` may name an `opentide-lsp` binary for people who want the bare server.
- **The WASI module.** opentide's CLI on `wasm32-wasip1`, the release asset `opentide-wasm32-wasip1.wasm` (`pins.json` `wasi`, pinned by URL and SHA-256, downloaded and verified by `scripts/wasi.mjs`) is the runtime of tier 4. It costs 7.2 MiB compressed (26.9 MiB installed). Two hosts run it, with nothing to install: VS Code's own Node running the launcher as a child process (the default wherever it can run, even with the `ms-vscode.wasm-wasi-core` extension installed: the first problems on 1,000 rules take 4.5 s, against 10.6 s under `@vscode/wasm-wasi`, #100), and `@vscode/wasm-wasi` where the launcher cannot run or `opentide.wasi.host` asks for it. The core extension is not a manifest dependency: it declares no support for untrusted workspaces, so VS Code disables it in Restricted Mode, where a dependent extension would not activate ([PACKAGING.md](PACKAGING.md#the-package)).
- **The engine (WASM).** opentide's `opentide-wasm-web` zip (`pins.json` `engine`, pinned by URL and SHA-256 like the highlights zip, from the same release) is the runtime of tier 5: the language server, with nothing installed and in Restricted Mode, on every platform VS Code runs on, the web included. It costs 5.3 MiB compressed (23.0 MiB installed). It is also the safety net for a language server that does not start ([PACKAGING.md](PACKAGING.md#the-package)) and for one that keeps crashing: the client restarts a crashed server after 0.5, 1, 2 and 4 s, and at the fifth crash in three minutes the engine takes over, with a notice (`src/core/lsp/restartPolicy.ts`).
- **Size gate:** CI fails a package over `pins.json` `vsix.budgetBytes` and reports its size and its five largest directories on the PR.

### Publishing and supply chain

- **OIDC, no long-lived token.** Global Azure DevOps PATs retire on 2026-12-01. Commands as in #9:
  - Marketplace: `vsce publish --oidc --packagePath opentide-marketplace-<version>.vsix --skip-duplicate`;
  - Open VSX: `ovsx publish --trusted-publishing --skip-duplicate --packagePath opentide-openvsx-<version>.vsix`.
- **Namespace:** claim the Open VSX namespace before the first publish.
- **Versions:** the extension's major and minor are those of the opentide release it ships (`x.y.z` carries an opentide `x.y.*`); a fix of the extension alone is a patch of its own. Every release is stable: there is no pre-release channel ([RELEASING.md](RELEASING.md#versions-and-channel)).
- **Release cadence:** a release follows an opentide release, or fixes the extension in a patch.
- **Each VSIX carries** `dist/THIRD-PARTY-NOTICES.txt` for the npm packages it bundles, and a GitHub artifact attestation.
- **Licences:** the extension is **EUPL-1.2** (relicensed from MIT on 2026-11-21 by the owner's decision, [§17](#17-open-questions) question 5), the licence of opentide, of the engine (WASM) and of the grammars from language-server it carries, so everything in the package is under one licence. Third-party code and data keep their own licences, named in `NOTICE` and `THIRD-PARTY-LICENSES` (the Even Better TOML grammar and the bundled npm packages, MIT and others, whose notices ship in `dist/THIRD-PARTY-NOTICES.txt`). The reasoning of earlier drafts, that the engine and the module are separate programs the extension does not link, is no longer the basis of anything: the question it answered is moot.
- **Smoke test** the package: unpack the VSIX, check it carries no `runtime/`, start the engine's worker and check its `initialize` (`opentide-lsp` at `engine.json`'s version, no host), start the WASI module's `serve` through its launcher and check `initialize` (`opentide/fetch` offered, `wasi.json`'s version) and a run of `commands`, and check the web entry and its Web Worker are there.

### Store listing

- **Identity:** publisher `opentide`, name `opentide-vscode` and display name "opentide for VS Code" on the Marketplace (`opentide.opentide-vscode`: the publisher `opentidehq` is banned there, and its hidden extension still holds the name `opentide`, which the Marketplace keeps across publishers) and the verified namespace `opentidehq` and display name "opentide" on Open VSX (`opentidehq.opentide`). The code takes the id from `context.extension.id`, never a literal ([RELEASING.md](RELEASING.md#two-publishers-and-why)).
- **Categories:** Programming Languages, Linters, Snippets, AI.
- **Keywords:** detection engineering, detection as code, KQL, SPL, ES|QL, Sentinel, Defender, Splunk, Elastic, Falco, MITRE ATT&CK.
- **README:** short GIFs of the five moments in [§8](#8-setup-wizard-and-onboarding).
- **Icon:** `images/icon.png`, opentide's wave on a blue square, 256×256, well under the Marketplace's 1 MB icon limit.
- **Compatibility:**
  - `engines.vscode` is the lowest version `vscode-languageclient` needs.
  - Newer APIs are feature-detected, not required: the MCP provider, Python Environments, the tree find widget. Forks lag behind VS Code, and a high floor would keep the extension out of them.

---

## 4. The runtime: resolution, processes, status

### Resolution (revises #3)

**The bundled WASI module (tier 4) is the default runtime** (owner decision, 2026-11-21); the user's own opentide (tiers 1–3) is opt-in. `opentide.runtime` (`bundled`, the default, or `installed`; machine-overridable, restricted: a workspace value applies in a trusted folder only) chooses which comes first. **bundled**: tier 4, then, if the module is off or missing, tiers 1–3 with a notice. **installed**: tiers 1–3 in the order 1, 2, 3 (with `opentide.uv.usePin` on, tier 3 before tier 2: the user's explicit choice of the repository's pin for this workspace), then tier 4 with a notice when none answers; then tier 5. A non-empty `opentide.path` selects **installed** unless `opentide.runtime` is set explicitly, so an existing configuration keeps working. The activation log says which and why. Restricted Mode is tier 5 only, whatever the setting says; no setting is read there.

| Tier | Source | Trust | Features |
|-----:|--------|-------|----------|
| 1 | `opentide.path`: an `opentide` executable (`lsp start`), or an `opentide-lsp` executable (`--stdio`, editor features only) | Trusted only | All, or editor only for `opentide-lsp` |
| 2 | The workspace's environment: `opentide.interpreter`, else the Python Environments API, else the Python extension API, else `.venv`, else `opentide` on `PATH`, else `python` on `PATH` (`python3` then `python`; on Windows `python` then `py -3`). For an interpreter, the `opentide` script beside it, else `python -m opentide`: a script that does not run (an application-control policy, a stale shebang) is retried as the module; one that answers too old is not, as it is the same install. Re-resolved on `onDidChangeEnvironment` | Trusted only | All |
| 3 | uv with the repository's pin: `uv tool run --from opentide==<pin>`. **Opt-in** (`opentide.uv.usePin`, then tried before tier 2): offered when the repository pins a version the active runtime does not match | Trusted only | All |
| 4 | **The WASI module**: opentide's own CLI compiled to `wasm32-wasip1` (`pins.json` `wasi`, `dist/wasi/`), the default runtime (`opentide.runtime`: bundled); with `installed`, used when no installed opentide answered (none, or one that does not start or is too old). `opentide serve` and `opentide lsp start` run as child processes running the launcher under VS Code's Node (`node:wasi`; the default, `opentide.wasi.host`), or under `@vscode/wasm-wasi` in the extension host when `ms-vscode.wasm-wasi-core` is installed and the launcher cannot run or the setting asks for it, the workspace mounted as the module's file system either way; MCP, tasks and terminals run the launcher. `opentide.wasi.enabled` turns it off | Trusted only: Restricted Mode runs no opentide, this one included, and takes the engine | All: the language server, the catalogue, the commands, MCP. No network of its own: tenant requests are made by the extension host (`opentide/fetch`), for the editor (`serve`) and for MCP (the bridge, `OPENTIDE_FETCH=stdio`, opentide 1.0.0-rc.3 or later: an older module's MCP tenant tools fail with `network_unavailable`); a tenant command in a terminal or a task fails and names the native CLI. [README](../README.md#the-bundled-opentide-what-runs-where) has the table |
| 5 | **The engine (WASM)**: opentide's `opentide-wasm` in a `worker_threads` Worker, used when no other tier answers (the WASI module off or unable to run), and the only tier in Restricted Mode | Always: it spawns nothing and reads the workspace through VS Code | Editor features only: diagnostics, hover, completion, semantic tokens, code actions, definitions, references, outline, lenses, the Catalogue, Relations, the graph and Find Detection (from `opentide/catalog`). Not configuration TOML checks, commands, validate and lint, deploy, query, setup, tasks or MCP |

- **Minimum versions:** tiers 1–3 must be an opentide released after opentide#734. An older one is refused with the upgrade command, and the next tier takes over.
- **Tier order, and why.** The bundled module (4) comes first by default (owner decision, 2026-11-21): the same pinned opentide for everyone, nothing to install, no dependence on the user's Python, and it is what the extension's tests run. The user's own opentide (1–3) is opt-in (`opentide.runtime: installed`, or an explicit `opentide.path`): it is the version they chose and pin, it has a network of its own, and it runs the terminal UI and tenant commands in a terminal or task. An installed opentide older than the minimum is skipped and the bundled module takes over, with a notice. Nothing falls through silently: each fallback says so once in the log and in a notification.
- **Editor-only runtimes** (tier 5, and an `opentide-lsp` named by `opentide.path`) degrade the same way: every action that needs opentide says so in one line, with **Install opentide** and **Switch Runtime…**; the status item and the language status read `opentide engine (WASM): editor features only`, and the sidebar's opentide-only views say what they need.
- **The engine's workspace.** It has no filesystem, so the client gives it each opentide folder's object files (`objects/` and the paths.toml object folders, read with `findFiles` and `workspace.fs` in batches of 32) and each folder's `.opentide/configurations/*.toml` (the 1.0 engine reads them as `validate` does: without `paths.toml` it does not check a rule in a custom object folder), and the primary folder's `visibility.toml` also as the `visibility` option, on `initialize` (`initializationOptions.workspace`, language-server `docs/EDITORS.md`). A change on disk goes to the engine as `opentide/didChangeWorkspace` when it says it takes it (`experimental.opentide.workspaceUpdates`, [§15](#15-what-this-needs-from-opentide-and-language-server) L5); 0.10.0 does not, so it is restarted with the new workspace a second after the last change (a file open in an editor counts once it is closed: until then the server reads the buffer). Its findings cover open documents: 0.10.0 does not check the files it is given, only indexes them.
- **Several folders on the engine (0.10.0):** every root's index holds every folder's supplied files, so a reference from one folder to an object of another resolves (the CLI reports `invalid_ref`), and every root uses the primary folder's `visibility.toml`. The desktop catalogue keeps each folder's own objects (`serverCatalogDocument` filters by path), and the web views keep one copy of each. language-server#212 scopes supplied files to the root that holds them; the extension sends each folder's `visibility.toml` once a release carries it.
- **Pin mismatch:** when the repository pins opentide (`pyproject.toml`, `requirements*.txt`, `uv.lock`) and the active tier's version differs, the status item shows `0.21.0 · repo pins 0.20.1`. It offers "Use the pinned version" (tier 3) and "Create .venv with the pinned version" (`uv venv` + install, or the Python extension's create-environment command).

### Processes

| Process | Lifetime | Environment |
|---------|----------|-------------|
| `opentide lsp start` | One per window; restarted by "opentide: Restart Server" and by interpreter or settings changes. On tier 4, in the extension host (a WASI process, not an operating-system one) | `OPENTIDE_OUTPUT=mcp` is implied. Never credentials |
| `opentide serve` (D2) | One per window, started on the first request; restarted with the language server, and after a crash on the next request. On tier 4, in the extension host: it serves **every** command, the tenant ones included, and answers `opentide/fetch` ([CONTRACTS.md](CONTRACTS.md#the-wasi-module-opentide-10-opentidehqopentide-docsinternalvscode-wasimd)). Since serve answers one request at a time, tier 4 has two: the interactive one (validate, the catalogue, explain: a 5-minute deadline, a hard stop for a serve that hangs) and, from the first command that contacts a tenant or would be a process of its own natively (a query, a deploy dry run, doctor), one for those (no deadline; stopped after 2 minutes idle). A slow tenant never holds up the sidebar, the problems list or the coverage panel. The second costs about 105–180 MB while it runs (below, §14) | As for a CLI command; credentials only on requests that contact a tenant. On tier 4 the module sees only `OPENTIDE_*`, the proxy variables and `NO_COLOR`, and the workspace as `/workspace` |
| `opentide --json <cmd>` | One per action, or every action when the runtime has no `serve` | `OPENTIDE_REPO_ROOT=<folder>` (multi-root: the folder the action is about); `NO_COLOR=1`; VS Code's `http.proxy` passed as `OPENTIDE_PROXY`; credentials from SecretStorage, only for commands that contact a tenant. Status commands that only count credentials (`info`, `doctor --offline`) get each credential (a stored name, a variable a tenant names, any env-file variable that is not configuration) with a placeholder value, never the value; the env file's configuration (`OPENTIDE_*` such as `OPENTIDE_REPO_ROOT`, `*_PROXY`/`NO_PROXY`, `PYTHON*`, CA bundles) keeps its value unless its name reads as a secret (`…TOKEN`, `…_KEY`) |

- **Concurrency:** at most one command that writes the workspace runs at a time; others queue. Read-only commands run concurrently.
- **File changes:** the extension forwards create, change, delete and rename events under the object folders and `.opentide/` to `opentide serve`, which drops what they invalidate. Saves are debounced by 300 ms.
- **Cancellation:** a running command can be cancelled. On POSIX the extension sends SIGINT (exit 130), so CrowdStrike stops its search job. On Windows it ends the process tree, and the UI says a started vendor search may run on until it times out.
- **Logging:** every run goes to the `opentide` output channel: command line (secrets redacted), folder, duration, exit code, and `failure.code` when there is one.

### Status

- **Status bar item:** `opentide`, and more only when there is something to do: `opentide 0.21.0 · repo pins 0.20.1` on a pin mismatch, `$(error) opentide is not running` on the error background without a runtime. It does not count problems: VS Code's own counter is beside it, and an error in a detection is not one of opentide's. The tooltip has the version, where it comes from and the problems. Clicking it opens a menu, grouped by task: checks, new objects, views, runtime.
- **Language status item** (as in #3): reads `capabilities.experimental.opentide` and infers nothing. It shows:
  - `host`, `engine`, `catalog`, `configurationChecks`, `configurationSchemas`;
  - the tier, and the interpreter path.

---

## 5. Languages, highlighting and the language server

**Requirement 2.** Issues #4 and #5 stand as written. The additions:

- **Language ids** are the server's: `opentide-yaml`, `opentide-config`, `kql`, `spl`, `esql`, `eql`, `kuery`, `lucene` and `falco`, and the object types' (below). Never `sql`.
- **Object types have languages of their own**, so that the Explorer, tabs, breadcrumbs and Quick Open draw each type's icon: VS Code draws a language's icon there, and nothing else. `opentide-threat`, `opentide-objective` and `opentide-rule` are `opentide-yaml` in all but their name and icon: the same grammar (a wrapper that includes it, `scripts/grammars-lib.mjs`), the same language configuration, semantic token scopes and settings defaults, and the server treats them alike ([CONTRACTS.md](CONTRACTS.md#language-server)). `opentide-yaml` stays the language of an object of no known type. Code tests for an object file with `isObjectLanguage` and `when` clauses with `=~ /^opentide-(yaml|threat|objective|rule)$/` (`test/scripts/manifest.test.mjs` refuses `== opentide-yaml`). A user's own `[opentide-yaml]` settings do not reach `[opentide-rule]`: language settings do not inherit.
- **Object folders.** `opentide-threat`, `opentide-objective` and `opentide-rule` apply to `**/objects/{threats,objectives,rules}/**/*.{yaml,yml}` and `opentide-yaml` to the rest of `**/objects/**` (VS Code takes the longest matching pattern). On open, an object file of an opentide folder gets the language of the type whose folder `paths.toml` names holds it (`objectTypeAt`), else `opentide-yaml`, with `languages.setTextDocumentLanguage`. VS Code matches the static patterns without case, so a file it matched only through a folder spelled otherwise (CoreTIDE's `Objects/`) is set back to `yaml` on open, unless it is an object file of an opentide folder.
- **Grammars** are copied from the language-server highlights zip at build time:
  - The zip version is the engine pin's: the same language-server release as `pins.json` `engine`.
  - The build checks the zip against a SHA-256 recorded in this repository. Language-server publishes no checksums today ([§15](#15-what-this-needs-from-opentide-and-language-server)).
- **The grammars agree with the server's colours.** The server's semantic tokens land seconds after the grammar's, so what the grammar paints must be what they paint. opentide's generator of the grammar (`crates/opentide-highlight`, opentide#1809) gives the YAML structure of the zip's `tide.tmLanguage.json` a last scope under the scopes of the token type the server gives it, and `scripts/grammars.mjs` copies it as it is: keys `entity.name.tag.yaml.tide`, their colons `punctuation.separator.key-value.tide` and list dashes `punctuation.definition.list.begin.tide`, values (plain, quoted and block) `string.unquoted.plain.out.yaml.tide` and `string.unquoted.block.yaml.tide`, UUIDs `constant.numeric.uuid.tide`, and `true`, `false` and the values of the Tide catalogue's enumerations (with an Elastic block's `type` and `language`) `support.constant.enum.tide` under `variable.other.enummember.tide`. Keys and values are a YAML file's scopes, so that a rule looks like YAML in every theme: `variable.other.property` is the default foreground in GitHub, Dracula, Monokai and Catppuccin, and Light+ colours YAML values apart from other strings. `contributes.semanticTokenScopes` (`contrib/highlighting.json`) lists every type of the server's legend for `opentide-yaml`. In an Elastic rule the grammar embeds ES|QL, EQL, Kuery or Lucene when `type:` (esql, eql) or `language:` (kuery, lucene) is written before `query:`, and Kuery for `type: query`, `threshold`, `new_terms` and `threat_match` with no `language:`, the server's default; a query written above its `type:` is left to the server. `test/scripts/highlighting.test.mjs` checks the scopes with vscode-textmate against the server's tokens.
- **Highlighting stays readable in every default theme.** Markdown `code` in a description is `variable.other.constant` (the server's `regexp`), not `constant.regexp`, which Dark+ colours at 3:1. A query written inline in quotes is embedded between its quotes, not taken as one string. Every language the server highlights turns `editor.semanticHighlighting.enabled` on, so a theme that does not opt in still gets the server's colours. `test/scripts/highlighting-contrast.test.mjs` holds this: it tokenizes opentide's corpora and real rules (`test/fixtures/highlighting`) under VS Code's six default themes, lays a snapshot of the server's semantic tokens over them as VS Code resolves them, and fails when a token type is under 4.5:1 (3:1 for comments), left in the default foreground, within ΔE 10 (CIEDE2000) of a type it must differ from (in a rule, two YAML types need be no further apart than the theme's own YAML sets them: High Contrast Light gives keys and values one colour), or when a rule's query is painted as one string; under popular themes of the Marketplace (GitHub, One Dark Pro, Dracula, Catppuccin, Monokai, Solarized: `test/fixtures/highlighting/themes/popular`) a rule's keys, values, enumerations and numbers may be no plainer, and no closer together, than a YAML file's in the same theme; what the grammars alone leave plain may not grow past `baseline.json`. `node scripts/highlighting-contrast.mjs capture <opentide>` refreshes the snapshot when `pins.json`'s highlights move, and `report` prints the measurements.
- **File icons.** Each object language and `opentide-config` carry an icon, light and dark, which an icon theme with none of its own for the language, Seti included, shows in tabs, the Explorer, breadcrumbs and Quick Open: a threat's kraken, an objective's lighthouse and a rule's fish hook (`images/objects/`, the same drawings as the Catalogue's), opentide's wave for an object of no known type, and sliders for a configuration (`images/languages/`). A file in a folder only `paths.toml` names shows its type's icon once it was opened; before, the Explorer knows only the default folders' patterns.
- **The ES|QL scope collision.** The generated `esql.tmLanguage.json` has scope `source.esql`, Elastic's own scope. `docs/EDITORS.md` promises `source.opentide.esql`. Fix it in language-server. Until then, the build script renames the scope and fails if the grammar refers to `source.esql` anywhere else.
- **Language configuration** (comment tokens, brackets, auto-closing pairs) for the query languages is written in this repository. The zip carries none, and these files are configuration, not grammars.
- **Reference lens:** register the `opentide.showReferences` command the server's lens runs. Map it to `editor.action.showReferences` after converting `[uri, position, Location[]]`.
- **Fix all:** `source.fixAll.opentide` is available on demand. It runs on save only when the user sets `editor.codeActionsOnSave` to `"explicit"`. The contributed default is `"never"`.
- **Not supported by the server**, and not faked in the client: rename, formatting, call hierarchy.

### What the extension adds on top of the server

| Feature | Where | Source |
|---------|-------|--------|
| **Query lenses** above each query block: `▶ Run query` (platform `can_query`, tenants configured), `✓ Validate on tenant` (`can_validate`), `⧉ Copy compiled query` (KQL, SPL) | Rule files and query files | Query ranges from the server's `documentSymbol` (String nodes, `detail` = language). Compiled text from `opentide/compiledKql` / `opentide/compiledSpl` |
| **Editor title actions:** Validate file, Show in graph, Preview deploy (rules), Open generated doc. Open generated doc opens the object's own page, found by the UUID in its Metadata table, and offers `generate docs` when there is none ([#39](https://github.com/opentidehq/vscode-extension/issues/39)) | Object files | CLI |
| **Breadcrumbs and outline** | Object files | Server `documentSymbol` (free) |
| **Deployment state** in the catalogue tooltip (`Deployed: …`) and a language status item for the active rule: `CrowdStrike ✓ prod · SentinelOne —`, each platform block in order with the tenants the state records, then any platform recorded without a block. `—` means none recorded: a platform without a vendor rule id (Sentinel, Defender, Splunk, Elastic, HarfangLab, Carbon Black) records no state, so it always shows `—`. The item's link previews the rule's deploy ([#38](https://github.com/opentidehq/vscode-extension/issues/38)) | Rule files | `info catalog` ([§15](#15-what-this-needs-from-opentide-and-language-server)), from `.opentide/states/deployment/` |
| **Placeholder navigation** | Files with `# opentide:placeholder` | [§7](#7-new-objects-templates-placeholders-snippets) |

---

## 6. Diagnostics

**Requirement 5:** errors, warnings and notes appear in VS Code exactly where and how often they should.

### Sources

| Collection | Producer | Covers | When |
|------------|----------|--------|------|
| `opentide` | The language server, pulled | Open files: objects, embedded queries, query files, configuration TOML | As you type |
| `opentide validate` | `validate` (and `--file`), through `opentide serve` | Every object file, open or not, and checks the server does not run: platform enablement, configuration-wide checks, `cve`, `sharing-config` | On save of an object or configuration file (`opentide.validate.onSave: file` by default; `workspace` or `off`); on "Validate workspace"; on activation (`opentide.validate.onStartup`, default on) |
| `opentide lint` | `lint` (and `--file`, O11), through `opentide serve` | Filenames, recommended metadata, placeholders, query style | On save of an object file (`opentide.lint.onSave: file` by default, when the active opentide has `lint --file`; or `off`); on "Lint workspace"; and with workspace validation when `opentide.lint.withValidate` is on |

### Rules

1. **Deduplicate on the validate side.** A validate or lint finding is dropped when the `opentide` collection has a diagnostic with the same file, `code` and start line, as `opentide tui` does. The extension owns these two collections, so this needs no language-client middleware, and #5's rule (no middleware on `publishDiagnostics`) holds.
2. **Stale is worse than missing.** Editing a file clears its `opentide validate` and `opentide lint` entries until the next run. The language server covers it meanwhile.
3. **Ranges:**
   - CLI positions are 1-based, in code points.
   - Convert them against the document text to VS Code's 0-based UTF-16 positions. This matters on lines with emoji and other astral characters.
   - A finding's range is (`line`, `column`)–(`end_line`, `end_column`). opentide reports `end_line` (O9); without one the range stays on `line`, and without an `end_column` it runs to the end of `end_line` (or is one character on a single line). A finding without a column covers its lines.
4. **Severity:**

   | opentide severity | VS Code severity |
   |-------------------|------------------|
   | `error` | Error |
   | `warning` | Warning |
   | `info` | Information |
   | `note` / hint | Hint |

   `--strict` changes the exit code, not the severities, so the extension never passes it.
5. **What each diagnostic carries:**
   - `source`: `opentide`, `opentide validate` or `opentide lint`;
   - `code`: `{ value, target }`, with the target `https://opentide.org/docs/cli/diagnostics/#<code>`;
   - the `Deprecated` tag for deprecation codes;
   - `relatedInformation` (for example, the other file of a `duplicate_id`).
6. **Quick fixes:**
   - Each `fix.edits[]` becomes a quick fix.
   - `safe: true` fixes are also offered together as "Fix all safe opentide problems in file / workspace".
   - Every diagnostic gets **"Explain <code>"**. It runs `opentide --json explain <code>` and opens the markdown in a preview beside the file. It works offline, from the bundled docs.
7. **Files that fail to load** (`yaml_parse`, `config_parse`) are errors at the line and column the CLI reports, never a silent gap in the catalogue.
8. **The code a problem is about, in colour:**
   - Every surface that shows a query or a piece of YAML colours it (`src/core/highlight/`, `ctx.highlight`): the hover of a problem with a correction, the problems of the Details view, explanation pages, the query panel and tenants' errors. The tokens come from the TextMate grammars the extension ships, so an excerpt has the colours of the file. A query inside YAML has its platform's language; Elastic's follows the rule's `type` and `language`.
   - VS Code takes a diagnostic's message as plain text, so the Problems panel and VS Code's own problem hover cannot colour it.
9. **Counts:**
   - The status item's tooltip shows the union of the three collections.
   - Notes (information and hints) of files that are not open stay out of the Problems panel (`opentide.diagnostics.notes`): they fail no check, and a repository can have hundreds.
   - The catalogue tree badges each object with `✗ n` / `! n`.
   - Notes are shown but not counted, as in the TUI.

### Done when

- [ ] A rule with a bad vocabulary value and a broken query shows two problems, not four, with the language server's live diagnostics and a validate run both active.
- [ ] Applying the `vocab_unknown` quick fix from validate's `fix` clears the problem on the next keystroke (live) and on the next save (validate).
- [ ] A finding after an emoji on the same line underlines the right characters.
- [ ] "Explain" works with networking disabled.

---

## 7. New objects: templates, placeholders, snippets

**Requirement 6.** `opentide new` is the only thing that creates an object. The extension makes it the fastest path to a valid file.

### Entry points

All of these run the same flow:

- the command palette: "opentide: New Detection Object…", "New Threat…", "New Objective…", "New Rule…";
- the `+` button on the Catalogue view;
- **File › New File…** (`contributes.menus["file/newFile"]`): Threat, Objective and Rule;
- the Explorer context menu on an object folder (prefills `--path`);
- the catalogue and graph context menus: on a threat, "New objective for this threat"; on an objective, "New rule for this objective";
- a code action in an objective file: "Create a rule for this objective".

### The flow

A multi-step quick input, with back navigation:

```text
New rule ─────────────────────────────────────────────── 1/4
 Name   Suspicious LSASS Access
        → objects/rules/suspicious-lsass-access.yaml

New rule ─────────────────────────────────────────────── 2/4
 Platforms
  [x] Microsoft Sentinel           enabled · deploy · validate · query
  [x] Splunk                       enabled · deploy · validate · query
  [ ] Elastic                      not enabled here: validate will warn
  …

New rule ─────────────────────────────────────────────── 3/4
 Objective (fills detection_model)
  Detect LSASS access              04149254 · T1003.001
  Detect DCSync                    9f0c… · T1003.006
  ＋ Create a new objective…
  ─ None for now

New rule ─────────────────────────────────────────────── 4/4
 Folder  objects/rules/  (default from paths.toml)   [Choose…]
```

1. **Collect.**
   - Objectives and threats come from the catalogue data, searchable by name, UUID prefix and technique.
   - "Create a new objective…" runs the objective flow inline and returns with its UUID, and the same holds for threats.
2. **Run** `opentide --json new rule --name … --platform … --objective … [--path …]`.
3. **Open.** Open the file and select the first placeholder. A notification says `4 placeholders to replace` and offers **Next placeholder**.
4. **Handle failures** by their `failure.code`:

   | Code | What the user sees |
   |------|--------------------|
   | `workspace_not_found` | "Set up this folder" opens the wizard |
   | `reference_not_found` | The picked object vanished: refresh and pick again |
   | `path_exists` | Offer "Open existing" or "Pick another name" |
   | `path_not_writable`, `template_missing` | The CLI's message, and "Regenerate templates" |

### Placeholders

`opentide new` ends every placeholder line with `# opentide:placeholder`. The file validates, but `lint --strict` fails until each is replaced.

- **Decorations:** a background tint and a gutter marker on placeholder lines, plus an overview-ruler mark.
- **Navigation:** "Next / Previous placeholder" (`opentide.placeholder.next`, `.previous`). The keybinding is active only when the file has placeholders (context key `opentide.hasPlaceholders`). It is not Tab, which belongs to indentation and inline suggestions.
- **Status:** `3 placeholders left` while the file is active.
- **Code action:** on a placeholder line whose value has been changed, "Mark as done" removes the marker. Markers are never removed automatically.

### Templates and snippets

- **Templates** live in the workspace (`.opentide/templates/`, written by `opentide generate templates`). When `doctor`'s `templates_fresh` check warns or fails with a `generate` fix (templates missing, or different from what this opentide writes), a notification offers "Regenerate Templates, Schemas and Snippets" (`opentide generate templates schemas snippets`), at most once per folder per session ([#42](https://github.com/opentidehq/vscode-extension/issues/42)). It reacts to the Health view's doctor run and starts no doctor of its own.
- **Snippets.** opentide writes `.vscode/model-templates.code-snippets` (`tide-threat`, `tide-objective`, `tide-rule`, `tide-<platform>`) with `scope: "yaml"`. **Under the extension, object files are `opentide-yaml`, so those snippets disappear.**
  - Fix in opentide: write `scope: "yaml,opentide-yaml"` ([§15](#15-what-this-needs-from-opentide-and-language-server)).
  - Until then, the extension offers the workspace's `tide-*` snippets in object files through a completion provider that reads that file. A snippet VS Code serves is one whose scope names the file's own language (`opentide-rule` in a rule), so one scoped to `opentide-yaml` alone is offered by the provider in a rule.
- **Add a platform block.** A code action on `configurations:` ("Add Splunk block…") inserts the platform's `tide-<platform>` snippet. Platforms the workspace has not enabled are marked.

### Done when

- [ ] From an empty workspace after setup, File › New File › opentide Rule creates a rule that `opentide validate` passes, opens it with the first placeholder selected, and "Next placeholder" visits every marked line.
- [ ] "New rule for this objective" from the catalogue prefills `--objective`.
- [ ] `tide-sentinel` completes in an `opentide-yaml` file.

---

## 8. Setup wizard and onboarding

**Requirement 3.** Five moments define the first hour:

1. **Install.** The status item shows that opentide runs, or the engine's editor features with **Install opentide** (`pip install opentide`).
2. **Set up.** An empty folder offers "Create a detection repository".
3. **Create.** The first rule, with placeholders to replace.
4. **Check.** Problems fill as you type, and "Validate" agrees.
5. **See.** The graph and the ATT&CK matrix show where the new rule sits.

### Triggers

- **The opentide sidebar's welcome view**, for a folder with no `.opentide/` and no `objects/`. It offers two choices:
  - **Create a detection repository here**: opens the wizard.
  - **Open an existing repository**: opens a folder.

  The Coverage, Platforms & Tenants and Health views offer the wizard too. In Restricted Mode every view
  says to trust the folder to set one up here, with Manage Workspace Trust, and none offers the wizard.

  A CoreTIDE layout (`Objects/`, `Configurations/` or `global.toml`) gets a plain statement that opentide
  does not support it, with a link to the 0.21.0 release notes: opentide 0.21.0 removed `migrate objects`,
  and there is no migration.
- **The palette:** "opentide: Set Up Repository…".
- **Step 2 of the walkthrough.**

### The wizard

A webview stepper. It is a form over `opentide setup` flags (D3), so it writes nothing itself.

```text
┌ Set up a detection repository ───────────────────────────────────────┐
│ ① Repository  ② Platforms  ③ CI  ④ Agents  ⑤ Extras  ⑥ Review        │
│                                                                      │
│  Platform                Checks    Deploys  Checks on    Runs        │
│                          offline            your tenant  queries     │
│  [x] Microsoft Sentinel  KQL         ✓         ✓           ✓         │
│  [x] Microsoft Defender  KQL         ✓         ✓           ✓         │
│  [ ] Splunk              SPL         ✓         ✓           ✓         │
│  [ ] CrowdStrike         CQL         ✓         —           ✓         │
│  …                                                                   │
│                                              [Back]  [Next]          │
└──────────────────────────────────────────────────────────────────────┘
```

| Step | Fields | Flags |
|------|--------|-------|
| ① Repository | Name (defaults to the folder; required), organisation, description. Offers `git init` when the folder is not a repository | `--name`, `--org`, `--description` |
| ② Platforms | Every platform, with what opentide does on it (from `opentide info`). At least one | `--platform` (repeatable) |
| ③ CI | GitHub Actions, GitLab, Azure Pipelines or later. Features: staging, inflight, promotion, sharing, explorer pages (GitHub only). Python version, default branch | `--ci`, `--staging`, `--inflight`, `--promotion`, `--sharing`, `--explorer-pages`, `--python-version`, `--default-branch` |
| ④ Agents | MCP for Cursor, Claude Code or generic hosts; skills for Claude Code, Cursor, Copilot or generic; the opentidehq/skills Agent Plugin. VS Code needs no MCP file because the extension provides the server ([§12](#12-agents)). A checkbox writes `.vscode/mcp.json` anyway, for teammates without the extension | `setup mcp --cursor --claude-code --generic [--vscode]`, `setup skills … [--plugin]` |
| ⑤ Extras | Pre-commit hooks, `.env.example` | `setup hooks`, `setup env` |
| ⑥ Review | The files each step will write, and the exact commands, with "Copy as script" | `setup --plan` ([§15](#15-what-this-needs-from-opentide-and-language-server)) |

The stepper numbers the steps it shows from 1, and marks each done, current, invalid (a visited step with a problem) or to do; each field shows its message once touched or once Next leaves its step. "Pick something to add" is about all the answers, so it shows at Review only. Review badges each file `new`, `merge`, `unchanged` or `remove`.

- **Apply** runs the commands in order with `--yes --json` and shows each `steps[]` entry as it completes, with a progress bar and each command's status. On failure it stops and shows that step's `failure` with its fix.
- **On success:** reveal the Catalogue, open the README beside the wizard, mark walkthrough step 2 done, and show a finish screen: **Open README**, **New Rule**, **Show Graph**, the Catalogue (or **Open the folder** when it is not in the window).
- **Existing workspace** (`.opentide/` present): the wizard opens on steps ②–⑤ to add platforms, CI or agents (`setup platforms`, `setup ci`, `setup mcp`, `setup skills`, `setup hooks`).
- **CoreTIDE layout:** not supported (opentide 0.21.0). The wizard says so before it opens, and sets up a new layout beside it only if asked to continue.

### Walkthrough

`contributes.walkthroughs`. Each step completes on the command it names.

1. **opentide is ready.** Nothing to install; what the editor does with an open object, and how to use an opentide of your own.
2. **Set up a detection repository.** Opens the wizard.
3. **Create your first detection.** Opens the New Rule flow.
4. **Validate it.** "Validate workspace", and how Problems and Explain work.
5. **See how it fits.** Opens the graph on the new rule and the ATT&CK matrix.
6. **Preview a deploy.** Runs a dry run into the Deploy Plan view.
7. **Bring your agent.** MCP is on; install the skills plugin.

---

## 9. The opentide sidebar

**Requirements 3 and 4.** An activity bar container, `opentide`, with six views. The Catalogue and Details share most of the height; Coverage, Platforms & Tenants and Health start closed and Activity hidden. A view that cannot say anything (no repository, no runtime, Restricted Mode) is not shown. In a multi-root window each view groups by folder.

```text
OPENTIDE
▾ CATALOGUE                          [+] [filter] [group] [⟳]
  ▾ ◆ Rules                                 8
      Suspicious LSASS Access               2
      LSASS dump via comsvcs
  ▸ ◎ Objectives                            11
  ▸ ⚠ Threats                               246
▾ DETAILS                                         [←] [→] [pin]
    ◆ Suspicious LSASS Access
  ▾ Problems 2
      ✗ unknown table DeviceProcesEvents
      ! the query returns 6 columns nothing uses
  ▾ Platforms 1
      Microsoft Sentinel                    production
  ▾ Implements 1 →
      ◎ Detect LSASS access
  ▾ Technique 1 →
      T1003.001                             LSASS Memory
▸ COVERAGE
▸ PLATFORMS & TENANTS
▸ HEALTH
```

| View | Content | Actions |
|------|---------|---------|
| **Catalogue** | Rules, objectives and threats, one group each, plus files that failed to load. A row with problems has their colour and count. Or by threat chain (threats → objectives → signals → rules, as in `opentide tui`, plus groups for objectives without a threat and rules without an objective), platform, status, technique or folder (every object under the directory of its file, relative to the workspace, so the object folders `paths.toml` names stay apart; [#41](https://github.com/opentidehq/vscode-extension/issues/41)) | Open; New…; Validate; Show in graph; Run query; Preview deploy; Copy UUID; Reveal in Explorer. The tree find widget filters by name, UUID or technique |
| **Details** (`opentide.sidebar.relations`) | The active editor's object (followed, debounced 150 ms; or pinned), then its problems (each hover has the line it is about, in colour), a rule's platforms with their status and where it is deployed, and its relations in groups: outgoing (`Implements 1 →`) before incoming (`← Implemented by 3`), each kind in `RELATION_ORDER` with the words, arrow and codicon of `RELATION_WORDS` (`src/core/catalog/relations.ts`). Rows are objects (type icon, name, workspace path; tooltip with platforms and counts both ways), signals, ATT&CK techniques (with their name) and log sources; a reference no object carries is a `missing` row with the warning icon | Click: open beside the followed editor's group (`preview`), at the `name:` line, a signal in its objective at the signal; Open to the Side; Show Details (retarget); Show in Graph; Copy UUID; Explain This Problem; Back and Forward; Pin and Unpin |
| **Coverage** | ATT&CK techniques named by any object: rule count, gaps (`0`) first, sub-techniques under their parent (a parent counts its sub-techniques' rules, as `info coverage` does) | Open the matrix; show the rules; "New objective for this technique" |
| **Platforms & tenants** | Every platform: enabled, `can_deploy`, `can_validate`, `can_query`; tenants per platform and their credential state from `doctor`'s `credentials` check | Enable a platform (`setup platforms`); open its TOML; **Set credential…**: SecretStorage, injected as the `$VAR` the TOML names (D3: never written to a file); Test connection (`doctor`) |
| **Health** | `opentide doctor` checks, pass/warn/fail/skip, each with its `fix` | Run the fix; re-run; "Copy report" (redacted) for bug reports |
| **Activity** | The last 50 commands the extension ran, with status, duration and the command line. The TUI's Results tab | Re-run (never a deploy or share; one that writes files or contacts a tenant asks first, in a modal); copy command; open output |

**Data:**
- The Catalogue, Coverage and search all come from **one** `info catalog` document per folder ([§15](#15-what-this-needs-from-opentide-and-language-server), O3), answered by `opentide serve` from its warm registry and cached in memory.
- **Refresh triggers:** activation; create, delete or rename under an object folder; save of an object or configuration file; after any command that writes. Refreshes are debounced by 1 s and run one at a time.
- **Until the first run returns,** the tree shows names from the server's `workspace/symbol`, so it is never empty for long.
- **Relations:** one `RelationIndex` per catalogue document (`relationIndexOf`, memoised on the document the store hands out), never per render; following the editor reads it and runs nothing. Without `info catalog`, the Details view asks the language server for `opentide/catalog` once per index version (`opentide/catalogChanged`), turns each object's reference fields into edges (`detection_model` implements, `objective.threats.<i>` covers, `threat.chaining.<i>.vector` chains, a signal's `parent`) and inverts them for the incoming side, and says that its source is the language server's index, which has no techniques or log sources. A server without the request (MethodNotFound: opentide 0.21.0 and earlier) gets one line, "Relations need a newer opentide", with Switch Runtime….
- **Editor entry points:** **opentide: Show Details** (`opentide.relations.show`; palette, editor title's … menu and context menu of Tide YAML; no default key) reveals the view on the active object without taking the focus. A CodeLens on the object's `name:` line sums up its object relations both ways in the same words (`Implements → Detect LSASS access · ← Implemented by 3 rules`) and shows the view; it needs `info catalog` and `opentide.relations.codeLens` turns it off. The language server's reference lens on `metadata.uuid` (`3 rules use this objective`) stays, and still peeks the references.
- **Icons:** one icon and theme colour per kind (`src/core/catalog/objectIcons.ts`: threat a kraken, red; objective a lighthouse, blue; rule a fish hook, green; signal `pulse` purple, technique `symbol-event` orange, log source `database` cyan), the graph's colours, in every surface: trees, Find Detection, hovers, CodeLens, the graph and the matrix. The first three are drawings of our own (`images/objects/<type>-{light,dark}.svg`), which the trees, Find Detection, the graph with its exports, the matrix, the Explorer and tabs show. Where VS Code takes no picture, as in a hover, the same drawing is a glyph of the extension's icon font (`$(opentide-threat)`, `$(opentide-objective)`, `$(opentide-rule)`; `contributes.icons`, `fonts/opentide.woff`), in the text's colour. `scripts/icon-font.py` makes the font from the drawings. They follow VS Code's icons: a 16-pixel outline, lightly filled, with no badge, disc or waves around it, one colour each, and three shapes that differ without their colours.
- **Refreshes:** a tree refreshes only the rows whose content or children changed (`onDidChangeTreeData` with those elements); a whole-tree refresh only when its top level changed.

---

## 10. Panels

**Requirement 4.** Each panel is a webview in the editor area:
- **Theming:** VS Code theme variables, including high-contrast themes.
- **Security:** a strict CSP (`default-src 'none'`, nonce scripts), no remote resources, and `localResourceRoots` limited to the bundled assets.
- **Messaging:** typed messages, validated on both sides. A webview never receives a secret, and all actions go through the extension host.
- **Components:** the panels kit of the extension's own, since Microsoft's webview UI toolkit was retired. Its components (`src/core/webview/kit/`) are vscode-free and DOM-free render functions, unit-tested in plain node; `webview/panels-kit/` builds them and holds the virtual table, the virtualised list, menus and hover cards. Cytoscape draws the graph.
  - *Tokens:* a 4/8 px spacing grid, radii and a type scale (`--ot-*` in `base.css`), every colour a `--vscode-*` theme variable; `kit.css` styles the components. Codicons ship in the extension (`@vscode/codicons`, `dist/webview/codicons/`), loaded under the page's CSP, never from a CDN.
  - *Components:* a toolbar (the object and its context on the left, actions on the right, sticky), buttons and icon toggles, a segmented control (a radio group, arrow keys), chips, badges and tags, a progress bar and skeleton rows while loading (always in the page, so nothing moves when data arrives), empty and error states with one primary action and **Show output**, callouts (info, warning, error), collapsible sections, stat cards, a stepper, menus and hover cards.
  - *Behaviour:* visible focus rings; the focus kept on re-render; `prefers-reduced-motion` and VS Code's own reduce-motion setting stop every animation; high-contrast themes get contrast borders and outlines where a fill would be the only signal.
- **Beside the object:** a panel about an object (query results, the matrix asked for a technique) opens in `ViewColumn.Beside` with `preserveFocus` when invoked from an editor, so the YAML stays in view; so do the compiled query, payload and setup file documents (in preview) and the Explain page (Markdown preview to the side). Each kind keeps one panel and retargets it to the next object; its title names the object ("Query · LSASS handle… · Sentinel"). A lock button pins a panel to its object: the next object opens a panel of its own, and an object already shown in a panel is revealed there. A file opened from a panel goes to the group beside the panel (the object's editor group when the panel is beside it).
- **Fast:** a state update patches the page (keyed updates; unchanged sections, their open state and the focus stay); lists longer than 200 rows are virtualised; the virtual table keeps a pool of row elements and only changes their text; sorting and filtering 10,000 rows each take less than a frame (16 ms, `test/unit/webview/table.test.ts`).

### 10.1 Graph: how detections connect

```text
┌ opentide graph ── Focus: Suspicious LSASS Access ── depth 2 ── [⚙ filters] [⤓] ┐
│                                                                                │
│   ⚠ Credential Dumping ──covers──▶ ◎ Detect LSASS access ──implemented by──▶ ◆ Suspicious LSASS Access
│          │                                │                                    ◆ LSASS dump via comsvcs
│     precedes                         T1003.001                                  │
│          ▼                                                                   uses log source
│   ⚠ Lateral Movement                                                       ▣ DeviceProcessEvents
│                                                                                │
│  ● threat ● objective ● signal ● rule ● technique ● log source   ✗ has errors │
└────────────────────────────────────────────────────────────────────────────────┘
```

- **Nodes:**
  - always: threat, objective, signal and rule;
  - optional: ATT&CK technique, actor, log source (`visibility.toml`) and platform.
- **Edges:**

  | Edge | From |
  |------|------|
  | objective → threat (covers) | `objective.threats` |
  | rule → objective or signal (implements) | `rule.detection_model` |
  | signal → parent signal | `signals[].parent` |
  | threat → threat (`chaining` relation, e.g. *precedes*) | `threat.chaining` |
  | → technique | `mitre_attack` / `techniques` |
  | signal → log source | `signals[].data.logsources` |

  These come from opentide's existing `CoverageGraph` and chaining network (`documentation/catalog.py`), not from client-side YAML parsing.
- **Modes:**
  - **Focus** (default with an object open): follows the active editor, depth 1–3.
  - **Overview:** everything, one card per ATT&CK tactic in the order of the kill chain (`board.ts`), with how many of its threats a rule covers; a threat with no rule stands out. An object sits under the tactic of its first technique, an objective or a rule under its threat's. **Arrange** switches to the layered layout, "By links".
  - **Chains:** threats and their chaining only; above 40 nodes on the same cards.
- **Layout:** layered left to right, threat → objective → rule (Cytoscape.js and dagre, both MIT). A graph that would be shrunk to nothing is laid out the way that fits the panel best (`fittedLayout`). Techniques, log sources and platforms go in one column per kind to the right, each beside the mean of what references it: laid out by dagre, their many edges made a 1,000-node overview take minutes. Above 600 laid-out nodes dagre ranks with `longest-path`; above 1,500 dagre is skipped (its ordering took 10–17 s on the webview's thread at 5,000 objects) for a linear layering of its own: longest-path ranks and one barycentre sweep. Positions stay stable across refreshes, so the graph does not jump while you work.
- **Beside the object:** Show in Graph (a Tide YAML editor's title bar and context menu, the explorer, the sidebar, Find Detection, a CodeLens: a file, `{uuid}` or a UUID) opens the one graph panel in `ViewColumn.Beside` with `preserveFocus`, or retargets it, in Focus on the object; an open panel stays in its group unless that is the editor's. Files open in the editor's group, never over the graph. The graph follows the active editor (debounced 150 ms; following the node already selected only centres it); an object that was asked for stays until another editor is active; the line under the toolbar names the object, with the pin beside it. `opentide.graph.open`, `.reveal` and `.showInGraph` return `{open, viewColumn, following, target}`; `.reveal` without a UUID shows the panel as it is.
- **In and out:** selecting (or hovering) a node gives its outgoing edges and their targets one theme colour (`charts.orange`, "→ out"), its incoming edges and sources another (`charts.blue`, "← in"), with arrowheads and their relation words, and dims the rest. Edge labels and every list use `src/core/catalog/relations.ts` (`relationWords`, read from the source; a chain by its relation), plus "Attributed to" and "On platform" for the two edges only the graph draws. Node glyphs and colours are the sidebar's (`objectIcons.ts`).
- **Details pane** (right, or under the graph below 640 px; resizable, collapsible): the node's kind, name, path, UUID, platforms and statuses and problems, then "Links to" and "Linked from" groups headed `relationLabel(kind, direction, count, relation)` ("Implements 1 →", "← Implemented by 3"), each related node a link: a click selects and centres it (adding it to the view beside a drawn neighbour when the filters allow), a double-click or Enter opens its file beside at its line. Open file, Focus here, Show Details (`opentide.relations.show {uuid, folder}`, also in the node's menu, when the window has it), Copy UUID.
- **Interaction:**
  - a click selects a node (details, emphasis and history follow; nothing is laid out again), a double-click opens the object at its `name:` line;
  - Back and Forward (beside the object's name, Alt+←/→) through the selection; "+" and "−" beside the selected node (or the keys) add its hidden neighbours, placed in a column beside it with a short settle (none under `prefers-reduced-motion`), or remove the neighbours that link to nothing else drawn. The buttons show only when one of them would do something; on the cards by tactic there are none, and the keys zoom;
  - on the canvas, the arrow keys move to the neighbour that way (else the nearest node), Enter opens, Escape clears the selection, `/` searches, 0 fits; Enter in the search box selects and centres the next match;
  - hover shows name, kind, in/out counts, UUID, status, techniques and problems;
  - the context menu has the same actions as the catalogue (New rule for this objective, Validate, Run query, Preview deploy), plus expand and collapse;
  - filter by node kind (techniques, actors, log sources and platforms are kinds), platform, status and "has problems", in one Filters menu with a count.
- **Problems on the graph:** nodes with errors carry the error colour, and dangling references (`invalid_ref`) draw as dashed edges to a "missing" node.
- **Export:** SVG, PNG and Mermaid (the same syntax opentide's generated docs use).
- **Scale:** the overview handles 5,000 nodes. Above 1,000 nodes the graph opens in Focus and offers the overview. Above 1,500 drawn nodes the canvas pans and zooms a texture without edges (`textureOnViewport`, `hideEdgesOnViewport`), at pixel ratio 1, with no motion blur, and hides labels too small to read. Selection and hover change Cytoscape classes only, by difference (`emphasis.ts`): a hover costs the neighbourhoods involved; above 1,200 drawn elements a hover colours without dimming and a selection dims the rest 800 elements a frame. The host keeps what it sent each webview and posts a catalogue change as a patch of the nodes and edges that changed (`diff.ts`); a webview that lost track asks for the whole model (`resync`), once per desync. The host keeps the sent model's items as JSON, so a change stringifies only the new model. In the webview a patch is still O(n): applying it walks the model's arrays (under 1 ms at 5,000 objects, 6,800 nodes and 13,900 edges), and the relation indexes are rebuilt from the patched model (about 15 ms), before the view is computed again; no layout runs unless more than 80 nodes join. Budgets, checked in `test/unit/graph/perf.test.ts` at 2,000 and 5,000 objects: under 16 ms per hover or selection, under 1.5 s for the first layout by links.
- **Accessibility:** a "View as list" toggle shows the same nodes as a navigable tree, structured as the details pane is (kind, node, Outgoing and Incoming groups, related nodes), for keyboard and screen-reader users. Shift+F10 or the menu key opens a node's menu (every action a right-click offers) from the list, and on the canvas for the selected node; Escape returns the focus to where the menu opened.

### 10.2 ATT&CK matrix

- **Layout:** tactics as columns and techniques as cells, one line each, shaded by the number of rules, which the cell also says (a gap has neither shade nor number, so not colour alone). The title is the answer: "13 of 230 techniques covered by 8 rules". Sub-techniques expand in place. The view menu hides tactics or techniques with nothing and shows the technique ids.
- **Layers:** rules only; rules plus objectives without rules ("planned"); threats with no objective ("unaddressed"). These match the Navigator layer opentide exports.
- **Filters:** platform, status (exclude `INERT`), tenant.
- **Clicks:** a cell's hover card names the technique, its rule count and top rules; a click lists its rules and objectives in the side panel, which is there only then (Escape closes it), and a rule opens beside the matrix. "New objective for this technique" starts the flow with the technique prefilled.
- **Scrolling:** the grid scrolls in both directions inside its own area under sticky tactic headers; the arrow keys, PageUp/PageDown and Home/End move the focus and keep it in view. The filters sit in one bar, and the colour scale has a legend.
- **Export:** "Export Navigator layer" runs `opentide generate exports navigator` and reveals the file.

### 10.3 Search

Three levels, from fastest to richest:

1. **Go to detection** (`Ctrl+T`, workspace symbols) comes free from the server: names, UUIDs and families.
2. **Quick search** ("opentide: Find Detection…", `Ctrl+Shift+Alt+F`, `Cmd+Shift+Alt+F` on macOS; `Ctrl+Alt+D` was taken by macOS's Dock and Xfce's Show Desktop): a quick pick over the catalogue data. Query syntax: free text, plus `type:rule`, `platform:sentinel`, `status:release`, `technique:T1003`, `tactic:credential-access`, `actor:APT29`, `tlp:amber`, `author:me`, `has:errors`, `has:placeholders`, `unreviewed:>90d`.
3. **Search panel** ([#37](https://github.com/opentidehq/vscode-extension/issues/37)): the **Search** view in the opentide sidebar (a native tree, `opentide.search.panel`; **opentide: Show Search Panel**, or **Open in the Search panel** in Find Detection). The same query, typed in an input box with the results following as you type, with facets and counts (type, platform, status, technique: choosing a value adds its filter, choosing it again takes it out), and the results grouped by type, each with its techniques, platforms, status and problems (at most 500 per type are listed).
   - Select many results (or a type's group, or nothing: all of them), then act on them: **Validate** (each file through the diagnostics feature, so the findings land in Problems; more than 50 files asks first), **Show in Graph** (`opentide.graph.open` with their UUIDs) and **Preview Deploy** (the rules, `opentide.deployPlan.open` with their UUIDs). The graph and the deploy plan show one folder: the one most of the results are in; what was left out is said.
   - Saved searches are kept per workspace (`workspaceState`, at most 50), under **Saved Searches** in the view; the view also keeps its last query.

The search runs client-side on the cached catalogue (an in-memory index), so results appear as you type. `rules unreviewed` feeds `unreviewed:`, run once the window has stopped changing for 400 ms (typing `>180d` runs no `1d` or `18d`).

### 10.4 Query results

Opened by a query lens, "Run query" in the catalogue or palette, or a `.kql` / `.spl` / … file.

```text
┌ Query results ── Suspicious LSASS Access ── sentinel ── last 24h ─────── [⟳] [⤓ CSV] [⤓ JSONL] ┐
│ Tenants: [prod ✓ 120 rows 1.8s] [dev ✗ 403 Forbidden]                                         │
│ ┌───────────────────────┬────────────┬─────────────────────┬──────────────────────────┐       │
│ │ TimeGenerated  ▾      │ DeviceName │ InitiatingProcess…  │ FileName                 │       │
│ ├───────────────────────┼────────────┼─────────────────────┼──────────────────────────┤       │
│ │ 2026-11-03 09:12:44   │ ws-0142    │ rundll32.exe        │ comsvcs.dll              │       │
│ …                                                                                             │
│ Showing 100 of 120 · truncated at --limit 100 · [Show up to 1000]                             │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Before running:**
  - Pick the tenant(s). Several tenants with none named is the CLI's exit-2 case, so the picker uses its `choices`.
  - Pick the window (`--since`, or `--from`/`--to`) and the limit.
  - The run button shows a globe icon and names the tenants it will contact.
  - A rule with unsaved edits asks first: the CLI reads the saved file, so the choice is Save and Run, Run Saved Version, or nothing. **Validate live** (`validate query --live --file`) asks the same.
- **Running** `opentide --json query --rule <uuid> | --file <rule> | <text>`. Rows arrive at the end, so the panel shows progress per tenant and a Cancel button ([§4](#4-the-runtime-resolution-processes-status)).
- **Results:**
  - a toolbar with the rule or file, chips for the platform, window, limit and the tenants contacted (globe), the running time and what it waits for beside **Cancel**, and copy and export in one **Export** menu;
  - one tab per tenant, with its row count;
  - typed columns, sortable, filterable (in all columns or one) and resizable (drag, double-click to fit, Alt+←/→), with a virtual table (up to the CLI's 5,000-row limit) and a cell menu (Shift+F10);
  - copy a cell, a row or the table as Markdown;
  - export CSV or JSONL (in CSV, and in Copy as CSV, a cell starting with `=`, `+`, `-`, `@`, tab or CR gets a leading `'` so a spreadsheet does not evaluate it; plain numbers are left alone; `opentide query --format csv` does not do this);
  - `sent` (the query as sent) and `vendor_query_id` in a details drawer;
  - failures show `error` and `detail`, and one next action: a tenant whose credentials are unset or refused offers **Set Credential…** (SecretStorage), an unreachable one **Run Again**, a platform without tenants **Configure tenants…**, no runtime **Switch Runtime…**;
  - partial and truncated results are labelled.
- **Privacy:** results can hold personal data. They live in memory only, are dropped when the panel closes (unless `opentide.query.retainResults`, default off, keeps the last results for the window), and are written to disk only by an explicit export.
- **Platforms:** Sysdig has no query runner, so it gets no button. Elastic `kuery` runs as a rule preview, which writes preview alerts. The button says so (AGENTS.md: the one write).

### 10.5 Deploy plan (dry run)

A native tree view, "opentide Deploy Plan", in the panel area beside Problems (D4). It appears at the first preview.

- **Opened by:** "Preview Deploy" from a rule, the catalogue, the palette or the walkthrough. The command runs the dry run and brings the view forward. The view holds one plan at a time: the next preview replaces it.
- **Choices** (the view's "Deploy Plan Options…", three pickers): which rules (**changed rules**, the CLI's default from the git diff, **all** with `--all`, or the rules picked, `--uuid`/`--file`), the strategies (`PREVIEW`, `RELEASE`) and one platform or all. The last choice is remembered per workspace.
- **Runs** `opentide --json deploy --dry-run --strategy … [--all] [--platform …]`. No credentials are needed.
- **Unsaved rules:** a preview of rule files with unsaved edits asks first to save them or to preview the saved versions.
- **Shows:**
  - **Tree:** platform → tenant → change. Each platform and tenant shows its counts in the description (`+2 ~3 −1`: creates, updates and upserts, deletes and disables; `!1` for a rule that did not compile). Each change has the icon of its action (`create`, `update`, `upsert`, `disable`, `delete`; an error for a rule that did not compile) and its action, in words, and status as the description. Platforms have their names. Tenants sort by name, changes by action then name. VS Code's tree virtualises long plans.
  - **Badge and message:** the view's badge is the number of changes; its message is one line: "Dry run of all rules (PREVIEW), nothing was deployed: 3 to create or update, 1 not sent."
  - **Not sent:** a group with each rule the plan leaves out and the reason: the strategy that deploys its status (`skipped`), or that no tenant takes it (`unrouted`). A click opens the rule.
  - **Nothing to deploy:** says why, and offers **Plan All Rules** and **Choose What to Plan…**.
  - **Not matched:** a group with the `--uuid`/`--file` values that matched no rule.
  - **Missing tenants:** a row in the platform, with **Open Platform Configuration**.
  - **Diagnostics:** also added to Problems, under `opentide deploy`.
- **A change opens in the diff editor** between two read-only `opentide-payload:` documents, what is deployed and what the plan would send, when the plan carries what is deployed; otherwise the request opens alone (opentide 0.21's plans carry no deployed state). Search, folding and copy are the editor's. The context menu also has Open Rule, Copy Request and "Run the Dry Run Again".
- **Toolbar:** refresh (cancel while it runs) and filter (a picker: all, one platform, or one tenant of it); the overflow menu has the options and the copy commands.
- **Commands:** "Copy Dry-Run Command", "Copy Deploy Command" and "Copy Deploy as a CI Step": a GitHub Actions step whose `env` names every credential variable of the tenants the plan deploys to (from `info`'s tenants, set in the editor or not), plus any the plan's warnings name. No "Deploy" button (D6).
- **Not expressible natively:** the summary cards of the earlier webview (the message line and the badge carry the totals), the commands section with the command line shown (the copy commands replace it), and several plans open at once with a lock (one view, one plan).

---

## 11. Every CLI command has a home

**Requirement 3:** all of opentide's functionality is reachable. Two mechanisms guarantee it.

### Bespoke surfaces

| CLI | Surface |
|-----|---------|
| `setup` (all subcommands) | Wizard (§8); Platforms view; palette |
| `new threat \| objective \| rule` | New object flow (§7) |
| `validate`, `validate --file`, `validate --fix`, `validate --fix --dry-run` | Problems (§6); "Validate file / workspace"; "Fix all safe problems" shows the `--fix --dry-run` diff first, then applies |
| `validate query` (offline, `--live`, `--changed`) | Query lens "Validate on tenant"; tasks; palette "Validate changed queries on tenants" (`validate query --changed --live --platform <one>`: the rules changed in the last commit, or in CI the pull request or push, never uncommitted edits; `--live` checks one platform's tenants) |
| `lint`, `lint --fix` | Problems; "Fix filenames" shows the renames first (from `lint`'s `filename_mismatch` findings), then `lint --fix --file` renames the ones kept |
| `info`, `info coverage`, `info vocab` | Catalogue, Coverage, Platforms; "Show vocabulary…" opens a vocabulary as a read-only document |
| `query` | Query results panel (§10.4) |
| `deploy --dry-run` | Deploy Plan view (§10.5) |
| `generate` and its phases; `generate docs`, `exports`, `explorer`, `extract` | Palette "Generate…" with the phases as a multi-pick; "Open generated docs" (Markdown preview); `extract` is marked as contacting tenants |
| `rules unreviewed` | Search `unreviewed:`; Catalogue badge; palette "Show unreviewed rules" |
| `share preview`, `share status`, `share targets` | Palette and Catalogue context menu (TLP-aware) |
| `doctor` | Health view |
| `explain` | "Explain" on every diagnostic; palette "Explain a code…" |
| `lsp start`, `mcp start` | The extension's own processes (§4, §12) |
| `tui` | "Open opentide TUI in terminal" |
| `commands` | The generic runner, below |

### The generic runner, for everything else and everything new

"opentide: Run Command…" builds its menus from `opentide --json commands` for the active runtime:

1. Pick a command. The list shows each command's summary.
2. Fill required options. Choices come from the schema; paths from a file picker; UUIDs from the catalogue.
3. Optionally, "Add options…" adds more flags.
4. Choose where to run: **in the background** (`--json`, with the result shown as a document and in Activity) or **in a terminal** (human output, colours, prompts).

**Every command is classified in this repository:**

| Class | Behaviour |
|-------|-----------|
| `read-only` | Runs as picked |
| `writes-workspace` | Runs as picked; the files it wrote are listed afterwards |
| `contacts-tenant` | Globe icon; names the tenants first |
| `deploys` or `shares` | Modal confirmation naming platform, tenants and rule count (D6) |

A test runs `opentide --json commands` for the pinned opentide and **fails when a command is not classified**. A new opentide command can therefore never appear in the UI unclassified, and the runner covers it on the day it ships.

### Tasks, terminal and keybindings

- **Tasks:** a task provider (`type: "opentide"`, `command`, `args`) for validate, lint, generate, dry-run deploy and query, for `tasks.json`, keybindings and pre-launch chains.
  - The `$opentide` problem matcher reads the human code frames (`error[code]: message` / `╭─▶ path:line:column`), so a task run in the terminal also fills Problems. Its owner (`opentide-task`) and source (`opentide task`) are its own: VS Code clears a matcher owner's markers when its task starts, so sharing the language server's `opentide` would wipe the server's problems.
  - A task, and a command run in the terminal, gets the environment of a background run: `OPENTIDE_REPO_ROOT`, VS Code's `http.proxy` as `OPENTIDE_PROXY`, and credentials only when it contacts a tenant.
- **Terminal `PATH`:** when the active runtime runs as `python -m opentide` and no `opentide` is on `PATH`, the integrated terminal gets an `opentide` launcher that runs it prepended (`environmentVariableCollection`, `opentide.terminal.addToPath`, default on). `opentide …` then works in the terminal for people and for terminal agents.
- **Terminal links:** object UUIDs open the object, and `error[<code>]` opens Explain.

---

## 12. Agents

Revises #6.

- **MCP server provider:**
  - Registered with `vscode.lm.registerMcpServerDefinitionProvider` when the API exists and the runtime resolved: `McpStdioServerDefinition("opentide", <runtime>, ["mcp", "start"], { OPENTIDE_REPO_ROOT })`.
  - With `opentide.runtime` set to `installed` and an installed opentide resolving (`python -m opentide` included), every VS Code agent gets opentide's tools from its own `mcp start`, with no `.vscode/mcp.json`.
  - **With the bundled opentide (`opentide.runtime`: bundled, the default), through the bundled bridge.** The stdio definition's command is the editor's own binary (`process.execPath`, with `ELECTRON_RUN_AS_NODE=1`, which `vscode.d.ts` sanctions for Node-based servers) running `dist/mcp-wasi.js`, which runs the WASI module's `mcp start` and makes its tenant requests ([CONTRACTS.md](CONTRACTS.md#the-mcp-bridge)). One complete definition (command, args, env, cwd): no `resolveMcpServerDefinition`, no `${input:}` or command variables, and `provideMcpServerDefinitions` never prompts, since a definition forwarded to the Copilot harness rejects those. Tenant tools (`deploy_rule` without `dry_run`, live validate, query) work through the bridge, which uses `@opentide/wasi-host`'s `McpFetchBridge` to answer the `opentide/fetch` the module writes on `mcp start` (opentide's `OPENTIDE_FETCH=stdio`, opentide#1742: the module of rc.3); the offline tools (search, validate, lint, new, the catalogue, a query's check, a deploy's dry run) work without it. The bridge starts the module at the first tool call, not with the window, once it has run for this module and folder ([CONTRACTS.md](CONTRACTS.md#the-mcp-bridge)): VS Code starts the server with the window and `resolveMcpServerDefinition` runs only when it does, so the laziness is in the bridge, not in the provider. [AGENT-INTEGRATION.md](AGENT-INTEGRATION.md) has the per-editor matrix.
  - The label `opentide` deduplicates against workspace MCP files. VS Code (1.145) groups the servers of all its MCP collections by label, without case, and with `chat.mcp.collisionBehavior` at its default (`disable`) keeps only the one from the collection with the lowest order enabled: `.vscode/mcp.json` (0), then the root `.mcp.json` and `.cursor/mcp.json` (1), a `.code-workspace` (100), extension providers (300).
  - The workspace MCP files read are those VS Code reads in each folder: `.vscode/mcp.json`; the root `.mcp.json` (`mcpServers`, or the map itself), which VS Code reads whenever MCP is on and which `opentide setup mcp --claude-code` and the setup wizard write; and `.cursor/mcp.json` only when `chat.mcp.discovery.enabled` turns on `cursor-workspace` (strict JSON there, as VS Code reads it). All are watched. The `mcp.servers` of a `.code-workspace` (100) and of the user's mcp.json (200) also come before the extension, and count the same way.
  - The setting `opentide.mcp.provide` takes `auto`, `always` or `never`. `auto` provides nothing when the workspace entry VS Code keeps defines `opentide` with a command VS Code can start (an absolute path that exists, a name on `PATH`, or, in `.vscode/mcp.json`, one with `${…}` variables VS Code resolves). In the root `.mcp.json` VS Code only expands `${VAR}` and `${VAR:-default}` from its own environment, leaving an unset one as written, and in `.cursor/mcp.json` nothing: the extension checks the command as VS Code will spawn it, so `${CLAUDE_PROJECT_DIR}/.venv/bin/opentide` there does not count when that variable is not set.
  - Several entries can share the lowest order (`.mcp.json` and `.cursor/mcp.json`, or two folders' `.mcp.json`), and VS Code then keeps the one registered first, which changes when a file is created during the session. `auto` defers only when all of them can start.
  - When that entry's command is not found (or that of any entry sharing its order), such as `setup mcp`'s `opentide` for a user who runs `python -m opentide`, the extension provides its server as `opentide (VS Code)`, a label VS Code does not group with `opentide`, so it is not disabled in favour of the file's, and says why once in the output.
  - Off in Restricted Mode.
  - The server's tools are opentide's, unfiltered: `deploy_rule` with `dry_run: false` deploys for real when an agent calls it so (D6).
- **Cursor** has an extension API (`vscode.cursor.mcp.registerServer`, <https://cursor.com/docs/context/mcp-extension-api>), detected at run time: the same stdio command is registered with it (`unregisterServer` when it no longer applies or the extension deactivates), and nothing is written to `~/.cursor/mcp.json`. Language-model tools are not supported in Cursor. Known Cursor bug: an extension-registered stdio server can show "0 tools" until it is toggled off and on in Cursor's MCP settings.
- **Editors whose agent reads a file** (Kiro, Devin Desktop, formerly Windsurf, Windsurf): **decided by the host, not by API presence** ([#84](https://github.com/opentidehq/vscode-extension/issues/84)). Kiro's Code OSS core has `vscode.lm.registerMcpServerDefinitionProvider`, but its agent (`kiro.kiro-agent`) never consumes it: it reads `~/.kiro/settings/mcp.json` and `<workspace>/.kiro/settings/mcp.json`, so a server registered through the API reaches nothing. When `vscode.env.appName` or `uriScheme` names one of these editors, the extension, with the user's consent, writes an `opentide` entry into the editor's **user-level** MCP file, whether or not the host has the provider API; where it has it, the provider is registered too (harmless where the agent ignores it). The files (`mcpServers`): Kiro `~/.kiro/settings/mcp.json`; Devin Desktop `~/.config/devin/mcp_config.json` (`%APPDATA%\devin\mcp_config.json` on Windows); Windsurf `~/.codeium/windsurf/mcp_config.json`. The entry is the bridge (or the native runtime) by absolute path, because a committed config with `command: opentide` fails for teammates without opentide on `PATH`.
  - **Consent and ownership.** `opentide.agents.writeEditorConfig` (`ask`, the default, `always`, `never`; a machine setting a workspace cannot set) decides. `ask` shows one notification (Add, Not now, Never), which says that the entry is the same for every folder, so the server works on the detection repository in the folder the editor starts it in and finds none when started anywhere else ([#86](https://github.com/opentidehq/vscode-extension/issues/86)); the command **Add opentide to This Editor's MCP Settings** and the wizard and walkthrough step do the same on request, and **Remove opentide from This Editor's MCP Settings** takes it away. The entry carries `OPENTIDE_VSCODE_EXTENSION=<the extension's id>` (`context.extension.id`: `opentidehq.opentide` from Open VSX, `opentide.opentide-vscode` from the Marketplace) in its `env`: **only an entry with that marker is ever rewritten or removed**, when the command or the extension's version changed (the bridge's path contains the version). A server the user wrote under the name `opentide`, every other server and every other key are left as they are; a file with comments or that is not JSON is left unchanged and the user is told.
  - The host, whether it has the provider API, and the mechanisms chosen are logged at activation (`vscode.env.appName`, `uriScheme`): for a known editor both the file and the provider where the API exists. Whether the other editors' agents consume the provider is not known (Kiro's does not): Devin Desktop and Windsurf get the file by name, as Kiro does.
  - The project file (`opentide setup mcp`) is still offered for teams that install opentide.
- **Skills and instructions** (VS Code's agent customization contribution points, [documented](https://code.visualstudio.com/api/references/contribution-points)):
  - **`contributes.chatSkills`:** the opentide skills of [opentidehq/skills](https://github.com/opentidehq/skills) (EUPL-1.2), one entry per skill, `./skills/<name>/SKILL.md`. They are pinned in `pins.json` `skills` (a commit and a digest of its content), copied into `skills/` and listed in `contrib/skills.json` by `npm run skills`, checked in CI (`skills:check`) and by the smoke test (every contributed file is in the package). The folder name must be the skill's `name`; the script refuses one that is not, since VS Code skips such a skill silently. About 1 MiB installed, 0.4 MiB in the package.
  - **`contributes.chatInstructions`:** `instructions/opentide.instructions.md`, the short always-on guidance: use the opentide MCP tools, validate before deploying, never deploy with `dry_run: false` (or run a live query) unless asked.
  - **No `chatPromptFiles`:** VS Code's docs say prompt files run only in Local harness sessions, which are to be removed in February 2027, and recommend skills instead; the `opentide-rule` skill covers writing a detection rule.
  - **Not loaded twice beside the Agent Plugin (#6).** Each skill's `when` is `!opentide.skillsFromPlugin`. The extension sets that context key when it activates, in every window (`onStartupFinished`; a window with no opentide content starts no runtime, [ARCHITECTURE](ARCHITECTURE.md#activation)), from what VS Code documents: `chat.plugins.enabled` (off by default) on, a folder under `~/.copilot/installed-plugins/` or in `chat.pluginLocations` whose `plugin.json` is the `opentide` plugin of `opentidehq/skills`, and the plugin not switched off in `chat.plugins.enabledPlugins`. VS Code documents no API to ask, so this is a heuristic: when it cannot tell, the skills are contributed (a duplicate rather than none), and `opentide.agents.embeddedSkills` (`auto`, `always`, `never`) overrides it. The choice is logged. Before the extension has activated both would load; `onStartupFinished` makes that the first moments of a window only.
  - **Older VS Code and forks** ignore contribution points they do not know (tested on the `engines.vscode` floor, 1.91, and on stable); VS Code's docs give no minimum version for these, so `engines.vscode` is unchanged. Kiro and Cursor do not read them: Kiro takes the skills as a Power, Cursor as a plugin ([AGENT-INTEGRATION.md](AGENT-INTEGRATION.md#skills-and-instructions)).
  - **Restricted Mode:** the contributions are static files of the extension, not workspace content, and VS Code's docs say nothing about how it treats them in an untrusted workspace, so the extension does nothing different there; its own setting is machine-scoped and the plugin check reads user settings only.
  - The wizard and the walkthrough still recommend the Agent Plugin for editors that read plugins.
- **Language-model tools**, for live editor state only, with names prefixed `opentide_`:
  - `opentide_open_file_diagnostics`: the merged collections for a file;
  - `opentide_active_object`: the object, its UUID and its graph neighbourhood.

  Catalogue, validation and deployment stay on MCP. There is no chat participant.

---

## 13. Trust, remote and web

Revises #8 and #10.

- **Restricted Mode:**
  - Only the engine (WASM) runs, in a worker thread: no process starts, and the WASI module does not run either: Restricted Mode runs no opentide.
  - No workspace interpreter, no uv, no `opentide.path`, no CLI commands, tasks, panels or MCP.
  - A Restricted Mode test asserts nothing is spawned.
  - The views show "Trust this folder to load the catalogue".
  - `onDidGrantWorkspaceTrust` restarts on the best tier.
  - `restrictedConfigurations` lists `opentide.path`, `opentide.interpreter`, `opentide.uv.*`, `opentide.mcp.provide`, `opentide.envFile` and `opentide.terminal.addToPath`.
- **Remote:**
  - `extensionKind: ["workspace"]`.
  - The package installs on the remote: SSH, WSL, Dev Containers (Alpine included) and Codespaces, and runs the opentide installed there.
- **Settings scopes:**
  - `opentide.path` and `opentide.interpreter` are `machine-overridable` and not synced.
  - Credentials live in SecretStorage, per workspace, and are never synced.
- **Optional `.env` file:** `opentide.envFile` (trusted only, default none) loads `$VAR`s for tenant credentials, because opentide reads only the process environment.
- **Telemetry:** none.
- **Web** (vscode.dev, github.dev, VS Code for the Web, and desktop virtual workspaces such as Remote Repositories):
  - The universal package's `browser` entry runs the engine (WASM), the tier-5 runtime of the desktop ([§4](#4-the-runtime-resolution-processes-status)), in a Web Worker (`dist/web/engine-worker.js`) with `vscode-languageclient/browser`. It is the real `opentide-lsp` server, so the browser gets what the desktop engine gives: diagnostics, hover, completion, semantic tokens, quick fixes, definitions, references, outline, inlay hints, links and lenses. The document selector matches by language and by file pattern with no scheme (`vscode-vfs:` and other virtual URIs, language-server#197). The wasip1 build and `ms-vscode.wasm-wasi-core` are not needed.
  - The workspace is read through VS Code's file system (`findFiles`, else `readDirectory` where the file system has no search provider) and given to the engine as on the desktop; a paths.toml object folder's YAML gets `opentide-yaml` on open.
  - The Catalogue and Relations views and Find Detection come from `opentide/catalog` (L4), on the desktop's view and command ids. Coverage, Platforms, Health, the graph, the matrix and every command that runs opentide need Python ([D2](#d2-almost-every-action-runs-opentide-in-python-so-one-warm-process-serves-them)): each says so, with **Open in VS Code Desktop** where the window can continue there. The status items read `opentide engine (WASM): editor features only`.

---

## 14. Quality bar

### Performance budgets

The targets the design is held to. CI checks three of them: the quick search keystroke (50 ms at 5,000 objects, `test/unit/search/match.test.ts`), the Catalogue-mode graph layout at scale (`test/unit/graph/layout.test.ts`, seconds rather than minutes) and activation (`test/integration/activation.test.ts`, which prints where `activate`'s time goes on every run). The 300 ms is for a real VS Code on a developer machine with the shipped, minified bundle; CI runs the unminified one on shared VMs, so the test holds Linux and macOS to 300 ms (observed 18–126 ms) and allows Windows 750 ms (observed 50–569 ms, from run to run on the same code). Where Node has a per-thread CPU clock, those budgets judge `activate`'s CPU time on the extension host's thread, and its wall time only has to stay under 2 s. A shared runner can deschedule the host for hundreds of milliseconds inside code that makes no blocking call; a process start or a synchronous read of the workspace costs seconds. Without the clock (VS Code 1.91), wall time is judged against the budget. Measuring the rest in CI on a 500-object fixture is open work.

| Moment | Budget |
|--------|-------:|
| Activation, until commands and views are registered (no process start on the critical path) | < 300 ms |
| First diagnostics after opening a rule: the first start ever (the catalog is generated) / later starts (measured 3.0 s / 0.7 s at 500 rules) | < 4 s / < 1 s |
| Live diagnostics after a keystroke | < 150 ms |
| Catalogue refresh after a save, from `opentide serve` (spawning: 1.3 s) | < 300 ms |
| Validate on save of one file, from `opentide serve` (spawning: 1.5–1.7 s) | < 500 ms |
| Memory: language server + backend, per window, 500 rules. Tier 4, measured through the launcher on linux-x64 (RSS): the language server about 103 MB, the interactive `serve` 117 MB after `info catalog` and 177 MB after `validate`, so about 280 MB. A long command adds a second `serve`, 105–180 MB, until it has been idle for 2 minutes: about 390–460 MB at worst for that while, over the budget only when the long command reads the whole workspace | < 400 MB |
| Tier 4, the WASI module: compile once per window, then `serve` answering `initialize` (measured in VS Code 1.147, linux-x64, a 28 MB module: 0.6–0.8 s, then about 0.8 s) | < 1 s, < 1.5 s |
| Quick search results per keystroke (client-side index) | < 50 ms |
| Graph Focus mode render, from cached data | < 300 ms |
| The extension's own work in a repository of 5,000 objects, as CPU time in the extension host: a key typed in a rule, a save, an idle window (measured on linux-x64: 6 ms, 0.1 s, 0.2% of a core) | < 10 ms, < 0.3 s, < 1% of a core |
| First command after install (bytecode compile, endpoint scanning), Windows included | < 5 s |

### Accessibility

- Every webview action is reachable by keyboard.
- Visible focus, ARIA labels and roles on custom controls.
- Colour is never the only signal (gaps, errors).
- High-contrast themes are tested.
- The graph has its list view.

### Tests

| Layer | Tool | Covers |
|-------|------|--------|
| Unit and script | mocha in plain node, with a `vscode` stub (`npm test`) | The vscode-free modules: range conversion (code points → UTF-16), deduplication, severity mapping, command classification, search, graph and matrix models, panels' protocols, the runtime, backend and serve clients against a fake opentide (`test/fixtures/fake-opentide.mjs`); and the scripts: manifest, grammars, runtime lock, packaging, release |
| Against opentide | The same tests with `OPENTIDE_TEST_BIN` and `OPENTIDE_TEST_WORKSPACE` (CI on Ubuntu and Windows) | The documents the extension reads, from the pinned opentide: the catalogue, graph, search, panels, runner, agents, `serve`, and `opentide --json commands` fully classified |
| Integration | `@vscode/test-cli` and `@vscode/test-electron` | Activation, languages, the runtime tiers, diagnostics, new objects, sidebar, setup, graph, search, panels and the runner in a real VS Code |
| Restricted Mode | `scripts/test-restricted.mjs` (VS Code with workspace trust on, a fresh user-data-dir) | Only the language server starts; no restricted setting is read; no subprocess is spawned |
| Packages | Smoke test (§3): linux-x64 in CI, every target in `publish.yml` | Install, `doctor --offline`, LSP `initialize` host and engine |

CI runs the integration tests on {ubuntu, macos, windows} × {minimum engine, stable}, and insiders on a push to `main`, with Xvfb on Linux, as #2 says.

**Open work:** contract tests that validate each document against its `output_schema` (and types generated from them); webview tests with Playwright against the built bundles, with axe accessibility checks; the performance budgets above, measured in CI.

---

## 15. What this needs from opentide and language-server

Each item names the milestone that needs it. Items marked *nice* have a workaround in the extension.

### opentide

opentide 0.22.0, the version the 0.1 packages bundle, has every item: O11 came in 0.21.0, the others in
0.22.0, O1 without boto3's removal (the Carbon Black SDK imports it).

| # | Change | Why | Needed by |
|---|--------|-----|-----------|
| O1 [opentide#747](https://github.com/opentidehq/opentide/issues/747) | Move pandas, numpy and openpyxl out of the required dependencies: replace `deployment/planning.py`'s `_json_normalize`, and drop or move the deprecated playbook-map export. Check whether the Carbon Black SDK works for opentide's calls without boto3 and botocore (31 MB, never imported by opentide) | pandas and numpy are about 15 MiB of each compressed package and botocore another 15 MiB; without them the packages approach the 70 MiB target. Every package already fits the 100 MiB budget with them (D1) | M0 *nice* (the target, not the budget) |
| O2 [opentide#748](https://github.com/opentidehq/opentide/issues/748) | Build `win_arm64` wheels | A native win32-arm64 runtime, which also waits for a cryptography `win_arm64` wheel newer than 46.0.3; until then the win32-arm64 package bundles the win32-x64 runtime under emulation (§3) | M0 *nice* (done: 0.22.0) |
| O3 [opentide#749](https://github.com/opentidehq/opentide/issues/749) | `opentide --json info catalog`: one row per object (uuid, type, schema, name, path and line, platforms with status and deployment state, own and inherited techniques, tactics, actors, tlp, author, modified, reviewed, load errors), plus `edges[]` (`from`, `to`, `kind`, `field_path`) from `CoverageGraph` and the chaining network, plus the ATT&CK skeleton (tactics, techniques, names) for gaps | One document feeds the Catalogue, Coverage, search, graph and matrix. Today `info` returns UUID lists only, and the explorer bundle is undocumented and O(n²) | M2 |
| O4 [opentide#751](https://github.com/opentidehq/opentide/issues/751) | `opentide setup --plan` (a dry run: the files each step would write), and the MCP and skills choices as flags on the parent `setup` | Wizard step ⑥ Review; one command instead of three | M2 |
| O5 [opentide#752](https://github.com/opentidehq/opentide/issues/752) | Generated snippets use `scope: "yaml,opentide-yaml"` | Snippets vanish in `opentide-yaml` files | M1 *nice* (client workaround) |
| O6 [opentide#752](https://github.com/opentidehq/opentide/issues/752) | `setup vscode` recommends the extension, and stops writing `yaml.schemas` and recommending `redhat.vscode-yaml` when the extension is in use | They contradict language-server's `EDITORS.md` (an existing epic follow-up) | M1 |
| O7 [opentide#753](https://github.com/opentidehq/opentide/issues/753) | `deploy --dry-run` scoped to one rule (`--uuid` / `--file`) | "Preview deploy" on a single rule | M2 *nice* (changed or all until then) |
| O8 [opentide#754](https://github.com/opentidehq/opentide/issues/754) | A way to list tenants and the variables they need (`info --platform` or `doctor`'s `credentials` subjects, in a stable shape) | The Platforms view without parsing TOML in the client | M2 |
| O9 [opentide#755](https://github.com/opentidehq/opentide/issues/755) | An `end_line` on validate and lint findings | Multi-line ranges | M1 *nice* |
| O10 [opentide#756](https://github.com/opentidehq/opentide/issues/756) | Progress events for long commands (NDJSON on stderr under `--json`, or a documented `OPENTIDE_LOG_JSON` event set) for `generate`, `validate`, `query` and `deploy` | Progress bars instead of spinners | M2 *nice* |
| O11 [opentide#755](https://github.com/opentidehq/opentide/issues/755) | `lint --file` | Lint on save for one file instead of 5.6 s for the workspace | M1 *nice* |
| O12 [opentide#750](https://github.com/opentidehq/opentide/issues/750) | `opentide serve`: JSON-RPC over stdio that runs CLI commands in-process (argv in, the `--json` document out) with imports and the registry kept warm, invalidated by file-change notifications, and cancellable per request | Each spawned command re-imports and rebuilds the registry: 1.3–1.7 s and 100–190 MB per save or click at 500 rules (D2) | M1 (validate on save), M2 (sidebar and panels); spawning is the fallback |

### language-server

language-server 0.10.0, the engine in opentide 0.22.0, ships L1 (its highlights zip names
`source.opentide.esql`), L2 (`SHA256SUMS` on the release) and L4 (`opentide/catalog` and
`opentide/catalogChanged`).

| # | Change | Why | Needed by |
|---|--------|-----|-----------|
| L1 [language-server#195](https://github.com/opentidehq/language-server/issues/195) | ES\|QL grammar scope `source.opentide.esql`, as `docs/EDITORS.md` says. The generated grammar uses `source.esql`, Elastic's scope | Collides with Elastic's ES\|QL extension | M1 *nice* (build-time rename) |
| L2 [language-server#196](https://github.com/opentidehq/language-server/issues/196) | SHA-256 sums, and ideally attestations, for release assets | The grammar build verifies the zip; today the extension records its own hashes | M1 *nice* |
| L3 [language-server#197](https://github.com/opentidehq/language-server/issues/197) | `DOCUMENT_SELECTOR` gains `opentide-config`, and non-`file` schemes for the web | Consistency with `EDITORS.md`; web mode (the extension's `WEB_DOCUMENT_SELECTOR`, in 0.10.0) | M4 |
| L4 [language-server#198](https://github.com/opentidehq/language-server/issues/198) | An `opentide/catalog` (index) request: per object `{uuid, object_type, name, uri, range, refs[]}`, with a change notification | A live, keystroke-fresh graph, and the Catalogue and graph on the web. The body is already in memory | M4 |
| L5 [language-server#212](https://github.com/opentidehq/language-server/pull/212) | `opentide/didChangeWorkspace`: update the workspace a host supplied on `initialize` (documents added, changed and removed, `visibility.toml`), announced as `experimental.opentide.workspaceUpdates` | The engine (WASM) follows file changes without a restart, on the desktop and the web | *nice* (the extension restarts the engine until then) |

---

## 16. Milestones and issues

1.0 is M1–M3 together: the bar this document sets. Releases ship along the way to both stores.

| Milestone | Delivers | Issues |
|-----------|----------|--------|
| **M0 Foundation** | Skeleton, CI matrix, test harness; the per-target runtime build with size gate, SBOM and smoke tests; a first pre-release to both stores over OIDC | #2, #11, #9; opentide#747 (*nice*: the size target) |
| **M1 Editor** | Languages and grammars; resolution with the bundled tier; the server's features; Restricted Mode; the backend client (`opentide serve`, with spawning as the fallback) and capability gating; diagnostics from three sources with dedupe and Explain; new-object flow with placeholders; status items; output channel | #3, #12, #4, #5, #13, #14, #8 (Restricted Mode); opentide#750 |
| **M2 Workbench** | The sidebar views; setup wizard and walkthrough; generic runner with classification; tasks, problem matcher, terminal `PATH` and links; MCP provider; query lenses and results panel; deploy plan; credentials in SecretStorage | #15, #16, #7, #6, #17, #18, #8 (the rest); opentide#749, #751, #754 |
| **M3 Visual** | Graph; ATT&CK matrix; search (quick and panel) | #19, #20, #21, #37 |
| **M4 After 1.0** | Testing view (one test per object; validate as run, `--live` as a second profile); web mode; the live catalogue from the server (L4); hunting notebooks (query cells with result tables) if users ask; real deploys to development tenants if [§17](#17-open-questions) says yes | #10; language-server#197, #198 |

**Not in 0.1:** the first release shipped M0–M3 without some features of this spec; each had an issue of its own, and all of them have since shipped.

### Changes to existing issues

As planned for 0.1; D1's 0.1.2 revision undoes the bundled runtime in #1, #3, #6, #8 and #9.

| Issue | Change |
|-------|--------|
| #1 Epic | Decision reversed: bundle the opentide runtime (D1). Children by milestone, and the cross-repository issues |
| #3 Resolution | Tier 4 is the bundled opentide with every feature, not the bare `opentide-lsp`. Tier 3 (uv) becomes the pin-mismatch action |
| #4 Languages | Add the ES\|QL scope rename (L1) and the snippets-in-`opentide-yaml` workaround (O5) |
| #5 Server features | Unchanged |
| #6 Agents | MCP works on install via the bundled runtime; add the fork fallback (user-level config with an absolute path) |
| #7 Workflows | Now "Every CLI command has a home" (palette commands, generic runner, tasks, terminal). Its diagnostics moved to #13, new objects to #14, the walkthrough to #16, run query to #17, deploy dry run to #18 |
| #8 Trust | Restricted Mode runs the bundled language server with a locked-down `PATH`; add `opentide.envFile` and `opentide.terminal.addToPath` to the restricted list |
| #9 Packaging | Per-platform packages carry the runtime, not `opentide-lsp`; size budget; hashed lock; SBOM; attestations |
| #10 Web | Unchanged; L4 later brings the catalogue panels |

---

## 17. Open questions

These need a decision before the milestone named.

1. **Bundling (M0).** Settled by D1: no Python bundled. The WASI module is 7.2 MiB compressed (13 MiB for the package), the same file for every platform.
2. **Real deploys from the editor (M4).** Never, with CI only (the recommendation for 1.0), or later behind a setting, for tenants marked non-production, one rule at a time, with a modal confirmation? The latter needs O7 and a confirmation contract in `opentide deploy`.
3. **Publisher identity (M0).** Settled: `opentidehq` on both stores. Marketplace publisher verification for `opentide.org` becomes possible after six months.
4. **The VS Code floor and forks (M0).** Check the VS Code version Cursor and Windsurf are based on today, and set `engines.vscode` so they install the extension. Everything newer is feature-detected.
5. **Licence review (M0). Decided 2026-11-21 (owner): the extension is relicensed to EUPL-1.2**, so opentide, the engine, the module, the grammars and the skills sit in one EUPL-1.2 VSIX and no "separate programs" argument is needed. This closes #6's review and ADR 0007's and #75's request for it. Open follow-up: the owner confirms that every contributor to the MIT-era history agrees to the relicensing (the PR that makes it lists them).
6. **Object form editor (later).** A custom editor that edits an object as a form beside its YAML. Not planned for 1.0: the YAML, the server's completion and the templates cover authoring, and a second editing surface would have to stay in sync with every schema revision.

### Non-goals for 1.0

- Reimplementing any opentide check, generator or deploy logic in TypeScript.
- A chat participant (deprecated).
- Telemetry.
- Real deploys, MISP pushes and retractions from menus (D6).
- Rename or format support the server does not offer.
