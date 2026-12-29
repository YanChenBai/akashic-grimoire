// 侧栏里的可搜索列表。
import { createMemo, createSignal, Show } from "solid-js";
import { Scroll, VStack, ZStack, type ScrollHandle } from "@pocketjs/framework/ui";
import { F } from "./fonts.ts";
import { Entry, Gradual, Label, SHELF_GAP, ShelfFrame, type Child } from "./kit.tsx";
import { itemMod } from "./mods.ts";
import type { SearchRows } from "./rows.ts";

const ROW_PITCH = 49;
/** 比窗口能露出的多几行，滚动时先备好 */
const ROW_SLOTS = 16;
const SLOTS = Array.from({ length: ROW_SLOTS }, (_, nth) => nth);

/**
 * 只有固定的十几行，滚出去的那行挪到另一头接着用。
 * 新建一行要两毫秒左右，换文字和图标便宜得多，搜索和滚动都不会卡。
 */
export function SearchShelf<T extends { id: string; name: string }>(props: {
  source: SearchRows<T>;
  icon: (item: () => T | undefined) => Child;
  selected: string;
  empty: string;
  hint: string;
  onOpen: (id: string) => void;
}) {
  const { source } = props;
  const [scroll, setScroll] = createSignal<ScrollHandle>();
  const top = createMemo(() => Math.max(0, Math.floor((scroll()?.offset() ?? 0) / ROW_PITCH) - 1));
  const height = () => Math.max(0, source.rows().length * ROW_PITCH - (ROW_PITCH - 40));
  const slot = (nth: number) => {
    const at = createMemo(() => top() + (((nth - top()) % ROW_SLOTS) + ROW_SLOTS) % ROW_SLOTS);
    // 空出来的行先留着原来的内容，藏起来就好
    const item = createMemo<T | undefined>((old) => source.rows()[at()] ?? old);
    const id = createMemo(() => item()?.id ?? "");
    return (
      <VStack hidden={at() >= source.rows().length} padding={[at() * ROW_PITCH, 0, 0, 0]}>
        <Entry icon={props.icon(item)} title={item()?.name ?? ""} selected={id() === props.selected} mod={itemMod(id())} onPress={() => props.onOpen(id())} />
      </VStack>
    );
  };
  return (
    <ShelfFrame width={262}>
      <Show when={source.rows().length === 0}>
        <VStack padding={[30, 10, 0, 10]} spacing={6} align="center">
          <Label text={props.empty} face={F.strong} tone="bad" />
          <Label text={props.hint} tone="muted" />
        </VStack>
      </Show>
      <Scroll grow={1} padding={SHELF_GAP} hidden={source.rows().length === 0} onNearEnd={source.loadMore} handle={(handle) => { setScroll(handle); source.attach(handle); }}>
        <ZStack height={height()}><Gradual each={SLOTS} step={2}>{slot}</Gradual></ZStack>
      </Scroll>
    </ShelfFrame>
  );
}
