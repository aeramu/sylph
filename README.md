# sylph

A local web UI for the [pi coding agent](https://www.npmjs.com/package/@earendil-works/pi-coding-agent). Chat with a coding agent across multiple projects, with streamed responses, tool-call output, session history, model selection, and slash-command autocomplete. While the agent is working, new messages steer the run: they are queued and delivered to the model before its next call, so you can correct course without stopping — the composer shows a steer button alongside Stop, and steered messages are badged in the timeline.

## Architecture

- `server/index.ts` and `server/app.ts` — Backend process and Express application entry points (port 3001). `server/features/` owns product capabilities together with their routes, services, repositories, and tests; `server/integrations/` isolates Pi and agent-browser adapters; and `server/platform/` contains feature-independent HTTP, event, and filesystem primitives. The API composition root is `server/platform/http/apiRouter.ts`. The backend manages projects (`~/.sylph/projects.json`), creates/resumes agent sessions, and broadcasts agent events to the browser over SSE (`/api/stream`).
- `src/app/` — SolidJS application shell.
- `src/features/` — Feature-owned UI grouped by chat, composer, sessions, projects, settings, Git, changes, and browser integration. Each feature owns its typed API client, controllers, components, and styles; browser transport is centralized in `src/lib/api.ts`.
- `src/shared/` and `src/lib/` — Reusable UI primitives and framework-independent utilities. Vite serves the frontend on port 5173 and proxies `/api/*` to the backend (see `vite.config.ts`).
- The backend automatically starts the bundled agent-browser observability dashboard on loopback port 4848 and exposes it through Sylph's existing server at `/browser/`. Its live dashboard is embedded in the Browser tab in the right panel.

## Setup

Requires Node 24+ and a configured pi agent (auth/models in the agent dir, e.g. `~/.pi`).

```bash
npm install
npm run dev   # starts vite + backend concurrently
```

Open http://localhost:5173, add a project, choose one or more directories on disk, and start chatting.

Model catalogs refresh automatically on startup and every six hours (best-effort, using cached models offline). **Settings → Provider → Refresh models** forces a refresh and reloads `~/.pi/agent/models.json` without restarting Sylph. Local model overrides are preserved. Idle sessions receive updated metadata immediately; running sessions adopt it after settling, and their context indicators update over SSE. Overrides change local accounting, not the provider's enforced limits.

A project can contain zero or more first-class directory roots (for example, separate `frontend` and `api` repositories). Projects without directories are useful as named session groups; their chats begin in private scratch space until a folder is attached. For projects with roots, choose a starting directory when opening each chat; relative shell commands begin there, while AI context, mentions, permissions, and Git can address every root. File mentions are namespaced by alias, such as `@frontend/src/App.tsx` or `@api/src/routes.ts`. A No Project chat can likewise start without a directory. Additional folders can be attached to any idle ongoing session without changing the saved project; worktree sessions create a matching checkout on the session branch for the new repository.

Worktree mode is project-wide: Sylph creates one isolated Git worktree per directory, using independently selected base branches and a shared generated task branch name. Creation and rollback are atomic across roots. The Git panel includes a repository selector and always resolves operations through the session-specific checkout.

The Git panel can create GitHub.com pull requests for the selected repository or session worktree. Configure `GH_TOKEN` or `GITHUB_TOKEN` in the Sylph server environment (or authenticate the `gh` CLI), then use the **PR** button beside push/pull. Sylph can publish the current branch with a normal non-force push, create normal or draft pull requests, and reopen an existing pull request instead of duplicating it.

Sylph stores versioned project/workspace ownership in each Pi session as a `sylph.workspace` custom entry. `session-bindings.json` remains a fast, rebuildable index and keeps machine-local fields such as the physical session-file path and permission approvals.

Session lists read only Sylph's `~/.sylph/session-summaries.json` metadata, not conversation files. Creation/resume seeds this index from the already-loaded session; message and title events update it directly. Legacy/external Pi histories are imported separately at startup and reconciled every 30 seconds, skipping live runtimes. On a fresh index, the sidebar fills progressively and refreshes over SSE instead of blocking on history scans. The previous summary-cache format upgrades without reading history on the request path.

Sylph embeds a native permission gate for its runtimes. Each chat has a composer selector for Relaxed, Balanced (the default), or Strict behavior. Balanced allows normal workspace work while confirming sensitive, destructive, networked, and external access; Relaxed reduces prompts for external reads, downloads, and cleanup inside writable workspace roots; Strict confirms every shell command, file mutation, persistent side effect, and unknown tool. Catastrophic operations remain denied in every mode, credential files remain gated, and external writes still require confirmation. Loaded structured skill directories are readable so the agent can inspect their instructions, references, templates, assets, and scripts (loose skill files grant only that file). Persistent session grants are mode-scoped, stored with the session, and written to an audit log. Each session also receives a private `0700` scratch directory under `~/.sylph/scratch`, exposed to shell commands as `TMPDIR`, `TMP`, `TEMP`, and `SYLPH_SCRATCH_DIR`, so temporary work does not require access to the system-wide `/tmp`. Its `artifacts/` child is exposed as `SYLPH_ARTIFACTS_DIR`: files placed there appear in the Artifacts panel, and the native `show_artifact` tool can open a completed artifact for the user. This is an interactive policy layer, not an OS sandbox—child processes still run with the Sylph server user's operating-system permissions.

Long-running shell commands can use Sylph's native `bg_run`, `bg_status`, `bg_logs`, and `bg_kill` tools. Jobs are session-scoped, pass through the same command permission policy, inherit the session scratch environment, and persist metadata plus bounded model-visible logs under `~/.sylph/background-jobs`. A detached worker keeps the command alive when its Pi runtime is evicted or the Sylph server restarts, records terminal state atomically, and wakes the owning session with a durable completion message. Running jobs must be stopped before deleting their session or removing managed worktrees.

## Chat attachments

Use the composer’s **+** button, drag files into chat, or paste files/images. PDFs and arbitrary files appear as attachment chips; sent file chips can download the originals, and survive session reloads and steering queues. Limits are **10 MB per file**, **16 MB total**, and **20 attachments per message**; unreadable/oversized files show an error instead of being silently skipped.

- Images retain the existing native image-input behavior.
- PDFs are sent as native document inputs for vision-capable Claude on the Anthropic Messages API, Gemini on Google/Vertex APIs, and OpenAI models on the Responses API. This sends the original PDF bytes, allowing the provider to process page visuals as well as text. Arbitrary OpenAI-compatible endpoints and the Codex subscription adapter are not assumed to support PDF inputs.
- Unsupported models receive an explicitly labeled PDF text fallback (up to 100 pages / 100,000 characters). Scanned PDFs need native PDF support or OCR; encrypted/malformed PDFs may not yield text. A text fallback is retained in history for model switching or missing originals. Native PDF inputs increase provider token usage and remain subject to provider page/context limits.
- UTF-8 text/code files up to 512 KB are included as text. Other files are not automatically interpreted by the model: their original bytes are saved in the session’s private scratch `attachments/` directory, and their paths are included for tool-based inspection. Originals are removed with session scratch data when the session is deleted; manually cleaning scratch will also remove downloads/native PDF references.

## Scripts

- `npm run dev` — dev mode (Vite + `tsx server/index.ts`)
- `npm run build` — type-check and build frontend to `dist/`
- `npm start` — type-check, rebuild the UI, and serve it with the backend on port 5173
- `npm run preview` — preview the production build

## Push notifications

Run `npm start` and open **Settings → Notifications** over HTTPS (or localhost). Enable notifications and grant permission. If you already use tab alerts, choose **Enable push**. On iOS/iPadOS 16.4+, add Sylph to the Home Screen and launch it there first. Development mode only supports open-tab alerts.

The server must stay online, but the page can close. Test by starting a task, closing Sylph, then tapping the completion alert to reopen its session. Every subscribed device receives alerts for all sessions; no chat text is sent. Use **Turn off** on each device to unsubscribe.

Keep `~/.sylph/push.json` private and persistent: it holds the generated VAPID keys and device subscriptions. Set `SYLPH_PUSH_SUBJECT` to a `mailto:` contact for your deployment. Protect the entire app and API with authentication before exposing it remotely.

## Notes

- The backend binds to `0.0.0.0` by default. It intentionally has no authentication, and both Sylph and the dashboard can control local browser sessions and agent processes — only expose them on a trusted network or behind authentication.
- Idle agent runtimes are evicted from memory after 30 minutes; sessions themselves are persisted by the agent SDK and can be resumed anytime. Native background jobs are owned by the server rather than those runtimes and continue independently.
