// 模组手册：左侧选模组，右侧按步骤展开。
import { batch, Show } from "solid-js";
import { HStack, Scroll, VStack, type ScrollHandle } from "@pocketjs/framework/ui";
import { itemRef, playClick } from "../bridge.ts";
import { MOD_GUIDES, type ModGuide } from "../data/guides.ts";
import { F } from "../fonts.ts";
import { nextFrame } from "../frames.ts";
import { Button, Chips, Entry, Gradual, Label, Later, Plate, Rich, Shelf, Steps } from "../kit.tsx";
import { ItemIcon } from "../sprite.tsx";
import { app } from "../state.ts";

const plain = (title: string) => title.replace(/（.*/, "");
const icon = (guide: ModGuide, size: number) => <ItemIcon itemType={itemRef(guide.steps[0]?.items?.[0] ?? "")?.itemType ?? 0} size={size} />;

function Guide(props: { guide: ModGuide }) {
  const { guide } = props;
  let scroll: ScrollHandle | undefined;
  const showAll = () => {
    playClick();
    batch(() => {
      app.items.refilter(() => {
        app.setSources(guide.modBit);
        app.setCategory("all");
        app.setClassFilter("all");
      });
      app.switchTab("items");
    });
  };
  return (
    <Scroll grow={1} padding={[0, 10, 16, 0]} spacing={16} handle={(handle) => { scroll = handle; }}>
      <Later><Plate icon={icon(guide, 46)} title={plain(guide.title)} sub={<Label text={guide.subtitle || guide.tag} tone="muted" />}><Button label="查全部物品" primary onPress={showAll} /></Plate></Later>
      <Later><Rich text={guide.summary} face={F.lead} /></Later>
      <Later><Steps name={`guide.${guide.id}`} initial="0" scroll={() => scroll} steps={guide.steps.map((step, index) => ({
        id: String(index),
        state: "now" as const,
        title: step.title,
        eyebrow: `第 ${index + 1} 步`,
        body: step.desc,
        foot: step.items?.length ? () => <Chips names={step.items!} /> : undefined,
      }))} /></Later>
    </Scroll>
  );
}

export function GuidesPage() {
  const guide = nextFrame(() => MOD_GUIDES[app.guide()]);
  return (
    <HStack grow={1} spacing={18} align="stretch">
      <Shelf width={232}>
        <Gradual each={MOD_GUIDES} step={2}>
          {(guide, index) => <Entry icon={icon(guide, 28)} title={plain(guide.title)} sub={<Label text={guide.tag} face={F.small} tone="muted" />} selected={app.guide() === index()} onPress={() => { playClick(); app.setGuide(index()); }} />}
        </Gradual>
      </Shelf>
      <Show when={guide()} keyed>{(guide) => <Guide guide={guide} />}</Show>
    </HStack>
  );
}
