// 全书共用的下拉框。按钮在各页，展开的单子画在整本书最上层；什么都不选就是“全部”。
import { onCleanup, Show } from "solid-js";
import { HStack, Scroll, VStack, ZStack, type Instance } from "@pocketjs/framework/ui";
import { filterPointer, playClick, type ModCount } from "./bridge.ts";
import { F } from "./fonts.ts";
import { useShown } from "./frames.ts";
import { Gradual, Label, Mark } from "./kit.tsx";
import { modNamed } from "./mods.ts";
import { app } from "./state.ts";

/** 值、名字、数量 */
export type Option<T extends string = string> = readonly [value: T, label: string, count?: number];

interface SelectProps<T extends string> {
  /** 全书唯一 */
  id: string;
  label: string;
  options: readonly Option<T>[];
  /** 选中的，空着是全部 */
  value: readonly T[];
  onChange: (value: readonly T[]) => void;
  /** 能同时选几个 */
  multi?: boolean;
  width?: number;
  /** 单子的宽度，默认跟按钮一样 */
  menuWidth?: number;
}

/** 单选的筛选条件，“all”就是没选 */
export const chosen = <T extends string>(value: T | "all"): readonly T[] => value === "all" ? [] : [value as T];

const ROW = 29;
/** 单子最低到这里，再长就滚动 */
const BOTTOM = 676;
const RIGHT = 1000;

const selects = new Map<string, { props: SelectProps<string>; button: Instance; shown: () => boolean }>();

export function Select<T extends string>(props: SelectProps<T>) {
  const shown = useShown();
  const open = () => app.menu() === props.id;
  const text = () => {
    const { value } = props;
    if (value.length > 1) return `${value.length} 项`;
    return value.length ? props.options.find(([one]) => one === value[0])?.[1] ?? modNamed(value[0]!).label : "全部";
  };
  onCleanup(() => selects.delete(props.id));
  return (
    <HStack part="button" variant={open() ? "open" : props.value.length ? "set" : undefined} height={26} width={props.width} padding={[0, 9, 0, 9]} spacing={6}
      ref={(button: Instance) => selects.set(props.id, { props: props as unknown as SelectProps<string>, button, shown })}
      onPress={() => { playClick(); app.setMenu(open() ? null : props.id); }}>
      <Label text={props.label} tone="muted" />
      <Label text="|" tone="faint" />
      <Label text={text()} face={F.strong} grow={1} align="center" />
      <Mark name={open() ? "tipUp" : "tip"} size={9} tone="muted" />
    </HStack>
  );
}

/** 按模组筛选，装了的都在里面。 */
export const ModSelect = (props: { id: string; label?: string; wide?: boolean; mods: readonly ModCount[]; value: readonly string[]; onChange: (value: readonly string[]) => void }) => (
  <Select id={props.id} label={props.label ?? "来源"} multi width={props.wide ? undefined : 132} menuWidth={214} value={props.value} onChange={props.onChange}
    options={props.mods.map(({ id, count }) => [id, modNamed(id).label, count] as const)} />
);

function Menu(props: { id: string }) {
  const { props: select, button } = selects.get(props.id)!;
  const box = button.frame();
  const { options } = select;
  const width = Math.max(box.w, select.menuWidth ?? 0);
  const top = box.y + box.h + 4;
  const height = (options.length + 1) * ROW;
  const room = BOTTOM - top;

  // 点在别的下拉按钮上就换成那一个
  const dismiss = () => {
    const [x, y] = filterPointer() ?? [-1, -1];
    const over = [...selects].find(([, other]) => {
      if (!other.shown()) return false;
      const at = other.button.frame();
      return x! >= at.x && x! < at.x + at.w && y! >= at.y && y! < at.y + at.h;
    });
    app.setMenu(over && over[0] !== props.id ? over[0] : null);
  };
  const choose = (value: string | undefined) => {
    playClick();
    const { value: old } = select;
    if (value === undefined || !select.multi) {
      select.onChange(value === undefined ? [] : [value]);
      return app.setMenu(null);
    }
    const next = old.includes(value) ? old.filter((one) => one !== value) : [...old, value];
    select.onChange(next.length === options.length ? [] : next);
  };
  const Row = (row: { value?: string; label: string; count?: number }) => {
    const on = () => row.value === undefined ? !select.value.length : select.value.includes(row.value);
    return (
      <HStack part="card" variant="menuItem" selected={on()} height={ROW} padding={[0, 14, 0, 12]} spacing={8} onPress={() => choose(row.value)}>
        <Show when={select.multi}><Label text={on() ? "✓" : "　"} /></Show>
        <Label text={row.label} face={on() ? F.strong : F.body} grow={1} />
        <Show when={row.count !== undefined}><Label text={row.count!} face={F.small} tone={on() ? undefined : "muted"} /></Show>
      </HStack>
    );
  };
  const rows = () => (
    <>
      <Row label="全部" />
      <Gradual each={options} step={3}>{([value, label, count]) => <Row value={value} label={label} count={count} />}</Gradual>
    </>
  );
  return (
    <ZStack width={1080} height={760} onPress={dismiss} focusable={false}>
      <VStack anchor="topLeading" padding={[top, 0, 0, Math.min(box.x, RIGHT - width)]}>
        <VStack part="card" variant="popover" width={width} padding={2} onPress={() => {}}>
          {height > room ? <Scroll height={room}>{rows()}</Scroll> : <VStack height={height}>{rows()}</VStack>}
        </VStack>
      </VStack>
    </ZStack>
  );
}

/** 展开着的那个下拉框，放在书的最上层。 */
export const SelectMenu = () => <Show when={app.menu()} keyed>{(id) => <Menu id={id} />}</Show>;
