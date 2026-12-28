# LapseAI

An AI with no content policy and **a real computer**. It streams its work, calls
tools on its own, and finishes the job instead of describing it.

Read `SPEC.md` for what the user asked for. This file is for someone about to
change the code.

```
main.pjs        persona list · getPersona/getSystemPrompt · welcomePrompts · getConfig
index.html      markup + the x-server-plugin registry script (the live layer's
                server half) + a classic <script> that imports src/app.js
src/app.js      the whole UI: state, agent wiring, streaming renderer, dock,
                file explorer, terminal, settings, custom tools, persistence
src/ask.js      questions that stop the run and wait: the pending-question registry
                (requestAsk/answerAsk/cancelAsks) and renderAsk(), the card that
                rebuilds itself in place. A tool call's promise lives here, not in
                the DOM, because the transcript re-renders under it constantly
src/live.js     the live layer's client half: one socket, the conversation's
                machine registry, job leases (claim/release/heartbeat), and the
                orphan hand-off. Deferred I/O by design — see README "the live
                layer"
src/agent.js    the loop: serialize → stream → parse tool block → run → repeat
src/tools.js    the tool registry (28 tools) — the agent's entire vocabulary
src/research.js the web-research module behind search_web / crawl_site (and a
                container's search / crawl): extractLinks, pageText, the engine
                ladder, and the crawler. Pure — it takes a getText(url) function,
                so the app's proxy and a container's own fetch both use it
src/icons.js    the LapseOS icon set: iconSvg/iconEl/hydrateIcons, one 24x24
                stroke drawing per app and control, sized 1em so font-size rules
                keep working
src/manual.js   LAPSE_MANUAL (what LapseAI knows about itself, appended to every
                system prompt) + ABOUT_BLURB (the same thing for the About pane)
src/vfs.js      persistent filesystem over kv-plugin (IndexedDB), text + binary,
                plus the path layer: normPath/joinPath, and web-root resolution
                (webRootOf/resolveRef/codePathOf — how "/css/style.css" in a page
                finds the file a server would serve)
src/shell.js    POSIX-ish shell over the vfs — pipes, redirects, globs, $VAR/$?,
                /dev/null, test/[ , ~50 cmds
src/runtime.js  sandboxed module-Worker JS runner (the run_js tool), and the
                require() that loads packages installed with `npm install`
src/sandbox-builtins.js  the node standard library the sandbox hands to those
                packages (path/os/events/util/assert/process/url/querystring/
                string_decoder/buffer/stream/zlib/crypto/fs). NOT imported as a
                module: runtime.js fetches its text and glues it in front of the
                worker, so it must not use export/import
src/packages.js npm in the browser: registry → tarball → gunzip (fflate) → untar
                → /node_modules on the machine's own disk, with a semver range
                resolver and a lockfile
src/markdown.js GFM renderer; collapsible code blocks with copy/save/wrap
src/charts.js   dependency-free SVG charts
src/container.js   the container kernel: per-container vfs root, shell, env, job
                   queue, "servers", event log, and its own autonomous agent
src/container.css  every desktop/container style: windows, taskbar, start menu,
                   toasts, notifications, phone mode, the full-screen overlay
src/desktop.js     the window manager (windows, taskbar, start menu, overlay)
                   and the apps defined in-file: Terminal, Files, Jobs, Monitor,
                   Calculator, Paint, Images, Settings, Preview, Chat — plus
                   Canvas and Charts, which are *not* launcher apps (they are how
                   a generated canvas program or chart is shown; see "the
                   launcher does not list Canvas or Charts")
src/views.js       rich transcript views: canvas programs, sandboxed HTML
                   previews, the code/preview switching bar
src/apps/files.js    the file manager app (search, copy/cut/paste, rename, ⋯ menu)
src/apps/browser.js  the Browser app (fetch → script-free iframe, tabs, history,
                     find, zoom, bookmarks, downloads)
src/apps/editor.js   the code editor app (tree, tabs, find, undo/redo, run console)
src/apps/notes.js    the notes app (split editor + markdown preview, autosave)
src/editor.js      the dependency-free code editor primitive, and `createEditor`
                   — which hands back Monaco instead when a caller asks for
                   `rich: true`
src/monaco.js      Monaco (pinned AMD build from jsDelivr) behind the same API as
                   the plain editor, plus the worker bootstrap that has to be
                   built by hand because this page is cross-origin isolated
src/dialog.js      in-window ask/confirm/info (ctx.ui.info via infoBox) — never
                   use native prompt()/confirm()
src/shot.js        screenshots of a canvas, node, page or the desktop → /shots
```

There is no build step. Edit a file, reload. `src/` files are fetched relatively,
so `src/app.js` imports `./vfs.js` etc. with normal ES-module resolution.

**The server side is one script and one job.** `index.html` carries a
`<script type="text/x-server-plugin">` that is the live layer's registry: which
machines a conversation has, which connection is running each job, and how many
tabs are here. It does **not** run containers — a container is a worker, a shell,
files and jobs, and all of those need a page. There is still no
multiplayer/rooms code: a container is a private machine for the one person at
the screen (SPEC §9.1), and the server only ever knows summaries, never disks.

## The one idea to understand: the tool protocol

`generateText` is a text completion API. There is no function-calling channel, so
the agent uses a **convention**: at the end of a message the model writes

    ```tool
    {"name": "shell", "args": {"cmd": "ls -la"}}
    ```

`agent.js:extractToolCall()` pulls that block out of the streamed text. The text
before it is shown to the user (so the user watches the agent think); the JSON is
executed by `tools.run()`; the output is appended as a `tool` message and the
loop calls the model again with it. Repeat until the model stops emitting a tool
block, or the step budget is spent, or the user hits Stop.

**One reply may carry several blocks, and every one of them runs.**
`extractToolCall()` returns `calls` (reading order, deduped by name+args, capped
at 8) as well as `call` (= `calls[0]`, the old single-call shape). The loop runs
them in sequence, each with its own `tool-start` / approval / `tool` message.
Dropping all but the last block was a real bug: asked for a page *and* a
container in one reply, the model wrote two blocks, the container ran and the
`write_file` was silently discarded — the file text sat in the transcript, never
written. `assistant.tools` is what the transcript and UI read; `assistant.tool`
persists for the old shape.

**A reply with no runnable call also returns `problem`** — a one-line diagnosis
(`extractToolCall()`'s `whyNotParse()`), e.g. "the JSON object was never closed —
the reply was cut off mid-call". It goes to the user (instead of the useless "it
did not parse"), to the console with the tail of the offending text, and into the
nudge the model gets, telling it exactly what to fix. A fence counts as a failed
*call* only if it was named `tool`/`call` or held a `"name"` field.

The parser is deliberately forgiving (`parseCall`, `tryJson`, `repairJson`,
`firstBalanced`, `findInlineJson`, `balancedObjects`) because models mangle JSON
in predictable ways, and one of those ways is fatal if unhandled:

- **Literal newlines/tabs inside a string value.** `write_file`'s `content`,
  `run_js`'s `code`, `edit_file`'s `find`/`replace` are all multi-line, and the
  model streams them as real line breaks — which is invalid JSON, so the *entire
  call* failed to parse and nothing ran. `repairJson()` walks the text and
  escapes those control characters (and drops trailing commas); valid JSON
  passes through untouched. This was the "the tools are not working" bug: the
  agent's file writes were the calls that hit it hardest, which is why it kept
  dumping a whole HTML page into the chat instead of saving it.
- **A fence named after the tool** (```` ```write_file ````): accepted when the
  parsed name is a real tool, so the work is not thrown away.
- **A block the fence regex never saw** (pretty-printed across lines, split by
  prose): `balancedObjects()` is a last resort that scans every balanced `{…}`
  in the message — restricted to `knownToolNames()` so a JSON snippet in an
  explanation (`{"name": "Bob"}`) cannot turn into a tool call.

It also accepts the transcript's own encoding — `[Tool call: shell {"cmd":"ls"}]`
— because the model reads that marker in the conversation log and sometimes
mimics it instead of writing a fenced block (`serialize()` writes it for every
past call). That fallback only fires when the name is a real tool
(`knownToolNames()`), so prose like "make a tool call: later" is not mistaken
for a call.

## Research before code

`search_web` and `crawl_site` (both backed by the pure module `src/research.js`)
exist because an agent that writes code from memory writes stale code. A
container's inside-tools carry the same two verbs (`search`, `crawl`), because a
machine has its own network.

- `search_web({query, sources})` — `sources` is `auto` (default), `web`, `code`,
  or `all`. `code` hits the structured APIs (MDN, the npm registry, GitHub, Stack
  Overflow) and returns real titles + URLs + snippets; `web` walks a small engine
  ladder (Brave → Marginalia → DDG Instant Answer) and is the general-purpose
  path. `all` merges both.
- `crawl_site({url, depth, maxPages, query})` — BFS from a page, capped by depth
  and page count, optionally filtered to pages that match `query`. It follows
  same-host links, prefers `<main>`/`<article>` when extracting text, and falls
  back to the `r.jina.ai` reader when a page's content is script-rendered.

Three extraction bugs cost real time and are easy to reintroduce, so they are
listed here: (1) **unquoted attributes** (`<a href=/x>`), which a naive
`href="..."` regex misses; (2) **slicing mid-tag**, which produces items whose
URL contains the rest of the tag; (3) **using the anchor text as the title**,
which yields "here" or "Read more" instead of the real page title — the code now
looks for a nearby `<h1>`/`<title>` when the anchor text is useless.
`MAX_RESULT_CHARS` was raised from 6 000 to 24 000 because a six-thousand-char
page was arriving truncated exactly where the answer was: the model would read a
README up to the install line and never see the API. Anything that reads pages
into a tool result should use that constant rather than its own cap.

`agent.js`'s tool preamble carries the rule itself — research first, then write
real code, run it, and read the errors — because the default behaviour of a text
model is to emit a plausible-looking page and stop.

## Turn grouping (the transcript UI)

The message list is a flat log (`user`, `assistant`, `tool`, `note`), but the UI
never renders it message-by-message. `app.js groupTurns()` folds one user message
plus the entire agent run that follows it (assistant thought → tool result →
assistant … → notes) into a single `.msg` **turn**: one avatar, one bubble, and
one action row at the very end. Every action button carries `data-idx` (turn
start) and `data-end` (turn end) so copy joins the turn's visible text, delete
splices the whole range, and retry re-runs the whole turn (`regenerate()` rewinds
to the last user message). While a run is streaming, `liveTurn()` builds that
same shape incrementally: `startLive` appends a `.think` placeholder and swaps it
for streamed markdown on the first chunk, `startTool`/`endTool` swap the running
card for `toolCardNode(m)`, and only when the run ends does `renderMessages()`
regroup the transcript with the action row.

## Watching it happen (real-time)

The user should never have to read about work they could have been watching.

- **A tool call being written.** `peekToolCall()` (agent.js) reads a block that is
  still *open* — name, path, and as much of `content`/`code`/`cmd` as has arrived.
  `streamLive()`'s rAF feeds it to `renderDraft()` (app.js), which keeps a
  `.tcard.run.draft` at the bottom of the live bubble: icon + name + target +
  "N KB — still writing" + spinner. **The body is a `<details class="tout
  draftwatch">`, closed by default**: the summary says what is being written and
  how big it is, and the text itself is there for anyone who opens it (Settings
  → "show tool output" opens it/keeps everything expanded instead). A file
  arriving one line at a time is not the answer, and it does not belong in the
  middle of the conversation. Nothing is executed; `startTool()` replaces the
  card with the real one when the block closes (`peekToolCall` sets `closed`,
  the meta flips to "running"). The card is only created once it has a name or
  content, so the model's prose and caret stay visible until then.
  Repaint guards: the draft only rewrites its `<pre>` when the byte length
  changes, and the live markdown only repaints when its length-and-caret key
  changes — this is what keeps a 10 KB message from stuttering.
  A rAF scheduled by a previous message must not touch `live.m`: `startTool` can
  have swapped `live` for a bare `{}`, so the callback checks `live.m` (this was
  a real console `TypeError`).
- **The live run log is capped.** `appendToolLog()` buffers into `live.runBuf`
  and trims it at `RUNLOG_MAX` (20 000 chars, from the front, with a
  "… (earlier output trimmed)" marker), so a command that prints 4 MB cannot
  grow the DOM without bound. A long tool *result* (over ~1.5 KB) is collapsed
  in its card too unless `showToolOutput` is on.
- **A container being worked on.** `container.js:watchingFor()` fires on every
  inside-tool call through the single `run()` dispatch: `exec`/`node` → Terminal,
  `write`/`edit` → Editor, `ls` → Files, `serve` → Browser (on the served URL).
  It goes through `c.requestOpen()` → `container-open` → `desktops.takeOpens()` →
  `openApp()`, so a window is **reused** rather than stacked, the desktop card is
  scrolled into view, and nothing is executed twice (opening a Terminal with
  `cmd` *would* run it again — never do that here). The `quiet` flag was removed
  from container `exec`/`node` so the session shows its own command lines.
  `c.watch === false` (via `container {action:"watch",on:false}`, persisted) turns
  the whole behaviour off for a machine.

## Prompt shape (do not break this)

`agent.js serialize()` builds every request as:

    [persona + framing]            constant  → cache hit
    [tool preamble + tool docs]    constant  → cache hit
    [WORKSPACE digest]             tiny, changes only when files change
    <CONVERSATION>
    ...append-only transcript, oldest → newest...
    </CONVERSATION>
    TASK: <the varying instruction>          ← last, so everything above is a prefix

Anything constant that moves below the transcript costs a full cache miss on
every step of an autonomous run. Keep new static text in the preamble.

**LapseAI knows itself.** `systemText()` appends `LAPSE_MANUAL` (from
`src/manual.js`) to the persona block in *both* modes, even when the user has
written a custom persona. It is what lets the agent answer "what is LapseOS?",
"how do I write a tool?", "where do container files live?" from knowledge instead
of guessing. It is constant text, so it belongs in the preamble — never rebuild
it per turn. `ABOUT_BLURB` is the user-facing half of the same document, shown in
the About pane.

**This is a speed decision, not a size limit.** Nothing is ever trimmed from the
conversation: there is no compaction and no tool-output truncation (SPEC §9.2).
The transcript grows without bound, and a very long conversation therefore
re-sends a very large prompt every step — the deliberate price of "the model
never forgets the job". Do not reintroduce a summariser or a char cap here
without reading SPEC §9.2 first.

## Streaming that survives a dead connection

`agent.js:streamText()` owns one assistant message and will not let it end
half-written:

- It watches for silence. If no chunk arrives for `stallMs` (75 s), it calls
  `.stop()` on the dead `generateText` promise and requests the same completion
  again with `startWith:` set to the text received so far, then splices the new
  chunks onto the end of the **same** message. The user sees one continuous reply
  with no repetition and no visible seam.
- It retries up to `maxResumes` (40) times in a row, and keeps doing so for as
  long as the tab is in front of the user — a stalled stream or a dropped socket
  can no longer masquerade as a finished (short) answer.
- `stallMs` / `maxResumes` are `getConfig()` knobs in `main.pjs`.

If you change how chunks are applied (`streamLive` in `app.js`), keep the
"splice into one message" invariant — a resume that starts a second message is
the bug this exists to prevent.

## Autonomy, approval, stopping

`state.autoRun` (Settings) is the whole switch:
- on → the loop runs every tool call without asking (the default; this is the
  "autonomous" mode).
- off → `agent.run` awaits `o.approve(call)`, which renders the "Run it / Skip"
  row in the transcript. Declining feeds "The user declined to run this tool
  call." back to the model so it adapts instead of looping.

`state.toolsOn` off turns LapseAI into a plain chat with no tools and no tool
preamble. A step budget caps a single run — but it is a **per-window** budget:
`maxSteps` (50) buys a window, and a spent window opens another (`o.windows`,
given by the caller as `CFG.stepWindows`, 20) with a note in the transcript, so a
twenty-call build is not guillotined at the twelfth call. The check lives at the
**top** of the loop, never between a parsed tool call and running it: the
transcript the model is handed next always ends on a real tool result. The same
budget reaches a container's own agent through the `budget()` dep in
`createContainers({…})`, which app.js fills from `state.maxSteps` — so the number
the user sets in Settings is the number the machine's agent actually gets (it
used to be hard-coded 16, and a build inside a container died at sixteen steps no
matter what the user had set). `stop()` aborts the in-flight generation
(`.stop()` on the generateText promise) and the loop checks the signal.

**No tool call ≠ finished.** A message with no tool block used to end the run,
which is how the model's *plan* ("first I'll scaffold, then…") became a final
answer with nothing done. Now, in agent mode only, `looksUnfinished()` /
`TOOL_ATTEMPT` decide whether that reply is really an answer; if it is not, the
loop pushes a `note` + a targeted `TASK:` line explaining what went wrong (a plan
with no call, a tool block that was invalid JSON, a stream that ran out of
resumes) and goes round again — up to `maxNudges` (4, `getConfig()`; Settings row
*"Times it may be told to keep going after it stops early"*). Keep the tests
honest: a real final answer and a plain "4" must stay un-nudged, or every chat
turn costs an extra completion. `looksUnfinished` is exported for that reason —
test it directly rather than through a full run.

## Asking the user, and waiting (src/ask.js)

`ask_user` is the one tool that does not return on its own. It puts a question in
front of the reader — a **confirm** (Allow / No), a **choice** (a button per
option), or an **input** field (masked when `secret:true`) — and the call's
promise stays open until a button is clicked or the field is submitted. The run
then continues with the answer in hand. This is what the user asked for: "AI can
also wait to ask you a question, even give you buttons to confirm permissions,
then continue ... it can give you an input and ask a question for details it needs
like secrets."

Four rules, because a question is stateful and the transcript is not:

- **The promise lives in a registry, not in a DOM node.** `requestAsk({id, …})`
  stores a resolver in `ask.js`'s `Map`, keyed by id. A stream chunk, a tool
  finishing or a chat switch re-renders the transcript many times a second; if the
  question lived in the card, the second paint would throw the answer away.
  `renderAsk(display, {mk, onAnswer})` rebuilds the identical interactive card from
  the display record each time, and asks the registry whether it is still open.
- **Register before you show it.** `tools.js` creates the promise, *then* emits
  `ask-open`. The card's first paint asks `pendingAsk(id)` whether the question is
  live; a promise created after the paint would render as already answered (the
  card would show "no answer — the run was stopped" for a question nobody had seen).
- **Answering repaints in place, never re-renders the turn.** `recordAskAnswer` is
  wired to `renderAsk`'s `onAnswer`; the card flips to its answered state itself
  (`askDone`) and the streaming turn above it is left alone. The answer is also
  written onto the display record the tool returned, so a later full re-render
  shows the same result.
- **An unanswered question can never strand a run.** `settleOpenAsks()` (app.js)
  is called on Stop and at the end of a run: it answers every open id with `null`,
  and the tool returns "The user did not answer ... carry on with your best
  judgement". `cancelAsks()` is the same thing from `ask.js`. The tool's result
  text tells the model not to ask again.
- **A secret is never rendered back.** `secret:true` sets the input to
  `type=password`, and the answered card prints `•••••••• (given, not shown
  again)` rather than the value; `toolCardNode` also skips the raw display text for
  an `ask` display, so the tool card cannot leak it either. (The value does reach
  the model and the transcript's serialized log — that is the point of asking —
  but it is not put on screen or into the card's visible text.)

`window.LapseAI.asks` exposes `{answer, settle, display, pending}` so a test can
answer a question the way a click would, and `send`/`stop` drive the whole flow.

## Seeing: the model gets real pixels

A tool result is text, so a screenshot used to come back as "saved /shots/x.png"
and the model guessed from the filename. The user asked for the opposite: the AI
should capture and *look at* what it builds. Now an image is a first-class part of
a turn:

- `screenshot`, `view_image` and `generate_image` (tools.js) all return an
  `image` payload (`{bytes, mime, label}`) alongside their text, and a container's
  `shot` does the same through `c.shot()`.
- Before a model call, `agent.js:takeImage(convo)` finds the **newest** unseen
  message carrying an image, marks it seen, and returns its bytes. A message with
  an image is only ever shown once — an old screenshot has done its job, and only
  one image lives in the transcript at a time (they are the largest thing in it).
- The image becomes a `Blob` appended **last** in the instruction array —
  `[text, "[An image is attached to this message: …]", Blob]` — so the persona,
  the tool docs, the manual and the digest above it stay a cache hit. Putting the
  blob first (the natural-looking order) would evict the whole cached prefix on
  every screenshot.
- `root.generateText` accepts the mixed-array instruction directly (verified: a
  canvas-rendered string came back read correctly). The `ai-text-plugin` skill has
  the format.

The tool preamble says it plainly — *render the page, look at the picture, fix
what is actually wrong with it; a UI nobody has looked at is not finished* — and
`src/container.js`'s persona says the same to a container's own agent.

**Argument-name aliases are not cosmetic.** The model asked for a screenshot with
`{url_or_path: …}` and the tool, which only read `target`, saw an empty string and
failed. `screenshot` and the container's `shot` now accept
`target|path|url|url_or_path|source|src|file`. When you add a tool argument,
accept the obvious synonyms — the doc string's parameter names are what the model
echoes back, so a mismatch between the doc and the `args` read is a real failure,
not a wording quibble.

## Images from the reader (the composer)

The composer has an **image** pill (`#attachBtnEl`) that opens a small popover
above the input (`#attachPopEl`) with three ways in, as asked:

- the device picker (`<input type=file accept="image/*">`),
- a path/name field that attaches a file the machine already has,
- a thumbnail grid of every image on the machine (tap one).

Paste an image into the composer or drag a file onto it and it attaches the same
way (`#composerWrapEl` gets `.dropping` while a drag is over it). The chosen
image becomes a chip row above the input (`.attachChip`: thumbnail, name, size, ✕)
and is written to a **real file** on the machine at `<chat workdir>/uploads/`
before it is sent — it is not a data-URL held in memory, so the shell and the
Files pane can see it. `send()` allows an image-only message, `buildTurn()` shows
it in the bubble (`.userImg`), and `updateContext` adds the ~570 vision tokens to
the estimate. `agent.js serialize()` marks a user message that carried an image,
so the transcript the model re-reads records that a picture was there.

## Filesystem, shell, sandbox — three views of the same disk

`vfs.js` is the truth: a `Map` of path → node, persisted to `root.kv.lapseaiFs`
and written back debounced. Text and binary both live there. `shell.js` and the
Files pane are two front-ends over it; a file the agent writes appears in the
explorer immediately (`vfs.onChange`), and a file the user drags into the
explorer is readable by the shell.

Shell details worth knowing: `|`, `>` `>>`, `<`, `2>` `2>>` `2>&1`, `&&` `||`
`;`, quotes, `*` globs, `$VAR` / `${VAR}` / `$?` expansion, and `/dev/null`
(`/dev/stdout`) as write-sink read-empty devices that never appear in listings.
`test` / `[` cover `-e -f -d -s -z -n`, `= !=`, `-eq -ne -lt -le -gt -ge`, plus
`true`, `false`, `:`. `sed` supports only `s/pattern/replacement/[g]`. The shell
keeps a real cwd (`cd`, `$PWD`; it starts at `/`), and the tools address the same
tree by absolute path.

`run_js` is *not* a view of the disk — it is a `Worker` (`runtime.js`) given a
snapshot of the files, with a `fs` shim. Writes it makes are streamed back and
applied to the vfs. The global `fs` object is the API, and `import()` of any
`esm.sh` URL works inside it.

### npm, for real (`src/packages.js`)

A machine you cannot install anything on is a toy, so the shell has `npm`:

    npm install lodash            # or pkg@4, pkg@^4.1, @scope/pkg, a tarball URL
    npm install                   # everything in package.json
    npm remove pkg · npm list · npm view pkg · npm run <script>

The registry's JSON API gives the version + tarball URL, the tarball is fetched
through the same CORS-free fetch `curl` uses, gunzipped with fflate (esm.sh,
pinned), un-tarred by a 60-line ustar reader in `packages.js`, and written to
`<cwd>/node_modules/<pkg>`. Dependencies are installed breadth-first, a lockfile
(`node_modules/.lapse-lock.json`) records name/version/tarball/deps, and
installing with a name also adds it to `dependencies` in `package.json` so a
bare `npm install` reproduces it. Caps: 60 packages, 24 000 files, 32 MB — a
typo cannot silently eat the storage quota.

Version resolution is a real semver subset (`vparts`/`cmpV`/`rangePred`/
`maxSatisfying`): `4` and `4.1` are x-ranges, `^`/`~`/`>=`/`<`, `a || b`, hyphen
ranges, dist-tags (`latest`, `next`), prereleases only when asked for by name.
`npm install chalk@4` has to find 4.1.2, not fail. Verified against the standard
crypto vectors and against real installs (lodash, chalk@4, csv-parse,
fast-xml-parser, bcryptjs, js-yaml, dayjs).

### The node standard library in the sandbox (`src/sandbox-builtins.js`)

Installed packages are node code, and node code reaches for node's built-ins, so
the sandbox has them: `path os events util assert process url querystring
string_decoder buffer stream zlib crypto fs` (+ `node:` prefixes, `require()`
inside `node_modules` walking up the way node does, `package.json` `exports`
subpath maps so `require("csv-parse/sync")` works, and `main` fallbacks).

- **This file is not a module.** `runtime.js` fetches its *text* and glues it in
  front of the worker source, so it must contain no `export`/`import`. It
  attaches one function, `globalThis.__lapseBuiltins(ctx)`.
- **fflate is preloaded by the worker prelude** (a static `import` in the blob)
  so `zlib`'s *synchronous* API can be honest.
- `crypto` is real, not stubbed: md5/sha1/sha256, HMAC (all three), PBKDF2, and
  `randomBytes`/`randomUUID` over WebCrypto. Verified against the published test
  vectors (`sha256("abc")`, the RFC 4231 HMAC, `pbkdf2("password","salt",1,20)`).
  Ciphers throw a clear "use WebCrypto" error rather than pretending.
- `fs` is the sandbox filesystem: sync + callback + `promises` forms,
  `createReadStream`/`createWriteStream`, `readdirSync`, real `ENOENT` codes.
- Sockets, `child_process`, `vm`, `worker_threads`, `net`/`http`… throw a
  message that says what to use instead (fetch, the shell, a container). A
  `Proxy` means the error arrives on use, not on `require`.
- ESM-only packages (`uuid@14`, `marked@18`) cannot be `require()`d. That is
  node's own rule, and the error says so and suggests an older major instead of
  leaking `Unexpected token 'export'`.

### The template-literal trap in `runtime.js`

`WORKER_SRC` is a template literal, so its body has **already been through
escape processing** when the worker runs it. Two bugs came from forgetting this:

- a backtick or `${` in the body ends the literal;
- `\/` in a regex literal becomes a bare `/`, which terminates the regex and
  turns the rest into "flags" (`SyntaxError: Invalid regular expression flags`,
  surfacing as an opaque "the sandbox worker failed to start"). `\"` inside a
  string likewise becomes a bare quote.

So: no regexes containing escaped slashes in `WORKER_SRC` (use `indexOf`/`split`
or string ops), no `\"`, and `\\\\` only where `\\` is meant. `node_modules`
lookups are done with `split("/")` for exactly this reason. To check a change,
evaluate the literal and parse the result (esbuild-wasm) rather than trusting
that the file itself parses — the file was valid JavaScript both times.

### upload — a file on the machine with a public URL

`upload-plugin` (imported in `main.pjs`) is wired into `startApp` as `upload`, so
the shell has `upload <file|dir> [-d days]` (a directory is zipped first), the
agent's `upload` tool does the same for anything on the disk, and a container's
shell and `share` tool use its own copy. It prints the URL and the deletion URL.

### Paths, web roots, and code paths

A container's server serves a **directory** (its `dir`, e.g. `/app`), so a page
that asks for `/css/style.css` means `/app/css/style.css` — the way a real web
server reads it, not the filesystem root. One resolver in `vfs.js` owns that
rule and everything else calls it:

- `webRootOf(fs, path, hints)` — the document root for a page (`hints.root` if
  known, else the nearest `WEBROOT_NAME` dir, else the nearest ancestor with an
  `index.html`, else the page's own dir).
- `resolveRef(fs, file, ref, hints)` — resolve one reference found inside a page.
  Absolute refs try the web root first, then every ancestor nearest-first;
  relative refs resolve against the page's own dir; external refs (`http:`,
  `data:`, `//cdn`, `#anchor`, `mailto:`) return `null` and are left alone.
- `refCandidates(...)` (the ordered list it walks), `codePathOf(fs, path, hints)`
  (the reverse — `/app/css/style.css` → `/css/style.css`), `isWebRoot`,
  `looksLikePath`.

Callers pass the root they know: the Browser uses `{root: r.root}` from the
response (`container.js`'s `request()` returns `root: server.dir` on every
outcome), Preview and the screenshot paths resolve the same way. The Browser's
status line reports refs that resolved to nothing
(`· 1 ref not found: /css/nope.css`) instead of silently rendering an unstyled
page, and Preview's head bar shows `in code:` / `web root:`.

## Containers and the desktop (the machine room)

A **container** (`src/container.js`) is its own little machine: a directory in the
VFS presented as `/`, its own shell + cwd + env, its own job queue (shell / node /
agent / serve), its own request counters, event log, and its own agent transcript.
Containers are created by the `container` tool, and `state.containers` holds their
serialized form (so they survive reloads like everything else). A machine also
**belongs to the conversation that made it** (`container.conv`): the tool's `list`
shows the active chat's machines and puts everyone else's under "other machines",
`resolve(id|name)` still finds any of them by id/name, containers with `conv === ""`
are shared (they predate the rule, so they stay visible everywhere), deleting a
conversation only un-owns its machines, and the sidebar badges a chat with `▨ N`
when it owns any.

The sidebar lists **Machines**: one row per container that either has no owner or
belongs to the active conversation (dot, name, `purpose · N files`, `open ▸`).
Clicking a row calls `desktops.openOverlay(id)`, so a machine's desktop is one
click away instead of requiring a scroll to the tool call that created it.
`renderSidebar()` (in `app.js`) builds the rows and `scheduleSidebar()` rebuilds
them on container events. On the phone layout the sidebar is behind `#menuBtn` —
the overlay, not the sidebar, is the reliable way in there.

`src/desktop.js`'s `createDesktops({registry})` turns a container into a live
desktop: `machines` is a `Map<containerId, machine>`, where a machine owns the
desktop element, the window manager (`wm`), the taskbar, the start menu, toasts
and the notification panel. `mountAll(root)` moves each machine's **single,
persistent** desktop node into whichever card in the transcript references that
container — there is exactly one DOM node per container, so its windows and
running canvases survive a chat re-render. Practically:

```js
const D = LapseAI.desktops();
const m = D.machines.get(containerId);   // ensure(id) creates it
m.wm.open("editor", { path: "/home/user/x.js", key: "x" });   // returns the window
m.el; m.c; m.notify(text, kind); m.wm.list; m.wm.close(win);
```

To get a desktop on screen without spending an AI turn, push a tool-role message
with a display into the active conversation and re-render (this is exactly what
the agent's `container` tool produces):
```js
const st = LapseAI.getState(), c = st.convos.find(x => x.id === st.activeId);
c.messages.push({ id: "x", role: "tool", name: "container", ok: true, text: "",
                  display: { type: "container", id: containerId }, ts: Date.now() });
LapseAI.renderMessages();   // then wait for ".dtHost > .dt"
```

The agent puts windows in front of the user with `container({action:"app", …})`
(`{id, app:"terminal", cmd:"ls -la /"}` opens a terminal that has already run it;
`{id, target:"/home/user/x.py"}` picks the app by file type; `do:"list"` /
`"close"` / `"minimise"` / `"focus"` manage windows). That action, the container's
own `open(target, app?)` tool, and the start-menu buttons all end up in the same
`openApp` — two rules when touching this path:

- **Open requests are queued on the container, not passed straight through.**
  `c.requestOpen(spec)` pushes to `pendingOpen` and emits `container-open`; the
  first of (a) the event reaching the app, or (b) `ensure()` creating the machine,
  drains it through `drain()`, guarded by a `draining` set so the two paths cannot
  both apply one request. `desktops.openSpec(id, spec)` is the synchronous form for
  callers that already hold a desktop.
- **The container registry's `emit` has to reach the host app.**
  `createContainers({emit})` is how `src/app.js` hears about toasts, focus, mounts
  and open requests; it forwards to `deps.emit` as well as its own subscribers.
  (It used to only notify its own — empty — `hooks` set, so every one of those
  events silently went nowhere.)

### The window-manager contract for apps

Two per-window hooks let an app behave like a real one. Set them on the object
`wm.open()` returns:

- **`win.beforeClose`** — `wm.close(win)` awaits it. Return `false` (or a promise
  resolving `false`) to cancel the close. The Editor uses it for its
  "unsaved changes — discard / keep editing" guard. `wm.close` is async for this
  reason; `closeAll` forces the close and skips the hook.
- **`win.onReuse`** — if the app is already open, `wm.open(app, opts)` calls
  `existing.onReuse(opts)` and focuses that window instead of opening a second
  one. Implemented by Editor (opens the requested path), Files (`select`/`go`),
  Notes (`openNote`), Browser (new tab), Preview (re-target + render) and
  Terminal (`runCmd`).

Every app is real. The rule for new ones: an app must act on the container's
actual filesystem, jobs, network or config and display the actual result — a
screen that only *looks* like it did something is a bug. Where an app needs a
prompt, use `ctx.ui.ask` / `ctx.ui.confirm` (they draw inside the window);
never `prompt()`/`confirm()`, because a native dialog freezes the whole preview.

### The desktop is a stacking context, and its taskbar stays honest

Two layout failures from this round, both with the same lesson — a desktop is
absolutely positioned inside a scrolling page, so its own coordinates and paint
order are not the page's.

- **A container popup must never escape into the page's stacking order.** The
  phone sidebar (`#sidebarEl`, z-index 40) was being painted *under* the desktop's
  menus and launcher. `.dt` was `position:absolute` with `z-index:auto`, which
  creates no stacking context, so its z-indexed children — the taskbar (6000), the
  start menu (8000), notifications (8500), the context menu (8700) and the
  launcher (8800) — competed with the page at the top level, and the sidebar lost.
  The fix is one line in `src/container.css`:
  `.dt{… z-index:0; isolation:isolate}`. Now every z-index inside a desktop is
  scoped to that desktop, and the page's own layers keep their order. **Keep the
  `isolation:isolate`** — without it, any new popup with a large z-index inside a
  container leaks out over the sidebar, the top bar and the dock again. Verified
  with `document.elementFromPoint` over the open phone sidebar (it returns only
  sidebar elements now) and by the menus and launcher still layering correctly
  inside a desktop.
- **The taskbar chip strip re-asserts itself after a mount.** `mountAll()` moves a
  machine's single desktop node into whichever card references it, and
  re-parenting an element with `overflow-x` resets its `scrollLeft` to 0. The strip
  has to re-run `showActiveTask()` (scroll the *active* chip into view) and
  `syncScroll()` (recompute the `more-l`/`more-r` fade flags) after that — and the
  old code only scrolled the active chip when it was off *one* side and only
  recomputed the flags from stale values, so the active chip could sit past the
  right edge while the strip still said "more to the left". `showActiveTask()` now
  always scrolls the active chip fully into view and always calls `syncScroll()`,
  `machine.sync()` calls it (with a 90 ms retry, because a freshly re-parented node
  has no layout yet), and `wm.showActive()` exposes it. Verified: with several
  windows open, the active chip is inside the strip and the fade side matches.

### The desktop takes a keyboard and a mouse

`setupInput()` (nested inside `createMachine` in `src/desktop.js` — it closes
over that machine's `wm`, so do **not** hoist it to module scope) gives every
desktop the controls a real one has:

- **Keyboard** — `ctrl/cmd+K` opens a launcher (filterable app list, plus
  tile-all / minimise-all / close-all / full screen; `↑`/`↓` + `Enter`), `alt+1…9`
  opens the nth app, `alt+Tab` cycles windows, `alt+W` (`ctrl+shift+W`) closes,
  `alt+M` minimises, `` ctrl+` `` opens a Terminal. `Esc` unwinds in order:
  launcher → context menu → notifications → start menu → (only then) the
  full-screen overlay. Esc inside a field never closes the overlay.
- **Mouse** — right-click on the wallpaper, a taskbar chip or a title bar opens a
  context menu (`openCtxMenu`, built from `windowItems`/`desktopItems`);
  middle-click a chip closes it; the wheel scrolls the chip strip.
- The desktop root is `tabIndex=-1` and takes focus on pointer-down so the keys
  land somewhere, but it never steals focus from an input, textarea or
  `contenteditable`.

### The apps, and what they really do

- **Files** (`src/apps/files.js`, `createFileManager`): breadcrumb + back/fwd/up,
  a **location bar** (⌖ / `ctrl+L` / `/`) that takes a path *as written in code*
  (`/css/style.css`) and reveals the file it means, **search** (scope: here /
  all; mode: name / text-contents, a content hit shows the matching line; a path
  pasted into it appears as a resolved row), **copy/cut/paste/duplicate**,
  **rename** (F2), a per-row **⋯** button and right-click menu (open ·
  open-in-editor · preview · copy · cut · paste · duplicate · rename · download ·
  **copy path as code** · compress · extract · properties · delete), inline new
  file/folder, drag-and-drop move, sort, a keyboard set, a status bar and a
  properties box (which shows both the `in code` and `web root` rows). Folders
  that are a web root wear a `[root]` badge.
- **Editor** (`src/apps/editor.js` over `src/editor.js`): file tree, tabs with a
  dirty dot, find/replace, go-to-line, a fuzzy file palette, a run console,
  format, save / **save-all** (Ctrl+⇧S), **undo/redo**, and a dirty-close guard.
  It asks for `rich: true`, so the pane is **Monaco** — line numbers, folding,
  bracket-pair colours, Ctrl+S save and Ctrl+Enter run — while the plain editor
  is what shows for the moment before Monaco has loaded and what remains if the
  CDN is unreachable (`src/monaco.js`; SPEC §14.2 explains why the workers had to
  be bootstrapped by hand).
  The public API matters to anything that embeds an editor:
  `setValue(v, keepCaret, resetHistory)`, `getValue()`, `undo()`, `redo()`,
  `canUndo()`, `canRedo()`, `historyInfo()`, `resetHistory()`, `scrollToLine()`,
  plus `highlight`/`langFromPath`/`createEditor`. **One editor, two engines:** six
  other call sites (the canvas and chart inline editors, markdown code blocks)
  keep the plain one on purpose. The plain editor's current-line band is
  `.ed-curline` (styled in `src/app.css`), positioned from line-height arithmetic
  against `ta.scrollTop`; every cursor path must call the editor's `fireCursor()`
  or the band stops tracking. Both engines remember a `scrollToLine` that arrives
  before the window has a size.
- **Notes** (`src/apps/notes.js`): real `.md`/`.txt` files, split markdown
  preview, autosave, per-note **⋯** menu (duplicate, reveal-in-files, F2/Ctrl+D
  rename), loads a file with `setValue(text, true, true)` so the editor's history
  restarts per document.
- **Browser** (`src/apps/browser.js`): `superFetch` → `srcdoc` iframe; tabs,
  history, bookmarks, downloads, back/fwd/reload/**stop**, find-on-page, zoom, and
  a **⋮** overflow menu; pages over 300 KB (`MAX_HTML`) are truncated with a note
  in the status bar. **Local pages run their own scripts** (`sandbox` gets
  `allow-scripts`; the status line says `· N scripts running`), so a page you
  wrote can load Tailwind from a CDN and animate itself — remote pages stay
  script-free, and their `<script>` tags are stripped before render. A page's
  `/css/style.css` resolves against the served web root (SPEC §13).
- **Calculator** (`APPS.calc` in `src/desktop.js`): own tokenizer +
  precedence-climbing parser (no `eval`), ~35 functions, DEG/RAD, memory,
  history tape, persists to `/home/user/.calc.json`. Modes: standard,
  scientific, programmer (bitwise ops, `0x`/`0b`/`0o` literals, live
  HEX/DEC/OCT/BIN readout) and converter (length/weight/temperature).
- **Minesweeper** (`APPS.mine` in `src/desktop.js`, in the launcher): the real
  game on `src/xp-assets/winmine/` art — safe first click, flood fill, flags,
  chording, 3 difficulties, best times in `/home/user/.minesweeper.json`.
- **XP desktop chrome** (`desktop.js` + `xp-theme.css` + `xp-icons.js`): desktop
  icons (My Computer, Documents, Recycle Bin with full/empty icon, IE,
  Notepad, Paint, Minesweeper, Terminal), two-column XP start menu (programs
  + places + Log Off/Turn Off), Run dialog (path/URL/command), log-off /
  welcome / shutdown screens. Delete in Files means move to `/.trash`
  (origins in `.origins.json`, restore/empty/delete-forever in the Bin);
  `filesApp` honours `opts.dir`. See SPEC §20. Interiors (SPEC 21): beige
  toolbars, white paper panes, XP buttons/fields, light Monaco (lapse-xp).

### The launcher does not list Canvas or Charts

`APP_ORDER` is the single list both the start menu (`.dtMenuGrid`) and the
`ctrl+K` launcher build from, and `canvas` and `chart` are deliberately **not** in
it. They are not apps a person opens on their own — they are two ways of showing
something that was *generated*: a canvas program or a chart spec. You meet them in
the transcript (the `canvas`/`chart` tool's display) or in a window on a container
when the AI opens one (`container {action:"app", app:"canvas"|"chart"}`, or the
container's own `open` tool).

They still exist in `APPS`, `APP_TITLE`, `GLYPH`, `WIN_DEFAULT` and the
per-app `key` map, and `openRequest`/`wm.open` still accept them — so:
**do not "tidy up" by deleting the app definitions.** Only `APP_ORDER` decides
what gets a launcher tile, and `APP_TITLE[w.app]` is what makes a canvas or chart
window appear in the taskbar (desktop.js's taskbar loop skips any window whose app
has no `APP_TITLE`). `alt+<n>` maps to `APP_ORDER[n-1]`, so the numbers shifted
when the two were removed — that is expected.

### A chart is drawn for its pane

`renderChart()` lays the chart out in SVG user units sized by `spec.width`/
`spec.height` (defaults 760x400), and its margins (title band, axis gutters) are a
fixed number of *those* units. Two consequences, both of which the app has to
respect:

- **The SVG must fill its box, not float in it.** `wrap()` used to emit
  `width="100%"` *and* `style="max-width:${W}px"` — so in a pane wider than 760 the
  chart stopped at 760 and left the rest empty. The inline cap is gone; the SVG is
  now just `width="100%"`, and `.chartwrap` still caps it at 100% in the
  transcript.
- **The chart has to be rendered at the size of the pane it is in.** `APPS.chart`
  measures its `view` element (minus padding) and passes that as the spec's
  width/height before calling `renderChart`, and re-renders on `ctx.onResize`
  (debounced). Matching the viewBox to the box is what makes the axes reach the
  edges with no letterboxing and crisp 1:1 text — `preserveAspectRatio` alone
  cannot do it, because a `meet` fit letterboxes whenever the aspects differ, and
  `none` would stretch the type. The first paint can run before the window is
  laid out, so it renders again at 70 ms if the pane had no width. `charts.js`'s
  clamps were widened (width 160..3000, height 120..2000) so a pane smaller than
  the old 320x220 floor is not snapped back to a letterboxed size.

The transcript chart is the other half of the same rule: it is pre-rendered at
tool time, dropped into a `.chartwrap`, and CSS lets it take 100% of the message
width (`height:auto` follows the viewBox aspect).

Layout rules that matter on a phone:

- `PHONE_W = 560`: a desktop narrower than that is in **phone mode** — one app at
  a time, full screen, the taskbar is the app switcher, `wm.focus` minimises the
  others. `wm.apply` is what sizes windows; `ctx.onResize(fn)` fires when a
  window's own box changes (only **one** callback per window — chain if needed).
- `.dtSplit` is the code-plus-output layout used by Canvas and Charts; the app
  adds `.stack` to it below 560 px so the panes stack instead of squeezing.
- A canvas with an `aspect` derives its height from its width (`opts.height` is a
  ceiling), so it keeps its proportions in whatever column it lands in.
- The Editor's status line and toolbar have `.dtCode.narrow` rules (in
  `src/container.css`) that let the status text wrap instead of clipping at
  390 px.

Performance rules (a phone runs all of this on one battery, on one thread):

- **A canvas that is not on screen must not draw.** `canvasProgram` parks its
  frame loop when `document.hidden`, when its canvas is detached, or when its box
  has no size (a `display:none` window), registers itself in the shared idle set,
  and a 450 ms reaper revives it when it comes back. It also only reassigns
  `canvas.width/height` when the size actually changed, and drops to 30 fps when a
  draw takes longer than 12 ms. Keep this behaviour in anything new and animated.
- Anything on a timer must check `win.el.offsetWidth > 3 && !document.hidden`
  before doing work (see the Monitor app).
- **Never rasterize the DOM in the page.** `snapdom(...).toCanvas()` and an
  SVG-`foreignObject` serializer both wedge this renderer hard (a filed platform
  bug). Capture canvases via the `vision` tool or `canvas.toDataURL()` only.
- The Browser truncates any page over 300 KB (`MAX_HTML` in `apps/browser.js`),
  with a note in its status bar: a huge document is parsed on the same thread as
  everything else and stalls the whole preview.

## Conversations, docks and shells

Each conversation owns its corner of the workspace:

- **its own folder.** A new chat is a new workspace: `createConvo()` allocates
  `/workspaces/<n>-<slug>` (a counter in `state.wsSeq`, slugged from the chat's
  title, "chat" until it has one) and stores it as `c.workdir`. The dock's Files
  pane and terminal start there (`convoDock`/`restoreDock` fall back to the
  workdir when the chat has no stashed dock), `workspaceDigest()` tells the model
  "your directory for this conversation is …", and the composer's uploads land in
  `<workdir>/uploads`. A conversation created before this rule has no `workdir`
  and is deliberately left where it was (`/`) — it keeps working, it just does not
  get the fresh folder. The file explorer, shell and container a *new* chat sees
  are therefore its own, while an old chat's are untouched.
- **its own shell session** — `convoShell(c)` in `src/app.js` builds one
  `createShell` per conversation (a shell is a cwd, an env and a history, so they
  are cheap). `activateConvo(id)` is the only way the active conversation changes:
  it stashes the outgoing chat's dock (folder, selection, shell cwd) and restores
  the incoming chat's. Without this, a `cd` in one chat moved the ground under
  another — including under a job still running there.
- **its own dock state** — `c.cwd`, `c.termOut` (capped scrollback),
  `c.termHist`, `c.filesDir`, `c.filesSel`.
- **its own machines** — `container.conv`; the sidebar lists them and
  `containers.list().filter(c => !c.conv || c.conv === activeId)` is the rule
  everywhere (an empty `conv` means "belongs to everyone", for machines made
  before conversations owned them).
- the agent follows the conversation it is working for, not the one on screen:
  `tools` receives `shellFor()`, `shellSync()` and `activeCwd()`, and
  `activeConvoId()` prefers `runConvo` while a run is in flight.

### About (and the feedback channel)

The dock's **About** tab (`data-pane="about"`, mounted lazily by `mountAbout()`)
is where a stranger learns what LapseAI is: the logo, `ABOUT_BLURB`, a live facts
grid (machines, files, tools, conversations), the public generator link with a
copy-share-link button, the collapsed manual, and an embedded
`comments-plugin` board for feedback and support chat — `#commentsCtnEl`, filled
by `mountComments()` from `comments` + `commentOptions` (both passed into
`startApp` from the `main.pjs` import). The channel is `lapseai-feedback`, and the
pane is styled dark to match the dock. The channel is **public**; the admin
password is not in the source — `commentOptions` carries only its SHA-256
(`adminPasswordHash`), and unlocking is done by clicking the box and pressing
`ctrl+L`/`cmd+L`.

## The live layer (server-plugin)

`src/live.js` (client) + the `x-server-plugin` script in `index.html` (server).
The server is a **registry**, never a runner: which machines a conversation has,
which connection is running each job, and how many tabs are on the topic. A job
is leased to one connection; a lease with no heartbeat for 30 s, or whose holder
is gone, is claimable, and a connection's close publishes `orphan` for the jobs
it held. The app turns `orphan` into a resume for an agent job
(`liveOrphan()` → `c.resumeJob()`), and says so for anything else.

Two rules that are not negotiable — the unsaved preview runs the server script on
the page's own thread, and an unbreakable loop there wedges the entire editor tab
(see SPEC §16.5):

1. **Nothing runs inside a socket callback.** Frames in are queued and handled
   from a task; frames out are queued and flushed from a task. A callback never
   re-enters the emulator and never touches the DOM.
2. **Every loop in the server script is bounded** by a constant, the durable blob
   is written with one bulk `state.set()` and the length last, and handlers are
   wrapped.

The layer is **off in the editor preview** (`auto: !window.generatorIsUnsaved`)
because the preview's server state dies on the next reload anyway — the badge
reads `preview — not registered`. In production it connects by itself. For
testing: `LapseAI.live.go()` forces it, `LapseAI.live.status()` reports it,
`?live=0` disables it, and clicking the badge retries after a failure.

Its durable layout, if you ever need to change it: `state[0..3]` is a big-endian
`u32` byte length, and `state[4..]` is the JSON of `{v, rev, cs:{id:record}}`
stored as UTF-16 code units, low byte first (there is no `TextEncoder` in the
server runtime). Records cost ~1 KB each because every field is capped; the
least-recently-seen one is evicted at 200.

## Persistence

- conversations + settings → `kv-plugin`, folder `lapseai`, key `state`
- filesystem → `kv-plugin`, folder `lapseaiFs`
- both are browser-local; nothing is uploaded unless the user uploads it.

`getConfig()` in `main.pjs` is read once at boot; most of it is also
editable live in Settings, and the live value wins.

One caveat worth knowing: two tabs of the same generator share one kv, so their
`saveState()` writes clobber each other (conversations and containers from
whichever tab saved last win). Prefer one tab. The live layer keeps the two tabs
from *running the same job twice* (a job is leased to one connection) and hands a
job over when the tab holding it goes away — but it does not merge kv, so the
"prefer one tab" advice stands.

## Editing notes

- perchance list items in `main.pjs` are templates: avoid literal `[` `]` `{` `}`.
- Multi-line template literals do **not** survive the `main.pjs` function parser —
  build multi-line strings with `[...].join("\n")` there. (`src/*.js` can use
  template literals freely.)
- `window.LapseAI` exposes everything for testing from the console:
  `{ send, stop, renderMessages, runAgent, getState, vfs, tools, agent,
  containers, live, shell, shells, files, desktops, openDock, closeDock,
  restoreDock, activateConvo, liveEvent, activateTool, event, asks }` —
  `desktops`, `shell`, `shells`, `files` and `liveEvent` are functions/getters,
  `containers.list()` / `containers.remove(id)` are async (`remove` is slow: kick
  it off and poll rather than awaiting it inside one eval), and `event(evt)` /
  `asks.answer(id, value)` are how a test drives the desktop event stream and the
  interactive `ask_user` card.
- **Do not mount desktops from a MutationObserver that fires on everything.** The
  transcript's mount observer must filter to structural changes only, because
  mounting a desktop mutates the DOM the observer is watching — an unfiltered
  observer queued another mount forever and wedged the preview.
- **Never do socket work in a socket callback**, and never connect the live layer
  in the editor preview: the preview's server emulator shares the page's thread,
  and the first version of `src/live.js` wedged the whole tab (every tool call
  timed out, including file reads) while it was still connecting. SPEC §16.5.
- The shell and the tools must stay in agreement about errors: tools return
  `{text}` and the agent reads the text, so a tool must never throw — it should
  return a message the model can act on.
- Native `confirm()` / `prompt()` block the entire preview (and freeze every
  eval until the user taps the dialog) — that is why every prompt goes through
  `src/dialog.js`.
- **Do not full-page `capture()` the app once the About pane has mounted its
  comments iframe.** The cross-origin embed wedges the snapshot helper (and the
  page with it) — recover with `page_refresh`. Capture a subtree, or use the
  `vision` tool's `selector`.
