# AkashicGrimoire UI

`pocket.host.config.ts` names the host the application builds for (`host`)
and the application (`app`): its entry, framework, viewport and features.
**Application compilation produces the bundle `dist/ui.pkb`.** The
program's native build consumes that bundle or installs it beside a compatible
runtime.

```sh
bun install
bun run check
bun run compile
```

**`bun run dev` runs the application in the browser** at the host's viewport,
and compiles and restarts it when a file it was compiled from changes
(`pocket dev`).
