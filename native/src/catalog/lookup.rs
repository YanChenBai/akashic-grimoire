//! Exact-name lookups, on-demand upgrade chains and the pickaxe list used by the ore flowchart.

use std::collections::HashSet;

use serde::Serialize;

use super::{Catalog, CatalogItem, RawRecipe};

/// Longest item name considered when scanning prose for links.
const MAX_LINK_CHARS: usize = 14;
/// How deep a recipe is searched for the ore that gates it.
const MAX_ORE_DEPTH: usize = 5;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Upgrade {
    pub id: String,
    pub item_type: i32,
    pub name: String,
    pub station: String,
    /// How many further items this one is crafted into.
    pub uses: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Pickaxe {
    pub id: String,
    pub item_type: i32,
    pub name: String,
    pub mod_key: &'static str,
    pub power: u32,
    pub craftable: bool,
    /// Direct ingredients as `[item type, count]`.
    pub materials: Vec<[i64; 2]>,
    /// The requested ores found anywhere in the recipe.
    pub ores: Vec<String>,
}

/// Every part of `text` that `known` accepts, as flat `[start, length]` pairs in UTF-16 units.
pub(crate) fn spans_in(text: &str, most_chars: usize, known: impl Fn(&str) -> bool) -> Vec<u32> {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut found = Vec::new();
    let mut utf16 = 0u32;
    for (at, &(start, ch)) in chars.iter().enumerate() {
        let longest = most_chars.min(chars.len() - at);
        for len in (2..=longest).rev() {
            let end = chars.get(at + len).map_or(text.len(), |&(index, _)| index);
            let name = &text[start..end];
            if known(name) {
                found.extend([utf16, name.encode_utf16().count() as u32]);
            }
        }
        utf16 += ch.len_utf16() as u32;
    }
    found
}

impl Catalog {
    fn item(&self, id: &str) -> Option<&CatalogItem> {
        self.by_id.get(id).map(|&index| &self.items[index])
    }

    /// The first item with exactly this display name.
    pub(crate) fn exact(&self, name: &str) -> Option<&CatalogItem> {
        let index = self.by_name.get_or_init(|| {
            let mut names = std::collections::HashMap::with_capacity(self.items.len());
            for (index, item) in self.items.iter().enumerate() {
                names.entry(item.name.clone()).or_insert(index);
            }
            names
        });
        index.get(name).map(|&index| &self.items[index])
    }

    /// Every item name inside `text` as flat `[start, length]` pairs, longest first per position.
    /// Offsets are UTF-16 units so the caller can slice its own string.
    pub(crate) fn names_in(&self, text: &str) -> Vec<u32> {
        spans_in(text, MAX_LINK_CHARS, |name| self.exact(name).is_some())
    }

    pub(crate) fn by_type(&self, item_type: i32) -> Option<&CatalogItem> {
        let index = self.by_type.get_or_init(|| {
            let items = self.items.iter().enumerate();
            items.map(|(index, item)| (item.item_type, index)).collect()
        });
        index.get(&item_type).map(|&index| &self.items[index])
    }

    /// The recipe used for crafting trees. Recipes that only undo another one
    /// (platforms back into wood, walls back into blocks) are left out.
    pub(super) fn forward_recipe(&self, id: &str) -> Option<&RawRecipe> {
        let recipe = self.recipes.get(id)?;
        if let [only] = recipe.ingredients.as_slice()
            && only.count >= 2
            && let Some(source) = only.item_id.as_deref()
            && let Some(origin) = self.recipes.get(source)
            && let [back] = origin.ingredients.as_slice()
            && back.item_id.as_deref() == Some(id)
        {
            return None;
        }
        Some(recipe)
    }

    /// The recipe shown below an ingredient in the tree. Swaps that lead back to something
    /// already being made are left out.
    pub(super) fn branch_recipe(
        &self,
        id: &str,
        ancestors: &HashSet<String>,
    ) -> Option<&RawRecipe> {
        self.forward_recipe(id).filter(|recipe| {
            !self.is_gathered(id, recipe)
                || !recipe.ingredients.iter().any(|part| {
                    part.item_id
                        .as_deref()
                        .is_some_and(|part| part == id || ancestors.contains(part))
                })
        })
    }

    /// The recipe that breaks an ingredient down further when adding up materials.
    pub(super) fn ingredient_recipe(&self, id: &str) -> Option<&RawRecipe> {
        self.forward_recipe(id)
            .filter(|recipe| !self.is_gathered(id, recipe))
    }

    /// Whether the usual way to get it is to pick it up, not to craft it. Data exported
    /// before `convert` existed must not break such a material down either.
    pub(super) fn is_gathered(&self, id: &str, recipe: &RawRecipe) -> bool {
        recipe.convert
            || self
                .by_id
                .get(id)
                .is_some_and(|&at| found_in_world(self.items[at].item_type).is_some())
    }

    fn uses(&self, id: &str) -> impl Iterator<Item = &CatalogItem> {
        self.used_in
            .get(id)
            .into_iter()
            .flatten()
            .map(|&index| &self.items[index])
            .filter(move |item| item.id != id && self.forward_recipe(&item.id).is_some())
    }

    /// Items crafted directly from `id`, the ones that lead furthest first.
    pub(crate) fn upgrades(&self, id: &str) -> Vec<Upgrade> {
        let mut list: Vec<Upgrade> = self
            .uses(id)
            .map(|item| Upgrade {
                id: item.id.clone(),
                item_type: item.item_type,
                name: item.name.clone(),
                station: self
                    .recipes
                    .get(&item.id)
                    .map_or_else(String::new, |recipe| recipe.station.clone()),
                uses: self.uses(&item.id).count(),
            })
            .collect();
        list.sort_by(|a, b| {
            b.uses
                .cmp(&a.uses)
                .then_with(|| a.item_type.cmp(&b.item_type))
        });
        list
    }

    /// Every pickaxe of at least 35% power, with the listed ores its recipe needs.
    pub(crate) fn pickaxes(&self, ores: &[String]) -> Vec<Pickaxe> {
        self.items
            .iter()
            .filter(|item| matches!(item.mod_key, "vanilla" | "calamity" | "thorium"))
            // Drills mirror the pickaxe of their tier and would double every entry.
            .filter(|item| !item.name.contains('钻') || item.name.contains("斧钻"))
            .filter_map(|item| {
                let power = pick_power(&item.stats).filter(|&power| power >= 35)?;
                let recipe = self.recipes.get(&item.id);
                let mut found = Vec::new();
                if recipe.is_some() {
                    let mut seen = HashSet::new();
                    self.collect_ores(&item.id, ores, 0, &mut seen, &mut found);
                }
                Some(Pickaxe {
                    id: item.id.clone(),
                    item_type: item.item_type,
                    name: item.name.clone(),
                    mod_key: item.mod_key,
                    power,
                    craftable: recipe.is_some(),
                    materials: recipe.map_or_else(Vec::new, |recipe| {
                        recipe
                            .ingredients
                            .iter()
                            .map(|part| {
                                let kind = part.item_id.as_deref().and_then(|id| self.item(id));
                                [
                                    kind.map_or(0, |item| i64::from(item.item_type)),
                                    i64::from(part.count),
                                ]
                            })
                            .collect()
                    }),
                    ores: found,
                })
            })
            .collect()
    }

    fn collect_ores(
        &self,
        id: &str,
        ores: &[String],
        depth: usize,
        seen: &mut HashSet<String>,
        found: &mut Vec<String>,
    ) {
        if !seen.insert(id.to_owned()) {
            return;
        }
        if let Some(item) = self.item(id)
            && ores.contains(&item.name)
        {
            found.push(item.name.clone());
        }
        if depth >= MAX_ORE_DEPTH {
            return;
        }
        if let Some(recipe) = self.ingredient_recipe(id) {
            for next in recipe
                .ingredients
                .iter()
                .filter_map(|part| part.item_id.as_deref())
            {
                self.collect_ores(next, ores, depth + 1, seen, found);
            }
        }
    }
}

/// Where a material lies in the world. The game has no drop table to export for these.
pub(super) fn found_in_world(item_type: i32) -> Option<&'static str> {
    match item_type {
        29 => Some("在地下找到水晶之心，用镐敲下"),
        75 => Some("夜晚从天上掉落，日出后消失"),
        182 => Some("在地下挖钻石矿，或种钻石树"),
        _ => None,
    }
}

fn pick_power(stats: &[String]) -> Option<u32> {
    stats.iter().find_map(|stat| {
        let rest = stat.split_once("镐力")?.1.trim_start();
        let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
        digits.parse().ok()
    })
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn catalog(name: &str) -> Catalog {
        let root = std::env::temp_dir().join(format!("akashic_lookup_{name}"));
        fs::create_dir_all(root.join("data")).unwrap();
        let _ = fs::remove_file(root.join("data/catalog.cache.bin"));
        let part =
            |id: &str, count: u32| serde_json::json!({"itemId": id, "name": id, "count": count});
        let item = |id: &str, kind: i32, name: &str, stats: &[&str]| {
            serde_json::json!({"id": id, "type": kind, "name": name, "enName": id,
                "mod": "vanilla", "modName": "Vanilla", "stats": stats})
        };
        let json = serde_json::json!({
            "items": [
                item("Vanilla:Wood", 9, "木材", &[]),
                item("Vanilla:Platform", 94, "木平台", &[]),
                item("Vanilla:Ore", 12, "铜矿", &[]),
                item("Vanilla:Bar", 20, "铜锭", &[]),
                item("Vanilla:Pick", 3509, "铜镐", &["镐力 35%"]),
                item("Vanilla:Drill", 7, "铜钻头", &["镐力 35%"]),
            ],
            "recipes": {
                "Vanilla:Platform": {"station": "", "ingredients": [part("Vanilla:Wood", 1)]},
                "Vanilla:Wood": {"station": "", "ingredients": [part("Vanilla:Platform", 2)]},
                "Vanilla:Bar": {"station": "熔炉", "ingredients": [part("Vanilla:Ore", 3)]},
                "Vanilla:Pick": {"station": "铁砧",
                    "ingredients": [part("Vanilla:Bar", 8), part("Vanilla:Wood", 4)]},
            }
        });
        fs::write(root.join("data/catalog.json"), json.to_string()).unwrap();
        Catalog::load_from_resource_root(&root)
    }

    #[test]
    fn undo_recipes_do_not_enter_the_tree() {
        let catalog = catalog("undo");
        assert!(catalog.forward_recipe("Vanilla:Wood").is_none());
        assert!(catalog.forward_recipe("Vanilla:Platform").is_some());
        let names: Vec<_> = catalog
            .upgrades("Vanilla:Wood")
            .into_iter()
            .map(|up| up.name)
            .collect();
        assert_eq!(names, ["木平台", "铜镐"]);
        assert_eq!(catalog.upgrades("Vanilla:Ore")[0].uses, 1);
    }

    #[test]
    fn a_mod_conversion_does_not_replace_a_vanilla_material() {
        let root = std::env::temp_dir().join("akashic_lookup_gathered");
        fs::create_dir_all(root.join("data")).unwrap();
        let _ = fs::remove_file(root.join("data/catalog.cache.bin"));
        let item = |id: &str, kind: i32, name: &str, owner: &str| {
            serde_json::json!({"id": id, "type": kind, "name": name, "enName": id, "mod": owner,
                "modName": owner, "category": "material"})
        };
        let from = |id: &str, count: u32| {
            serde_json::json!({"station": "铁砧",
                "ingredients": [{"itemId": id, "name": id, "count": count}]})
        };
        // Older exports do not mark the conversion.
        for convert in [true, false] {
            let _ = fs::remove_file(root.join("data/catalog.cache.bin"));
            let json = serde_json::json!({
                "items": [
                    item("FallenStar", 75, "坠落之星", "vanilla"),
                    item("Soot", 5001, "凋星微尘", "calamity"),
                    item("HallowedBar", 1225, "神圣锭", "vanilla"),
                    item("HallowedOre", 5002, "神圣矿", "calamity"),
                    item("Flare", 5003, "风暴信号弹", "thorium"),
                    item("Blade", 5004, "圣剑", "thorium"),
                ],
                "recipes": {
                    "FallenStar": {"station": "铁砧", "convert": convert,
                        "ingredients": [{"itemId": "Soot", "name": "Soot", "count": 5}]},
                    "HallowedBar": from("HallowedOre", 4),
                    "Flare": from("FallenStar", 1),
                    "Blade": from("HallowedBar", 2),
                }
            });
            fs::write(root.join("data/catalog.json"), json.to_string()).unwrap();
            let catalog = Catalog::load_from_resource_root(&root);

            let flare = catalog.detail("Flare").unwrap();
            // The branch is there, but the star itself stays the material to look for.
            assert!(flare.tree[0].gathered);
            assert_eq!(flare.tree[0].children[0].name, "凋星微尘");
            assert_eq!(flare.total_materials.len(), 1);
            assert_eq!(flare.total_materials[0].name, "坠落之星");
            let blade = catalog.detail("Blade").unwrap();
            assert!(!blade.tree[0].gathered);
            assert_eq!(blade.total_materials[0].name, "神圣矿");
            // Its own page still shows the conversion, after the usual way to get it.
            let star = catalog.detail("FallenStar").unwrap();
            assert!(star.gathered);
            assert_eq!(star.tree[0].name, "凋星微尘");
            assert!(star.sources[0].text.contains("天上"));
            assert_eq!(star.sources.last().unwrap().kind, "craft");
        }
    }

    #[test]
    fn swaps_do_not_lead_back_to_what_is_being_made() {
        let root = std::env::temp_dir().join("akashic_lookup_swaps");
        fs::create_dir_all(root.join("data")).unwrap();
        let _ = fs::remove_file(root.join("data/catalog.cache.bin"));
        let item = |id: &str, kind: i32| {
            serde_json::json!({"id": id, "type": kind, "name": id, "enName": id,
                "mod": "vanilla", "modName": "Vanilla"})
        };
        let from = |id: &str, convert: bool| {
            serde_json::json!({"station": "", "convert": convert,
                "ingredients": [{"itemId": id, "name": id, "count": 1}]})
        };
        let json = serde_json::json!({
            "items": [item("Ichor", 1332), item("Flame", 522), item("Sword", 5005)],
            "recipes": {
                "Ichor": from("Flame", true),
                "Flame": from("Ichor", true),
                "Sword": from("Ichor", false),
            }
        });
        fs::write(root.join("data/catalog.json"), json.to_string()).unwrap();
        let catalog = Catalog::load_from_resource_root(&root);

        let sword = catalog.detail("Sword").unwrap();
        assert_eq!(sword.total_materials[0].name, "Ichor");
        assert_eq!(sword.tree[0].children[0].name, "Flame");
        assert!(sword.tree[0].children[0].children.is_empty());
        assert!(catalog.detail("Ichor").unwrap().tree[0].children.is_empty());
    }

    #[test]
    fn pickaxes_know_the_ore_behind_their_bars() {
        let picks = catalog("picks").pickaxes(&["铜矿".to_owned(), "铁矿".to_owned()]);
        assert_eq!(picks.len(), 1);
        assert_eq!(
            (picks[0].power, picks[0].ores.as_slice()),
            (35, &["铜矿".to_owned()][..])
        );
        assert_eq!(picks[0].materials, [[20, 8], [9, 4]]);
    }

    #[test]
    fn names_are_found_with_utf16_offsets() {
        let catalog = catalog("names");
        assert_eq!(catalog.names_in("😀用铜锭做木平台"), [3, 2, 6, 3]);
        assert!(catalog.exact("铜").is_none());
    }
}
