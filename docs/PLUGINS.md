# Plugins

A plugin is a small JavaScript program that adds something to a galaxy: a command, a block in notes, a panel, a layer on
the Star Map. The API has the shape of Obsidian's, so a small plugin made for Obsidian can run as it is. A large one
usually cannot: see [What does not work](#what-does-not-work).

A complete example that uses every part is in [`docs/examples/plugins/reading-time`](examples/plugins/reading-time).

## Installing one

1. Open **Galaxy settings**, or the settings of a cluster to install it for all its galaxies.
2. Under **Plugins**, press **Install a plugin...** and choose its `manifest.json` and `main.js` together.
3. Read what it may do, take away what you do not want, and press **Install**.

Only owners install, turn off and remove plugins. Everybody else sees which ones there are and what they may do, and can
turn all plugins off for their own browser. Installing a plugin with the same `id` replaces the older version and keeps its
settings. HELIOS never updates a plugin by itself.

## The package

`manifest.json`:

```json
{
  "id": "reading-time",
  "name": "Reading time",
  "version": "1.0.0",
  "author": "Ada",
  "description": "How long a star takes to read.",
  "permissions": ["read", "ui"],
  "hosts": []
}
```

`main.js` is one CommonJS file, as the build of an Obsidian plugin makes it:

```js
const { Notice, Plugin } = require('obsidian'); // require('helios') gives the same

module.exports = class extends Plugin {
  async onload() {
    this.addCommand({ id: 'hello', name: 'Say hello', callback: () => new Notice('Hello') });
  }
};
```

A `main.js` can be up to 2 MB. There are no other files: put the rules of a `styles.css` in a snippet, under "Themes and
snippets".

## Permissions

| Permission | What it allows |
| --- | --- |
| `read` | the titles, text, tags, links and properties of every star in the galaxy |
| `write` | light, change, rename and delete stars, **as whoever is using the plugin**: for a viewer these calls fail |
| `ui` | commands, blocks, panels, settings, messages, windows and layers on the Star Map |
| `network` | requests to the sites in `hosts`, and to no other |

HELIOS checks the permission on every call. A plugin that does not name `permissions` was made for Obsidian: HELIOS looks at
what its code seems to need, and leaves the choice to the owner.

`network` needs at least one name in `hosts`, such as `api.example.com`. Requests go through HELIOS: over https only, not to
addresses on the local network, without following redirects, at most 1 MB and 15 seconds each, and 60 a minute per person.
A plugin with `read` and `network` can send what it reads to those sites. Allow the two together only when you trust it.

## What a plugin can add

| | How | Where it appears |
| --- | --- | --- |
| Command | `addCommand({ id, name, callback })` | "Warp to..." |
| Command for the text | `addCommand({ id, name, editorCallback(editor, view) })` | "Warp to...", in Edit and Split |
| Block | `registerMarkdownCodeBlockProcessor('chart', (source, el, ctx) => {})` | a ` ```chart ` block, in Read and Split |
| Change to a page | `registerMarkdownPostProcessor((el, ctx) => {})` | every note, in Read and Split |
| Suggestions | `registerEditorSuggest(new MySuggest(app))` | while you type |
| Panel | `addPanel({ id, title, draw(el, star) })`, or `registerView()` with an `ItemView` | next to a star, under its links and tags |
| Settings | `addSettingTab(new MyTab(app, this))` | "Settings" next to the plugin in Galaxy settings |
| Layer on the Star Map | `addMapLayer({ id, name, stars })` | a box above the map |
| Message, window | `new Notice(text)`, `class extends Modal` | |

`addPanel` and `addMapLayer` are only there in HELIOS. `stars` is a function that gives a list of
`{ star, color, label }`: each of those stars gets a ring, and its card the label.

`loadData()` and `saveData()` keep the settings, up to 100 KB of JSON. They are the same for everybody in the galaxy:
everybody can read them, so **never put a password in them**, and only owners can save them.

## Reading and writing stars

Everything goes through the live document, so open tabs follow, History keeps the older version, and typing by others is kept.

As in Obsidian, where a star is a file and its path is `Sector/Title.md`:

- `app.vault`: `getMarkdownFiles`, `getAbstractFileByPath`, `read`, `cachedRead`, `create`, `modify`, `append`, `process`,
  `rename`, `delete`, `trash`, and `on('create' | 'modify' | 'delete' | 'rename')`
- `app.metadataCache`: `getFileCache` (`frontmatter` and `tags`), `getFirstLinkpathDest`, `resolvedLinks`, and `on('changed')`
- `app.fileManager`: `processFrontMatter`, `renameFile`, `trashFile`, `generateMarkdownLink`
- `app.workspace`: `getActiveFile`, `getActiveViewOfType(MarkdownView)`, `activeEditor`, `openLinkText`, and `on('file-open')`
- an `Editor` with `getValue`, `setValue`, `getLine`, `setLine`, `getSelection`, `replaceSelection`, `replaceRange`,
  `getCursor`, `setCursor`, `setSelection` and so on. It works on the text as it was when the command started, and what
  it changes is put in the right place when somebody typed meanwhile.

Or shorter, with `stars` from `require('helios')`:

```js
stars.list()                          // [{ id, title, path, tags, properties, createdAt, changedAt }]
stars.current()                       // the id of the star that is open, or null
await stars.read(id)                  // its text
await stars.write(id, text)           // only the part that differs is changed
await stars.append(id, text)
await stars.light('Planets/Saturn', text)
await stars.rename(id, 'Moons/Titan')
await stars.remove(id)                // to Wreckage
await stars.setProperty(id, 'status', 'done')
await stars.links()
await stars.tags()
stars.open('Saturn')
```

Also there: `Setting`, `MarkdownRenderer`, `MarkdownRenderChild`, `Component`, `requestUrl`, `request`, `parseYaml`,
`stringifyYaml`, `debounce`, `normalizePath`, `registerEvent`, `registerInterval`.

## What does not work

A plugin has no access to the real page. `el` is a light copy of an element, and HELIOS draws what the plugin puts in it. These
fail, most of them with a message that says so:

- `registerEditorExtension` and everything of CodeMirror. Use `registerEditorSuggest`, or a command with `editorCallback`.
- `innerHTML` with markup, and `insertAdjacentHTML`. Use `createEl()`. Plain text works.
- Drawing on a `<canvas>`. Use `createSvg()`.
- Node and Electron: `require('fs')`, `child_process` and other modules that are not in `main.js`.
- `eval` and `new Function`.
- `app.vault.adapter`, `registerExtensions`, and files that are not stars.
- `fetch`, `XMLHttpRequest` and `WebSocket`. Use `requestUrl`, with the `network` permission.
- Sizes and positions of elements, and most events besides clicks, keys and fields.

These are accepted and do nothing: icons (`setIcon`, `addIcon`), the status bar, and places in the workspace (`getLeaf` opens a
star where you are). A ribbon icon becomes a command.

Pictures from other sites are not loaded, a link to another site first shows its address, and a password field is shown as a
text field.

Plugins do not run on read-only pages, for scripts with a token, or in a galaxy that is opened without a connection. Blocks
and changes to a page are not shown in Edit. A note of more than 20,000 elements is shown without the changes of plugins.

### Which plugins made for Obsidian run

A plugin that is made of commands, blocks, changes to a page, panels, settings and suggestions has what it needs. A plugin that
changes the editor, opens views of its own in the workspace, or uses Node does not. Most of the well-known ones do at least one of
those. Of 22 that were tried as they were, 3 started without a problem (Calendar, Advanced URI and Update time on edit), and that does
not mean that all of each works: what uses the library `moment`, which HELIOS does not have, says so when it is used.

HELIOS does the work of some of them itself, with the same notes: tables and lists of Dataview, the dates and repeats of Tasks, the boards of
Kanban, daily, weekly and monthly stars, and templates.

## How it is kept apart

- The code runs in a Web Worker, in a frame that has no site of its own (`sandbox="allow-scripts"`) and a content policy
  that allows no connection at all. It cannot reach the page, the session, the storage of the browser or the network.
- It talks to HELIOS through messages only. `src/client/js/galaxy/plugin-host.js` checks the permission of each, and the server checks
  what the person may do, as for any other change.
- What it shows is built by HELIOS from a list of allowed elements, attributes and styles (`src/client/js/galaxy/plugin-view.js`),
  and stays within its own box.
- A plugin that does not answer for a while, sends too much, or shows more than 5,000 elements is stopped. The page goes on.
- HELIOS keeps a SHA-256 hash of each package, and shows the start of it in the settings. A package that no longer matches is
  not handed out.
- Turning a plugin off stops it in every open tab at once.

What this does not protect against: a plugin that may change stars can change them badly. Everything it changes is in History,
and everything it deletes is in Wreckage, under the name of whoever was using it.
