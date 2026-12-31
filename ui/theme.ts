// 魔典的外观。组件只写 part="card" variant="<名字>"，颜色、立体边、切角和选中态都在这里。
import {
  CLASSIC_THEME,
  type Bevel,
  type GlyphArt,
  type GlyphName,
  type Ink,
  type Layer,
  type Paint,
  type Part,
  type PartState,
  type Theme,
} from "@pocketjs/framework/ui";
import { THEME_FACES } from "./fonts.ts";

const RAISED: Bevel = { outerLight: "#5a381d", outerDark: "#2b1609", innerLight: "#fffbf0", innerDark: "#b58d59", width: 1 };
const PRESSED: Bevel = { outerLight: "#2b1609", outerDark: "#5a381d", innerLight: "#a67e4b", innerDark: "#f5e6c4", width: 1 };
const RED_RAISED: Bevel = { outerLight: "#3b1d0c", outerDark: "#1c0b04", innerLight: "#ffffff44", innerDark: "#00000044", width: 1 };
/** 正文里的条目：描边浅一级，免得一行字里跳出一排黑框。 */
const SOFT: Bevel = { outerLight: "#8a6238", outerDark: "#6b4524", innerLight: "#fffbf0", innerDark: "#cdb083", width: 1 };
const FIELD: Bevel = { outerLight: "#5a381d", outerDark: "#8f673c", innerLight: "#c9b086", innerDark: "#fffdf7", width: 1 };

const ON_RED: Partial<Ink> = { text: "#fff8eb", muted: "#ecc9a4", faint: "#e8b9a0", good: "#bfe3b4", bad: "#ffd27a", warn: "#ffd27a", accent: "#e8b959" };
const ON_GREEN: Partial<Ink> = { text: "#fff8eb", muted: "#d5e6c8", faint: "#c5dabd", good: "#d5e6c8", bad: "#ffd27a", warn: "#ffd27a", accent: "#e8d9a0" };
const ON_BROWN: Partial<Ink> = { text: "#fff8eb", muted: "#e8d3ac", faint: "#dcc6a4", good: "#bfe3b4", bad: "#ffd27a", warn: "#ffd27a", accent: "#e8b959" };
const ON_PLATE: Partial<Ink> = { text: "#f4dfae", muted: "#b99a6b", faint: "#8f7450", good: "#9fd0a8", bad: "#ff9d8a", warn: "#e8b64a", accent: "#d4a03a" };

/** 四角各挖掉 n×n 的切角框：一横一竖两块叠出来。 */
const notch = (n: number, inset: number, fill: string): Layer[] => [
  { l: inset, t: n, r: inset, b: n, fill },
  { l: n, t: inset, r: n, b: inset, fill },
];
/** 只切上面两角的书签，每级退 1px。 */
const bookmark = (inset: number, fill: string): Layer[] => [
  { l: inset, t: inset + 2, r: inset, b: 0, fill },
  { l: inset + 1, t: inset + 1, r: inset + 1, h: 1, fill },
  { l: inset + 2, t: inset, r: inset + 2, h: 1, fill },
];
/** 凸起的书签：光从左上来，上边和左边亮，右边和底边暗。 */
const tabBevel = (shine: string, light: string, shade: string): Layer[] => [
  { l: 3, r: 3, t: 1, h: 1, fill: shine },
  { l: 2, r: 3, t: 2, h: 1, fill: light },
  { l: 1, w: 2, t: 3, b: 0, fill: light },
  { r: 1, w: 2, t: 3, b: 0, fill: shade },
  { l: 3, r: 1, b: 0, h: 2, fill: shade },
];
const lineTop = (at: number, side: number, fill: string, h = 1): Layer => ({ l: side, r: side, t: at, h, fill });
const lineBottom = (at: number, side: number, fill: string, h = 1): Layer => ({ l: side, r: side, b: at, h, fill });
const nudged = (s: PartState): Pick<Paint, "nudge"> => ({ nudge: s.pressed ? [1, 1] : undefined });

type Look = Paint | ((s: PartState) => Paint);

const LOOKS: Record<string, Look> = {
  // ---- 底 ----
  plate: {
    fill: "#3b2416",
    border: "#1f1008",
    ink: ON_PLATE,
    under: [lineTop(1, 1, "#6b452a"), lineBottom(1, 1, "#28170c", 2)],
  },
  /** 侧栏的木框，四角金钉。 */
  shelf: {
    fill: "#c6a570",
    border: "#4a2c17",
    borderWidth: 2,
    under: [
      { l: 2, t: 2, r: 2, b: 2, border: "#9c7446" },
      { l: 5, t: 5, w: 5, h: 5, fill: "#d4a03a" },
      { r: 5, t: 5, w: 5, h: 5, fill: "#d4a03a" },
      { l: 5, b: 5, w: 5, h: 5, fill: "#d4a03a" },
      { r: 5, b: 5, w: 5, h: 5, fill: "#d4a03a" },
    ],
  },
  well: { fill: "#d9bf8e", border: "#a98350", under: [lineTop(1, 1, "#b9955f", 2)] },
  sheet: { fill: "#f8ecce", border: "#b08d5c", under: [lineTop(1, 1, "#ffffff"), { l: 0, r: 0, b: -2, h: 2, fill: "#b8965f" }] },
  panel: { fill: "#fbf1d9", border: "#4a2c17", borderWidth: 2, under: [{ l: 0, r: 0, b: -3, h: 3, fill: "#00000020" }] },
  panelHead: { gradient: ["#5e3b21", "#5e3b21"], under: [lineTop(0, 0, "#8a6040"), lineBottom(0, 0, "#d4a03a", 2)], ink: { ...ON_BROWN, text: "#fff1d6", muted: "#d9b98a" } },
  footer: { fill: "#ecd9b0", under: [lineTop(0, 0, "#cbab75")] },
  popover: { fill: "#f8ecce", border: "#3b2416", borderWidth: 2, under: [{ l: 0, r: 0, b: -4, h: 4, fill: "#00000033" }] },

  // ---- 侧栏条目 ----
  entry: (s) => {
    if (s.selected) {
      return {
        under: [
          ...notch(2, 0, "#3b0f0e"),
          ...notch(2, 1, "#8b2323"),
          { l: 1, t: 2, b: 2, w: 3, fill: "#d4a03a" },
          { l: 4, t: 1, b: 1, w: 1, fill: "#641617" },
          lineTop(1, 2, "#c94c4c"),
          lineBottom(1, 2, "#641617", 2),
        ],
        ink: ON_RED,
      };
    }
    // 已入住的退到底色里
    if (s.tone === "faint") return { under: [...notch(2, 0, "#ab8753"), ...notch(2, 1, s.hovered ? "#dcc293" : "#d2b480")] };
    return {
      under: [
        ...notch(2, 0, "#7a5530"),
        ...notch(2, 1, s.hovered ? "#f3e3c0" : "#e9d5ad"),
        lineTop(1, 2, "#f8ecce"),
        lineBottom(1, 2, "#cbb081", 2),
      ],
    };
  },

  // ---- 二级标签 ----
  tab: (s) => s.selected
    ? {
      under: [...bookmark(0, "#3b0f0e"), ...bookmark(1, "#8b2323"), ...tabBevel("#d9635f", "#ab3533", "#5f1515")],
      ink: ON_RED,
    }
    : {
      under: [...bookmark(0, "#7a5530"), ...bookmark(1, s.hovered ? "#efdcb5" : "#e4cfa6"), ...tabBevel("#fff6df", "#f3e4c2", "#c3a676")],
      ink: { text: "#6b4828" },
    },

  // ---- 物品条目 ----
  item: (s) => ({ fill: s.hovered ? "#fbf0d6" : "#f5e6c8", bevel: s.pressed ? PRESSED : RAISED, under: s.pressed ? [] : [{ l: 1, r: -1, b: -1, h: 1, fill: "#00000033" }], ...nudged(s) }),
  inline: (s) => ({ fill: s.hovered ? "#fbf0d6" : "#f5e6c8", bevel: s.pressed ? PRESSED : SOFT, ...nudged(s) }),

  // ---- 步骤 ----
  stepRow: (s) => ({ fill: s.hovered ? "#e8d2a4" : undefined }),
  card: { fill: "#fdf5e0", border: "#3b2416", borderWidth: 2, under: [{ l: 0, r: 0, b: -4, h: 3, fill: "#0000002c" }, { l: -1, t: -1, r: -1, b: -1, border: "#d4a03a" }] },
  "head.now": { fill: "#8b2323", under: [lineTop(0, 0, "#c94c4c"), lineBottom(0, 0, "#d4a03a", 2)], ink: ON_RED },
  "head.past": { fill: "#3f6b47", under: [lineTop(0, 0, "#7fae86"), lineBottom(0, 0, "#d4a03a", 2)], ink: ON_GREEN },
  "head.later": { fill: "#6b5038", under: [lineTop(0, 0, "#a08362"), lineBottom(0, 0, "#d4a03a", 2)], ink: ON_BROWN },
  "badge.now": { fill: "#efd597", border: "#b0843c", borderWidth: 2, ink: { text: "#5a3a10" } },
  "badge.past": { fill: "#4c8255", border: "#2c5636", borderWidth: 2, ink: { text: "#ffffff" } },
  "badge.later": { fill: "#e6d0a2", border: "#b0925f", borderWidth: 2, ink: { text: "#957448" } },
  "seal.now": { fill: "#8b2323", border: "#d4a03a", borderWidth: 3, under: [{ l: -1, t: -1, r: -1, b: -1, border: "#3b0f0e" }], ink: { text: "#fff8eb" } },
  "seal.past": { fill: "#3f6b47", border: "#d4a03a", borderWidth: 3, under: [{ l: -1, t: -1, r: -1, b: -1, border: "#1f3d26" }], ink: { text: "#fff8eb" } },
  "seal.later": { fill: "#6b5038", border: "#d4a03a", borderWidth: 3, under: [{ l: -1, t: -1, r: -1, b: -1, border: "#33231a" }], ink: { text: "#fff8eb" } },

  // ---- 流程图 ----
  "cell.now": (s) => ({ fill: s.hovered ? "#fffdf5" : "#fff8e6", border: s.selected ? "#3b2416" : "#b0843c", borderWidth: s.selected ? 3 : 1, under: [{ l: 0, r: 0, b: -2, h: 2, fill: "#c9a25f" }] }),
  "cell.past": (s) => ({ fill: s.hovered ? "#e4e7c8" : "#d9dcbc", border: s.selected ? "#3b2416" : "#7d9a6c", borderWidth: s.selected ? 3 : 1, ink: { text: "#4a6142", muted: "#5c7a50" } }),
  "cell.later": (s) => ({ fill: s.hovered ? "#ecdcba" : "#e3d1ab", border: s.selected ? "#3b2416" : "#c0a371", borderWidth: s.selected ? 3 : 1, ink: { text: "#86694a", muted: "#997c59" } }),
  "gate.now": (s) => ({ fill: s.hovered ? "#4a2e1c" : "#3b2416", border: "#d4a03a", borderWidth: 2, under: [{ l: 0, r: 0, b: -4, h: 3, fill: "#00000022" }, { l: -1, t: -1, r: -1, b: -1, border: s.selected ? "#ffffff" : "#1f1008" }], ink: { ...ON_PLATE, text: "#f8e6bd", muted: "#cdaa75" } }),
  "gate.past": (s) => ({ fill: s.hovered ? "#406a49" : "#355a3d", border: "#8fae84", borderWidth: 2, under: [{ l: -1, t: -1, r: -1, b: -1, border: s.selected ? "#3b2416" : "#1f3d26" }], ink: ON_GREEN }),
  "gate.later": (s) => ({ fill: s.hovered ? "#6b5039" : "#5b4330", border: "#8d6a3f", borderWidth: 2, under: [{ l: -1, t: -1, r: -1, b: -1, border: s.selected ? "#3b2416" : "#1f1008" }], ink: { ...ON_PLATE, text: "#ead4a8", muted: "#c9ad83" } }),
  pickTray: { fill: "#dcc394", border: "#b08d5c" },
  pick: (s) => ({ fill: s.hovered ? "#e7e3da" : "#dbd7cd", border: s.selected ? "#3b2416" : "#958d80", borderWidth: s.selected ? 3 : 1, under: s.selected ? [] : [lineTop(1, 1, "#efece4"), lineBottom(1, 1, "#b9b2a4")], ink: { text: "#514c44", muted: "#77716a", good: "#2f7a4d" } }),
  "pick.ready": (s) => ({ fill: s.hovered ? "#fffdf4" : "#fffaea", border: s.selected ? "#3b2416" : "#c98a1b", borderWidth: s.selected ? 3 : 1, under: [{ l: 0, r: 0, b: -2, h: 2, fill: "#9b6a16" }], ink: { good: "#2f7a4d" } }),
  "plaque.now": { under: [...notch(3, 0, "#3b0f0e"), ...notch(3, 1, "#8b2323"), lineTop(1, 3, "#c94c4c"), lineTop(2, 3, "#d4a03a"), lineBottom(1, 3, "#641617", 2)], ink: ON_RED },
  "plaque.past": { under: [...notch(3, 0, "#3f6b47"), ...notch(3, 1, "#dfe0c4"), lineTop(1, 3, "#f2f3e0"), lineBottom(1, 3, "#a9b894")], ink: { text: "#2f6e49" } },
  "plaque.later": { under: [...notch(3, 0, "#7a5530"), ...notch(3, 1, "#e4cfa6"), lineTop(1, 3, "#f8ecce"), lineBottom(1, 3, "#bda06e")], ink: { text: "#7a5834" } },

  // ---- 其他卡片 ----
  spot: (s) => ({ fill: s.selected ? "#fffaea" : s.hovered ? "#fbf0d6" : "#f5e6c8", bevel: RAISED, border: s.selected ? "#3b0f0e" : undefined }),
  "spotHead.on": { fill: "#8b2323", under: [lineTop(0, 0, "#c94c4c"), lineBottom(0, 0, "#d4a03a", 2)], ink: ON_RED },
  spotHead: { fill: "#3b2416", under: [lineTop(0, 0, "#6b452a")], ink: { ...ON_PLATE, muted: "#c9ab7a" } },
  combo: (s) => ({
    fill: s.selected ? "#f8ecce" : s.hovered ? "#ecdab2" : "#e6d0a2",
    border: s.selected ? "#8b2323" : "#b08d5c",
    under: s.selected ? [{ l: 1, t: 1, b: 1, w: 4, fill: "#a32a28" }] : [],
  }),
  tableHead: { fill: "#6b4526", under: [lineBottom(0, 0, "#d4a03a")], ink: { text: "#f4dfae" } },
  "table.0": (s) => ({ fill: s.hovered ? "#fbf0d6" : "#f3e4c2" }),
  "table.1": (s) => ({ fill: s.hovered ? "#fbf0d6" : "#e9d5ad" }),
  event: { fill: "#f5e6c4", border: "#c0a06a" },
  menuItem: (s) => s.selected ? { fill: "#7c1d1c", ink: { text: "#fff1d6" } } : { fill: s.hovered ? "#ead7a8" : undefined },
  toggle: (s) => ({ fill: s.hovered ? "#fbf0d6" : "#f3e2bd", border: "#6d4a28" }),
};

function button(s: PartState): Paint {
  if (s.variant === "nav") {
    return { fill: s.pressed ? "#e6cf9f" : s.hovered ? "#fbf0d6" : "#f5e6c8", bevel: s.pressed ? PRESSED : RAISED, ink: { text: "#3a2312" }, ...nudged(s) };
  }
  if (s.variant === "nav.off") {
    return {
      fill: "#d8c5a0",
      bevel: { outerLight: "#6d4e2d", outerDark: "#422a15", innerLight: "#e7d8ba", innerDark: "#bca47a", width: 1 },
      ink: { text: "#947854" },
    };
  }
  const under: Layer[] = s.pressed || s.disabled ? [] : [{ l: 1, r: -1, b: -1, h: 1, fill: "#00000033" }];
  if (s.variant === "filled") {
    if (s.disabled) return { fill: "#8d8578", bevel: RAISED, ink: { text: "#d9d2c4" } };
    return { fill: s.pressed ? "#661a1a" : s.hovered ? "#9e2a2b" : "#8b2323", bevel: RED_RAISED, under, ink: { text: "#fff8eb" }, ...nudged(s) };
  }
  // 下拉按钮：打开、已筛选两种强调
  if (s.variant === "open") return { fill: s.pressed ? "#603317" : "#814522", bevel: RED_RAISED, ink: { text: "#fffaf0", muted: "#ffdf9a", faint: "#bd8c55" } };
  if (s.variant === "set") return { fill: s.pressed ? "#e6cf9f" : "#f9dfb1", bevel: s.pressed ? PRESSED : RAISED, under, ink: { text: "#922e1c", muted: "#922e1c", faint: "#c3a374" }, ...nudged(s) };
  return { fill: s.pressed ? "#e6cf9f" : s.hovered ? "#fbf0d6" : "#f5e6c8", bevel: s.pressed ? PRESSED : RAISED, under, ink: { text: "#3a2312", muted: "#78512d", faint: "#c3a374" }, ...nudged(s) };
}

function paint(part: Part, s: PartState): Paint {
  if (part === "button") return button(s);
  if (part === "card" && s.variant) {
    const look = LOOKS[s.variant];
    if (look) return typeof look === "function" ? look(s) : look;
  }
  if (part === "well") return { fill: "#fffaf0", bevel: FIELD };
  if (part === "scroll.track") return { fill: "#d9bf8e", border: "#b4925e" };
  if (part === "scroll.thumb") return { fill: s.pressed ? "#6d4526" : s.hovered ? "#a27443" : "#8d6335", border: "#5e3b21" };
  return CLASSIC_THEME.paint(part, s);
}

const square = (size: number, ring: number, fill: string, edge: string): GlyphArt => {
  const side = size * Math.SQRT1_2;
  const at = (size - side) / 2;
  const inner = side - ring * 2;
  return {
    w: size,
    h: size,
    shapes: [
      { x: at, y: at, w: side, h: side, rot: 45, color: edge },
      { x: at + ring, y: at + ring, w: inner, h: inner, rot: 45, color: fill },
    ],
  };
};

/** 图形字形：菱形和下拉三角。名字后面的参数用冒号带。 */
export type MarkName = "diamond" | "tip" | "tipUp" | "stud";

function glyph(name: string, size: number): GlyphArt | null {
  if (name === "diamond") return { w: size, h: size, shapes: [{ x: size * 0.146, y: size * 0.146, w: size * 0.707, h: size * 0.707, rot: 45 }] };
  if (name === "tip") return { w: size, h: size * 0.6, shapes: [{ x: 0, y: 0, w: size, h: size * 0.6, tri: [0, 0, size, 0, size / 2, size * 0.6] }] };
  if (name === "tipUp") return { w: size, h: size * 0.6, shapes: [{ x: 0, y: 0, w: size, h: size * 0.6, tri: [0, size * 0.6, size, size * 0.6, size / 2, 0] }] };
  if (name.startsWith("stud:")) {
    const [, fill, edge] = name.split(":");
    return square(size, 1, fill!, edge!);
  }
  return null;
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
    text: "#3a2414",
    muted: "#80603d",
    faint: "#9a7c55",
    accent: "#a32a28",
    good: "#2f6e49",
    warn: "#8b4a05",
    bad: "#a32a28",
  },
  face: THEME_FACES,
  metric: { ...CLASSIC_THEME.metric, scrollbar: 8 },
  compact: { ...CLASSIC_THEME.compact, scrollbar: 8 },
  traits: { ...CLASSIC_THEME.traits, scroll: "strip", scrollButtons: false, focusRing: false },
  paint,
  glyph: (name: GlyphName, size, state) => glyph(name, size) ?? CLASSIC_THEME.glyph(name, size, state),
};
