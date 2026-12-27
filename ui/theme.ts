// Warm Terraria Parchment & Leather 3D Pixel-Bevel Theme for PocketUI.
import { CLASSIC_THEME, type Bevel, type Paint, type Part, type PartState, type Theme } from "@pocketjs/framework/ui";

const BTN_RAISED: Bevel = {
  outerLight: "#5a381d",
  outerDark: "#2b1609",
  innerLight: "#fffbf0",
  innerDark: "#b58d59",
  width: 1,
};

const BTN_PRESSED: Bevel = {
  outerLight: "#2b1609",
  outerDark: "#5a381d",
  innerLight: "#a67e4b",
  innerDark: "#f5e6c4",
  width: 1,
};

const BTN_DARK_RAISED: Bevel = {
  outerLight: "#3b1d0c",
  outerDark: "#1c0b04",
  innerLight: "#ffffff44",
  innerDark: "#00000044",
  width: 1,
};

const CARD_RAISED: Bevel = {
  outerLight: "#8f673c",
  outerDark: "#5a381d",
  innerLight: "#fffdf7",
  innerDark: "#d4bc92",
  width: 1,
};

const CARD_ACTIVE: Bevel = {
  outerLight: "#9e2a2b",
  outerDark: "#6e1718",
  innerLight: "#fffdf7",
  innerDark: "#e3b8b8",
  width: 1,
};

const FIELD_SUNKEN: Bevel = {
  outerLight: "#5a381d",
  outerDark: "#8f673c",
  innerLight: "#c9b086",
  innerDark: "#fffdf7",
  width: 1,
};

function paintAkashic(part: Part, s: PartState): Paint {
  if (part === "button") {
    const dark = s.variant === "filled";
    return {
      fill: dark ? "#9e2a2b" : "#f5e6c8",
      bevel: s.pressed ? BTN_PRESSED : dark ? BTN_DARK_RAISED : BTN_RAISED,
      shadow: s.pressed ? 0 : 1,
      nudge: s.pressed ? [1, 1] : undefined,
    };
  }
  if (part === "card") {
    return {
      fill: s.selected ? "#fffdf7" : "#faf0d7",
      bevel: s.selected ? CARD_ACTIVE : CARD_RAISED,
      shadow: 1,
    };
  }
  if (part === "well") {
    return {
      fill: "#fffaf0",
      bevel: FIELD_SUNKEN,
    };
  }
  return CLASSIC_THEME.paint(part, s);
}

export const AKASHIC_THEME: Theme = {
  ...CLASSIC_THEME,
  id: "akashic",
  label: "阿卡西魔典",
  scheme: "light",
  color: {
    ...CLASSIC_THEME.color,
    canvas: "#fe01fe",
    surface: "#f2e2be",
    raised: "#fffaf0",
    selected: "#ebd6ae",
    line: "#9c7446",
    accentFill: "#9e2a2b",
    onAccent: "#fff8eb",
    text: "#362010",
    muted: "#6e4c2e",
    faint: "#8c6438",
    accent: "#9e2a2b",
    good: "#2f6e49",
    warn: "#a36617",
    bad: "#9e2a2b",
  },
  paint: paintAkashic,
};
