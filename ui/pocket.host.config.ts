import { defineHostConfig } from "@pocketjs/framework/host-config";

export default defineHostConfig({
  host: "./pocket.host.json",
  app: {
    id: "dev.akashic.grimoire",
    title: "阿卡西魔典 (AkashicGrimoire)",
    version: "0.0.1",
    entry: "main.tsx",
    output: "akashic-grimoire",
    framework: "solid",
    viewport: { logical: [1080, 760], presentation: "native" },
    features: [
      "display.viewport.live",
      "text.glyphs.baked",
      "text.glyphs.runtime",
      "input.buttons",
      "input.pointer",
      "input.scroll",
      "input.text",
    ],
  },
});
