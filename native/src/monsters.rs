//! Monsters exported by the mod: search, details, and who drops an item.

use std::{collections::HashMap, fs, path::Path};

use serde::{Deserialize, Serialize};

use crate::catalog::{Catalog, ModCount, compute_pinyin, count_mods};

#[derive(Debug, Default, Deserialize)]
struct RawMonsters {
    #[serde(default)]
    monsters: Vec<RawMonster>,
    #[serde(default)]
    towns: Vec<Town>,
    #[serde(default)]
    mods: Vec<ModInfo>,
}

/// A loaded mod, in the order the game holds them.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(crate) struct ModInfo {
    id: String,
    name: String,
    version: String,
    /// What its author wrote about it, one paragraph per line.
    about: String,
}

/// Someone who moves in or trades, with what they like and sell.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(crate) struct Town {
    #[serde(rename = "type")]
    npc_type: i32,
    name: String,
    r#mod: String,
    /// What brings them, as their mod puts it.
    arrive: String,
    /// Has a map head; the others are drawn whole.
    head: bool,
    love: Vec<String>,
    like: Vec<String>,
    dislike: Vec<String>,
    hate: Vec<String>,
    biomes: Vec<String>,
    avoid: Vec<String>,
    #[serde(skip_serializing)]
    goods: Vec<Goods>,
}

#[derive(Debug, Clone, Deserialize)]
struct Goods {
    item: i32,
    price: String,
    condition: String,
}

/// Something for sale.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Offer<'a> {
    id: &'a str,
    item_type: i32,
    name: &'a str,
    price: &'a str,
    condition: &'a str,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMonster {
    id: String,
    #[serde(rename = "type")]
    npc_type: i32,
    name: String,
    #[serde(default)]
    en_name: String,
    #[serde(default)]
    r#mod: String,
    #[serde(default)]
    boss: bool,
    #[serde(flatten)]
    facts: Facts,
    #[serde(default)]
    drops: Vec<RawDrop>,
}

/// Passed through to the page unchanged.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct Facts {
    /// The matching entry of the boss guide.
    boss_id: Option<String>,
    rare: bool,
    /// One value, or the lowest and highest among variants.
    life: Vec<i64>,
    damage: Vec<i64>,
    defense: Vec<i64>,
    /// Percent of knockback ignored.
    knockback: i64,
    coins: String,
    text: String,
    places: Vec<String>,
    variants: u32,
}

impl Default for Facts {
    fn default() -> Self {
        Self {
            boss_id: None,
            rare: false,
            life: Vec::new(),
            damage: Vec::new(),
            defense: Vec::new(),
            knockback: 0,
            coins: String::new(),
            text: String::new(),
            places: Vec::new(),
            variants: 1,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
struct RawDrop {
    item: i32,
    #[serde(flatten)]
    terms: DropTerms,
}

/// How often and when something is dropped.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(crate) struct DropTerms {
    rate: f64,
    min: u32,
    max: u32,
    #[serde(default)]
    condition: String,
    /// Only some variants of the monster drop it.
    #[serde(default)]
    some: bool,
}

struct Monster {
    raw: RawMonster,
    name_lower: String,
    en_lower: String,
    pinyin: String,
    initials: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MonsterHit<'a> {
    id: &'a str,
    npc_type: i32,
    name: &'a str,
    boss: bool,
}

#[derive(Debug, Serialize)]
pub(crate) struct MonsterResults<'a> {
    total: usize,
    items: Vec<MonsterHit<'a>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MonsterDetail<'a> {
    #[serde(flatten)]
    hit: MonsterHit<'a>,
    en_name: &'a str,
    #[serde(flatten)]
    facts: &'a Facts,
    drops: Vec<ItemDrop<'a>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ItemDrop<'a> {
    id: &'a str,
    item_type: i32,
    name: &'a str,
    #[serde(flatten)]
    terms: &'a DropTerms,
}

#[derive(Debug, Serialize)]
pub(crate) struct Dropper<'a> {
    #[serde(flatten)]
    hit: MonsterHit<'a>,
    #[serde(flatten)]
    terms: &'a DropTerms,
}

/// Longest monster name considered when scanning prose for links.
const MAX_LINK_CHARS: usize = 16;

#[derive(Default)]
pub(crate) struct Monsters {
    list: Vec<Monster>,
    by_id: HashMap<String, usize>,
    by_name: HashMap<String, usize>,
    /// Item type -> `(monster, drop)` positions, the likeliest first.
    droppers: HashMap<i32, Vec<(usize, usize)>>,
    towns: Vec<Town>,
    installed: Vec<ModInfo>,
}

impl Monsters {
    pub(crate) fn load_from_resource_root(root: &Path) -> Self {
        // Absent until the mod has exported it once.
        let Ok(text) = fs::read_to_string(root.join("data/monsters.json")) else {
            return Self::default();
        };
        match serde_json::from_str::<RawMonsters>(&text) {
            Ok(raw) => Self {
                towns: raw.towns,
                installed: raw.mods,
                ..Self::new(raw.monsters)
            },
            Err(error) => {
                crate::diag::log(
                    crate::diag::Level::Error,
                    &format!("monsters.json is unreadable: {error}"),
                );
                Self::default()
            }
        }
    }

    fn new(raw: Vec<RawMonster>) -> Self {
        let mut all = Self::default();
        for raw in raw {
            let at = all.list.len();
            if all.by_id.contains_key(&raw.id) {
                continue;
            }
            all.by_id.insert(raw.id.clone(), at);
            all.by_name.entry(raw.name.clone()).or_insert(at);
            for (nth, drop) in raw.drops.iter().enumerate() {
                all.droppers.entry(drop.item).or_default().push((at, nth));
            }
            let (pinyin, initials) = compute_pinyin(&raw.name);
            all.list.push(Monster {
                name_lower: raw.name.to_lowercase(),
                en_lower: raw.en_name.to_lowercase(),
                pinyin,
                initials,
                raw,
            });
        }
        let list = &all.list;
        let rate = |&(at, nth): &(usize, usize)| list[at].raw.drops[nth].terms.rate;
        for found in all.droppers.values_mut() {
            found.sort_by(|a, b| rate(b).total_cmp(&rate(a)));
        }
        all
    }

    fn hit(&self, at: usize) -> MonsterHit<'_> {
        let raw = &self.list[at].raw;
        MonsterHit {
            id: &raw.id,
            npc_type: raw.npc_type,
            name: &raw.name,
            boss: raw.boss,
        }
    }

    /// Every mod that was loaded when the game exported its data.
    pub(crate) fn installed(&self) -> &[ModInfo] {
        &self.installed
    }

    /// Every mod with monsters, ordered like [`Catalog::mods`].
    pub(crate) fn mods(&self) -> Vec<ModCount> {
        count_mods(self.list.iter().map(|monster| monster.raw.r#mod.as_str()))
    }

    /// Finds by Chinese or English name, pinyin or initials; then by habitat or description.
    /// Naming no mod searches all of them.
    pub(crate) fn search(
        &self,
        query: &str,
        mods: &[String],
        kind: &str,
        limit: usize,
    ) -> MonsterResults<'_> {
        let query = query.trim().to_lowercase();
        let compact: String = query.chars().filter(|c| !c.is_whitespace()).collect();
        let mut named = Vec::new();
        let mut mentioned = Vec::new();
        for (at, monster) in self.list.iter().enumerate() {
            if !(mods.is_empty() || mods.contains(&monster.raw.r#mod))
                || (kind == "boss" && !monster.raw.boss)
                || (kind == "normal" && monster.raw.boss)
            {
                continue;
            }
            if query.is_empty()
                || monster.name_lower.contains(&query)
                || monster.en_lower.contains(&compact)
                || monster.pinyin.contains(&compact)
                || monster.initials.contains(&compact)
            {
                named.push(at);
            } else if monster.raw.facts.text.contains(&query)
                || monster
                    .raw
                    .facts
                    .places
                    .iter()
                    .any(|place| place.contains(&query))
            {
                mentioned.push(at);
            }
        }
        MonsterResults {
            total: named.len() + mentioned.len(),
            items: named
                .into_iter()
                .chain(mentioned)
                .take(limit)
                .map(|at| self.hit(at))
                .collect(),
        }
    }

    pub(crate) fn detail<'a>(
        &'a self,
        id: &str,
        catalog: &'a Catalog,
    ) -> Option<MonsterDetail<'a>> {
        let &at = self.by_id.get(id)?;
        let raw = &self.list[at].raw;
        Some(MonsterDetail {
            hit: self.hit(at),
            en_name: &raw.en_name,
            facts: &raw.facts,
            drops: raw
                .drops
                .iter()
                .filter_map(|drop| {
                    let item = catalog.by_type(drop.item)?;
                    Some(ItemDrop {
                        id: &item.id,
                        item_type: item.item_type,
                        name: &item.name,
                        terms: &drop.terms,
                    })
                })
                .collect(),
        })
    }

    /// Town NPCs of every mod, without what they sell.
    pub(crate) fn towns(&self) -> &[Town] {
        &self.towns
    }

    /// Everything one of them sells, in the order of the shop.
    pub(crate) fn offers<'a>(&'a self, npc_type: i32, catalog: &'a Catalog) -> Vec<Offer<'a>> {
        (self.towns.iter())
            .filter(|town| town.npc_type == npc_type)
            .flat_map(|town| &town.goods)
            .filter_map(|goods| {
                let item = catalog.by_type(goods.item)?;
                Some(Offer {
                    id: &item.id,
                    item_type: item.item_type,
                    name: &item.name,
                    price: &goods.price,
                    condition: &goods.condition,
                })
            })
            .collect()
    }

    /// Every monster dropping the item, the likeliest first.
    pub(crate) fn droppers(&self, item_type: i32) -> Vec<Dropper<'_>> {
        self.droppers
            .get(&item_type)
            .into_iter()
            .flatten()
            .map(|&(at, nth)| Dropper {
                hit: self.hit(at),
                terms: &self.list[at].raw.drops[nth].terms,
            })
            .collect()
    }

    /// The first monster with exactly this display name.
    pub(crate) fn exact(&self, name: &str) -> Option<MonsterHit<'_>> {
        self.by_name.get(name).map(|&at| self.hit(at))
    }

    /// The monster shown for an entry of the boss guide.
    pub(crate) fn of_boss(&self, boss_id: &str) -> Option<MonsterHit<'_>> {
        let is_it = |monster: &Monster| monster.raw.facts.boss_id.as_deref() == Some(boss_id);
        self.list.iter().position(is_it).map(|at| self.hit(at))
    }

    /// Like [`Catalog::names_in`], for monster names.
    pub(crate) fn names_in(&self, text: &str) -> Vec<u32> {
        crate::catalog::spans_in(text, MAX_LINK_CHARS, |name| self.by_name.contains_key(name))
    }

    /// Every character a list of monsters can show.
    pub(crate) fn name_chars(&self) -> impl Iterator<Item = char> {
        self.list
            .iter()
            .map(|monster| &monster.raw.name)
            .chain(self.towns.iter().map(|town| &town.name))
            .flat_map(|name| name.chars())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monsters() -> Monsters {
        let raw = serde_json::json!({"monsters": [
            {"id": "Vanilla:3", "type": 3, "name": "僵尸", "enName": "Zombie", "mod": "Vanilla", "text": "夜里出来", "places": ["地表"],
             "life": [45], "drops": [{"item": 216, "rate": 0.02, "min": 1, "max": 1}]},
            {"id": "CalamityMod:Crab", "type": 900, "name": "菌生蟹", "enName": "Crabulon", "mod": "CalamityMod", "boss": true, "bossId": "crabulon",
             "drops": [{"item": 216, "rate": 1.0, "min": 2, "max": 4, "condition": "专家模式", "some": true}]},
        ]});
        Monsters::new(serde_json::from_value::<RawMonsters>(raw).unwrap().monsters)
    }

    fn ids(monsters: &Monsters, query: &str, mods: &[String], kind: &str) -> Vec<String> {
        monsters
            .search(query, mods, kind, 10)
            .items
            .iter()
            .map(|hit| hit.id.to_owned())
            .collect()
    }

    #[test]
    fn search_covers_names_pinyin_habitat_and_filters() {
        let all = monsters();
        for query in ["僵", "jiangshi", "zombie", "地表", "夜里"] {
            assert_eq!(ids(&all, query, &[], "all"), ["Vanilla:3"], "{query}");
        }
        assert_eq!(ids(&all, "", &[], "boss"), ["CalamityMod:Crab"]);
        let vanilla = ["Vanilla".to_owned()];
        assert_eq!(ids(&all, "", &vanilla, "all"), ["Vanilla:3"]);
        assert_eq!(all.mods().len(), 2);
    }

    #[test]
    fn droppers_are_ordered_by_rate_and_keep_their_terms() {
        let all = monsters();
        let found = serde_json::to_value(all.droppers(216)).unwrap();
        assert_eq!(found[0]["name"], "菌生蟹");
        assert_eq!(found[0]["condition"], "专家模式");
        assert_eq!(found[1]["npcType"], 3);
        assert!(all.droppers(1).is_empty());
    }

    #[test]
    fn names_are_found_in_prose() {
        assert_eq!(monsters().names_in("打僵尸和菌生蟹"), [1, 2, 4, 3]);
    }
}
