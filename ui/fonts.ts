// 正文用四种字号，每种一个常规、一个加粗。字形由原生那边画好并保管，这里只记每个字的宽度：
// 量文字时缺哪个字就当场要，所以文字只排一遍，不用等字到了再重排。
import { setTextSource, type Face, type TextRole } from "@pocketjs/framework/ui";
import { glyphAdvances } from "./bridge.ts";

interface Family {
  regular: Face;
  bold: Face;
}

const ASCII = String.fromCharCode(...Array.from({ length: 0x7f - 0x20 }, (_, index) => 0x20 + index));

class Widths {
  private readonly known = new Map<string, number>();

  constructor(private readonly face: Face, private readonly bold: boolean) {}

  /** 备齐这些字 */
  want(text: string): void {
    let missing = "";
    for (const char of text) if (!this.known.has(char) && char >= " ") missing += char;
    if (!missing) return;
    const chars = [...new Set(missing)];
    const advances = glyphAdvances(this.face.slot, this.face.size, this.bold, chars.join(""));
    chars.forEach((char, index) => this.known.set(char, advances?.[index] ?? this.face.size));
  }

  readonly measure = (text: string): number => {
    let width = 0;
    for (const char of text) {
      let advance = this.known.get(char);
      if (advance === undefined && char !== "\n") {
        this.want(char);
        advance = this.known.get(char) ?? this.face.size;
      }
      width += advance ?? 0;
    }
    return width;
  };
}

const widths = new Map<number, Widths>();
let current: Family;

// 框架取字形时只说要不要加粗。每个 Face 被读取 bold 时记下自己属于哪种字号，随后就用那一种。
function family(slot: number, size: number, line: number): Family {
  const made = {} as Family;
  const face = (offset: number, bold: boolean): Face => {
    const one: Face = {
      slot: slot + offset,
      size,
      line,
      get bold() {
        current = made;
        return bold;
      },
    };
    widths.set(one.slot, new Widths(one, bold));
    return one;
  };
  made.regular = face(0, false);
  made.bold = face(1, true);
  return made;
}

// 40 号之后的槽位没有烘焙字体占用。
const TITLE = family(40, 17, 26);
const HEAD = family(42, 14, 22);
const BODY = family(44, 12, 18);
const SMALL = family(46, 11, 16);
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

const pick = (bold: boolean) => bold ? current.bold : current.regular;

/** 要在挂界面之前调用。 */
export function installFonts(): void {
  for (const one of widths.values()) one.want(ASCII);
  setTextSource({
    face: pick,
    want(text, bold) {
      widths.get(pick(bold).slot)!.want(text);
      return true;
    },
    measure: (slot) => widths.get(slot)?.measure ?? null,
    revision: () => 0,
    epoch: () => 0,
  });
}

/** 新字会让整本书重画一次，所以会用到的字在启动时一次备齐。`names` 是物品和怪物名，只在正文和加粗里出现。 */
export function prefetchFonts(names: string, texts: string): void {
  for (const face of [BODY.regular, BODY.bold]) widths.get(face.slot)!.want(names + texts);
  for (const face of [TITLE.bold, HEAD.bold, HEAD.regular, SMALL.regular]) widths.get(face.slot)!.want(texts);
}
