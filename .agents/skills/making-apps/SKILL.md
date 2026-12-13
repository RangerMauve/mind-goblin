---
name: making-apps
description: Guide for creating local web apps in src/web/apps/. Use when asked to build, add, or extend a local web app served by the mind-goblin web server.
---

# How to Create a Local Web App

Local apps are single-page HTML files served by the mind-goblin web server. They live in `src/web/apps/` and are accessible at `/apps/<name>` in the browser. No frameworks, no build step — just plain HTML/CSS/JS.

### 1. Create the File

Create a new `.html` file in `src/web/apps/` (e.g., `timer.html`). The URL will be `/apps/timer` (the server auto-appends `.html` if the path doesn't already end in one).

### 2. Use the Fragment Structure

Apps are **fragments** — no `<!doctype>`, `<html>`, `<head>`, or `<body>` tags. The Agregore browser provides those wrappers. Structure:

```html
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>my app</title>
<style>
  @import url("agregore://theme/style.css");
  /* app-specific styles */
</style>
<!-- app markup -->
<script>
  // app logic
</script>
```

### 3. Import the Theme

Always include `@import url("agregore://theme/style.css");` as the first line in `<style>`. This gives the app the user's Agregore theme (fonts, colors, dark mode). Add minimal app-specific styles after it.

### 4. Persist with localStorage

For state that should survive reloads, use `localStorage`. Use a namespaced key:

```javascript
const KEY = "mindgoblin.web.<appname>";
let data = JSON.parse(localStorage.getItem(KEY) ?? "[]");

function save() {
  localStorage.setItem(KEY, JSON.stringify(data));
}
```

### 5. Keep It Minimal

- **Single file.** All HTML, CSS, and JS in one file. No separate CSS/JS files.
- **No frameworks.** No React, Vue, Svelte, jQuery. Vanilla DOM APIs only.
- **No external dependencies.** No CDN links. Everything self-contained.
- **Exception: shared libraries.** Importing the shared frontend ESM libraries served at `/lib/*.js` (from `src/web/lib/`, e.g. `markdown.js`/`vdom.js` for rendering markdown) is allowed and preferred over duplicating logic. Use `<script type="module">` and `import { ... } from "/lib/<name>.js"`.
- **Minimal styling.** Use the theme import for base styling. Only add what the app specifically needs. Flexbox/grid for layout. No CSS frameworks.
- **Semantic markup.** Use `<main>`, `<header>`, `<footer>`, `<article>`, `<section>`, `<nav>` over generic `<div>`s. Use `<span>` for inline labels, not `<div>`. Use `<ul>`/`<ol>` for lists, `<button>` for actions, `<form>` when collecting input. Structure should be meaningful to screen readers and the DOM inspector.

### 6. Lint After Every Change

After creating or modifying an app file, **always run `npm run lint`** to verify correctness. This checks:

- HTML structure rules (duplicate IDs, missing alt text, a11y, etc.)
- JavaScript inside `<script>` tags (undefined vars, unused vars, syntax errors)
- Prettier formatting
- TypeScript types (unrelated, but part of the lint pipeline)

Fix any errors before the app is considered done. Common gotchas:

- `no-undef`: Browser globals are configured, but check for typos (`loclStorage`)
- `no-duplicate-id`: Each `id` must be unique in the file
- `require-img-alt`: Every `<img>` needs an `alt` attribute
- `require-title`: The `<title>` tag is required (it's in the fragment)

### 7. Verify It Serves

The web server (`node src/cli.js web`) automatically discovers all `.html` files in `src/web/apps/`. The index page at `/apps` lists them. No server code changes needed — just drop the file in the folder.

### 8. Link the User to the App

After creating or modifying an app, include a markdown link in your response so the user can open it directly: `[view it here](/apps/<name>.html)` (relative URL, no host/port).

### Summary Checklist

- [ ] File is in `src/web/apps/`
- [ ] Fragment structure (no `<!doctype>`, `<html>`, `<head>`, `<body>`)
- [ ] Theme imported: `@import url("agregore://theme/style.css");`
- [ ] Single file, no frameworks, no CDN deps
- [ ] localStorage with `mindgoblin.web.` namespaced key (if state needed)
- [ ] `npm run lint` passes with zero errors
- [ ] Response links the user: `[view it here](/apps/<name>.html)`

