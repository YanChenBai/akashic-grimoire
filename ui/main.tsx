// @title 阿卡西魔典 · AkashicGrimoire
import { mountPocketUI } from "@pocketjs/framework/ui";
import App from "./app.tsx";
import { installFonts } from "./fonts.ts";
import { AKASHIC_THEME } from "./theme.ts";

mountPocketUI({
  theme: AKASHIC_THEME,
  fixedTheme: true,
  children: () => {
    installFonts();
    return <App />;
  },
});
