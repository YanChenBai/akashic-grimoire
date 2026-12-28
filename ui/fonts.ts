// 正文用四种字号。框架的运行时字形只有一对字体，这里给每种字号各配一对：
// 每个 Face 被读取 bold 时记下自己属于哪一对，随后框架取字形就走对应的字形表。
import { createSignal } from "solid-js";
import { getOps } from "@pocketjs/framework";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import { createRuntimeFaces, setTextSource, type Face, type RuntimeFaces, type TextRole } from "@pocketjs/framework/ui";
import { rasterAtlasBytes } from "./bridge.ts";

interface Family {
  regular: Face;
  bold: Face;
  faces?: RuntimeFaces;
}

let current: Family;

function family(slot: number, size: number, line: number): Family {
  const made = {} as Family;
  const face = (offset: number, bold: boolean): Face => ({
    slot: slot + offset,
    size,
    line,
    get bold() {
      current = made;
      return bold;
    },
  });
  made.regular = face(0, false);
  made.bold = face(1, true);
  return made;
}

// 40 号之后的槽位没有烘焙字体占用。
const TITLE = family(40, 17, 26);
const HEAD = family(42, 14, 22);
const BODY = family(44, 12, 18);
const SMALL = family(46, 11, 16);
const FAMILIES = [TITLE, HEAD, BODY, SMALL];
current = BODY;

export const F = {
  h1: TITLE.bold,
  h2: HEAD.bold,
  lead: HEAD.regular,
  body: BODY.regular,
  strong: BODY.bold,
  small: SMALL.regular,
  smallBold: SMALL.bold,
} as const;

export const THEME_FACES: Readonly<Record<TextRole, Face>> = {
  body: F.body,
  strong: F.strong,
  title: F.h2,
  caption: F.small,
  mono: F.body,
};

const [ready, setReady] = createSignal(false);
/** 全部字体载入前不要挂界面：纯 ASCII 文本不会触发补字，量出来的宽度会错。 */
export const fontsReady = ready;

export function installFonts(): void {
  const [revision, setRevision] = createSignal(0);
  const [epoch, setEpoch] = createSignal(0);
  for (const member of FAMILIES) {
    member.faces = createRuntimeFaces({
      transport: { atlas: async (req) => rasterAtlasBytes(req.text, req.px, req.bold, req.density, req.slot) },
      density: 2,
      regular: member.regular,
      bold: member.bold,
      capacity: 4096,
      load: (atlas) => void getOps().loadFontAtlas!(atlas),
      onRevision: () => setRevision((value) => value + 1),
      onEpoch: () => setEpoch((value) => value + 1),
    });
    for (const bold of [false, true]) member.faces.want("阿A", bold);
  }
  setTextSource({
    face: (bold) => current.faces!.face(bold),
    want: (text, bold) => current.faces!.want(text, bold),
    measure(slot) {
      for (const member of FAMILIES) {
        const measure = member.faces!.measure(slot);
        if (measure) return measure;
      }
      return null;
    },
    revision,
    epoch,
  });
  onFrame(() => {
    for (const member of FAMILIES) member.faces!.tick();
    if (!ready() && FAMILIES.every((member) => member.faces!.settled())) setReady(true);
  });
}

/** 只取正文和加粗，搜索列表靠它。 */
export function prefetchBody(chars: string): void {
  BODY.faces?.prefetch([chars], true);
  BODY.faces?.prefetch([chars], false);
}

/**
 * 空闲时提前取字。缺字的文本要等字形到了再排一遍，整页内容会因此多花近一倍时间。
 */
export function prefetchFonts(text: string): void {
  const chars = [...new Set(text)].join("");
  prefetchBody(chars);
  for (const { faces } of [TITLE, HEAD]) faces?.prefetch([chars], true);
  for (const { faces } of [HEAD, SMALL]) faces?.prefetch([chars], false);
}
