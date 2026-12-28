// 掉落的共同写法：按条件分组，一格一件，右边是数量和概率。怪物页列物品，物品页列怪物。
import { createMemo, For, Show } from "solid-js";
import { HStack, VStack } from "@pocketjs/framework/ui";
import type { DropTerms } from "../bridge.ts";
import { F } from "../fonts.ts";
import { Gradual, Grid, Label, type Child } from "../kit.tsx";

export function rateText(rate: number): string {
  const percent = rate * 100;
  if (percent >= 99.95) return "100%";
  if (percent < 0.01) return "<0.01%";
  return `${Number(percent.toFixed(percent >= 10 ? 1 : 2))}%`;
}

const amountText = ({ min, max }: DropTerms) => max <= 1 ? "" : min === max ? `×${min}` : `×${min}–${max}`;
const condition = (drop: DropTerms) => [drop.condition, drop.some ? "只有部分变种会掉" : ""].filter(Boolean).join(" · ");

/** 数量和概率，放在格子右端。 */
export const Odds = (props: { drop: DropTerms }) => (
  <>
    <Show when={amountText(props.drop)}><Label text={amountText(props.drop)} tone="muted" /></Show>
    <Label text={rateText(props.drop.rate)} face={F.strong} tone={props.drop.rate >= 0.2 ? "good" : undefined} width={50} align="right" />
  </>
);

export function DropGroups<T extends DropTerms>(props: {
  drops: readonly T[];
  /** 打开页面时每组先建几个，不在首屏的给 0 */
  first: number;
  children: (drop: T) => Child;
}) {
  const groups = createMemo(() => {
    const found = new Map<string, T[]>([["", []]]);
    for (const drop of props.drops) {
      const name = condition(drop);
      found.set(name, [...(found.get(name) ?? []), drop]);
    }
    return [...found].filter(([, drops]) => drops.length);
  });
  return (
    <VStack padding={[13, 12, 14, 12]} spacing={18}>
      <For each={groups()}>
        {([name, drops]) => (
          <VStack spacing={11}>
            <Show when={name}>
              <HStack spacing={7}><VStack width={4} height={14} background="#c98a1b" /><Label text={name} face={F.strong} /></HStack>
            </Show>
            <Grid columns={2} gap={12}><Gradual each={drops} first={props.first} step={2}>{props.children}</Gradual></Grid>
          </VStack>
        )}
      </For>
    </VStack>
  );
}
