// @title 阿卡西魔典 · Akashic Grimoire
import { installRuntimeText, mountPocketUI } from "@pocketjs/framework/ui";
import App from "./app.tsx";
import { rasterAtlasBytes } from "./bridge.ts";
import { AKASHIC_THEME } from "./theme.ts";

mountPocketUI({
  theme: AKASHIC_THEME,
  children: () => {
    // Dynamic CJK runtime text powered by Rust fontdue + Windows Microsoft YaHei (@2x Retina)
    installRuntimeText({
      density: 2,
      capacity: 4096,
      transport: {
        atlas: async (req) => {
          return rasterAtlasBytes(req.text, req.px, req.bold, req.density, req.slot);
        },
      },
    });
    return <App />;
  },
});
