// @title 阿卡西魔典 · AkashicGrimoire
import { Show } from "solid-js";
import { mountPocketUI } from "@pocketjs/framework/ui";
import App from "./app.tsx";
import { fontsReady, installFonts } from "./fonts.ts";
import { AKASHIC_THEME } from "./theme.ts";

mountPocketUI({
  theme: AKASHIC_THEME,
  children: () => {
    installFonts();
    return (
      <Show when={fontsReady()}>
        <App />
      </Show>
    );
  },
});
