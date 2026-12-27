# @stewpot/manage

> ⚠️ **DISCLAIMER**: @stewpot/manage is under active development. Data safety
> can't be guaranteed. Use at your own risk. Don't store important data in this
> app.

Manage just about anything. Regardless if you manage photos, videos, markdown,
html, css or js `@stewpot/manage` can handle it!

## Getting Started

To get started, you need to create an app instance. Then create default export
of that instance.

```ts
// main.ts
import createApp from "@stewpot/manage";
const app = await createApp({ meta: import.meta });
export default app;
```

Now you can run the app with `deno serve main.ts`.

```bash
deno serve -RWN main.ts
deno serve: Listening on http://0.0.0.0:8000/
```

Network access may be needed to fetch the shared design assets when running from
published packages.

It's also possible to use `createServer()` API for running the manage app.

```ts
// main.ts
import app, { createServer } from "@stewpot/manage";
const handler = await app({ meta: import.meta });
const options: Deno.ServeTcpOptions = {
  port: 3000,
};
await createServer(handler, options);
```

Then starting the server with `deno -RWN main.ts`.

## Site builds

Manage can run a configured build adapter from the **Build** page. The built-in
Lume adapter runs `deno task lume` from the directory containing the app
entrypoint passed in `meta`. Add a `lume` task to that project's `deno.json`,
then opt in when creating the app:

```ts
import createApp, { lumeBuildAdapter } from "@stewpot/manage";
const app = await createApp({ meta: import.meta, build: lumeBuildAdapter });
export default app;
```

The server process must have permission to run Deno (for example,
`--allow-run=deno`). Builds are never started automatically, and the page does
not accept command text. Custom adapters implement the exported `BuildAdapter`
interface and receive the project root, published document snapshot, a temporary
directory containing static HTML pages, an abort signal, and a function for
writing output. For example:

```ts
import type { BuildAdapter } from "@stewpot/manage";

const adapter: BuildAdapter = {
  name: "Custom builder",
  async build({ projectRoot, documents, documentsDirectory, signal, write }) {
    if (signal.aborted) return;
    write(`Building ${documents.length} published pages from ${projectRoot}\n`);
    // Invoke the project's trusted build logic and write its output here.
    // Include documentsDirectory as an input to that build.
  },
};

const app = await createApp({ meta: import.meta, build: adapter });
```

The interface and built-in adapter are exported from the package entrypoint.

## Document block editor

Open **Documents** to create and edit documents. Documents support heading,
Markdown, text, media, file, and code blocks. Each block can be edited or
deleted. Use the block outline to navigate and drag blocks into a new order, or
use the move buttons. Drag-and-drop and live previews are added when JavaScript
is available; the forms and move buttons continue to work without JavaScript.
Markdown preview renders raw HTML as text rather than executing it.

## Publishing documents

Each document has a public path such as `/about/`. New documents default to
drafts and receive a path suggestion from the title; the path remains unchanged
when the title is edited. Only published documents are included in a build.
Existing records without a path are treated as if their current title supplied
the path until they are next saved.

Configure a build adapter when creating the app to enable the **Build** page.
The adapter receives a document snapshot and a temporary directory containing
static HTML pages (`/` becomes `index.html`, `/about/` becomes
`about/index.html`). It can incorporate that directory into the project's build
without Manage writing generated pages into the project's source tree:

```ts
import createApp from "@stewpot/manage";

const app = await createApp({
  meta: import.meta,
  build: {
    name: "My site builder",
    async build({ projectRoot, documents, documentsDirectory, signal, write }) {
      write(
        `Building ${documents.length} published page(s) from ${projectRoot}\n`,
      );
      // Consume documentsDirectory in the project's build pipeline.
    },
  },
});
export default app;
```

Manage owns one document collection and one build configuration per app. A
first-class Site model is deferred until an app needs multiple independent
domains, themes, output targets, or document collections. Custom adapters should
treat `documentsDirectory` as read-only input and honor the abort signal.

## Component library

The UI uses server-rendered Vento partials, shared CSS utilities, and native
light-DOM Custom Elements for optional interactive enhancements. Reusable
template includes live under `templates/components/`:

```vento
{{ include "components/field.vto" { id: "name", name: "name", label: "Name", type: "text", required: true } }}
{{ include "components/notice.vto" { text: message, variant: "notice--success", role: "status" } }}
```

The field partial accepts `id`, `name`, `label`, and `type`, plus optional
`value`, `required`, `placeholder`, and `hint`. Notices accept `text`, `role`,
and an optional styling `variant`. The `.card` class and form-field styles live
in `assets/global.css`; shared design tokens are in `@stewpot/design`.

The management interface shares the reader's paper palette and typography from
the repository's `shared-assets/` directory. It responds to the browser's light
or dark color preference and adapts its navigation and editor layout to smaller
screens.

`<block-preview>` enhances a block editor form marked `data-block-editor` with a
sibling `[data-block-preview]`. Its optional `preview-url` attribute overrides
the Markdown preview endpoint. It dispatches the bubbling
`manage:block-preview-updated` event with `detail.blockType`. Markdown preview
is rendered by the server; other previews use DOM text and validated HTTP(S)
URLs.

`<block-ordering>` enhances the existing `[data-block-outline]` and
`[data-block-list]` markup. Its optional `order-url` attribute overrides the
order form endpoint. After saving a drag-and-drop reorder, it dispatches the
bubbling `manage:block-order-saved` event with `detail.order`, the ordered block
IDs. Native move buttons remain available. Both elements reuse server-rendered
light DOM; essential content and form submissions must continue to work when
JavaScript is unavailable.

## Data safety

The application does not currently create or verify backups automatically. Until
automated backup and recovery are available, stop the server before making a
backup or restoring data. Copy both KV database files together; by default these
are `database/sessions.db` and `database/kv.db` in the server's working
directory. If you configured custom paths, use those paths instead. Store
backups somewhere protected and verify that the application starts and the
expected documents are present after a restore.
