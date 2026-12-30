//! Full 11,636-item Terraria + Calamity + Thorium + MagicStorage catalog with Rust `pinyin`
//! search, recursive crafting trees, and total base materials aggregation.

use std::{
    borrow::Cow,
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::Path,
    sync::OnceLock,
};

mod lookup;
pub(crate) use lookup::spans_in;

use pinyin::ToPinyin;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCatalog {
    #[serde(default)]
    items: Vec<RawItem>,
    #[serde(default)]
    recipes: HashMap<String, RawRecipe>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ItemSource {
    pub kind: String,
    pub text: String,
}

/// What one mod did to an item it does not own.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub(crate) struct ItemChange {
    pub r#mod: String,
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawItem {
    id: String,
    #[serde(rename = "type")]
    item_type: i32,
    name: String,
    en_name: String,
    #[serde(default)]
    r#mod: String,
    #[serde(default)]
    mod_name: String,
    #[serde(default)]
    category: String,
    #[serde(default)]
    damage_class: String,
    #[serde(default)]
    rarity: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    stats: Vec<String>,
    #[serde(default)]
    sources: Vec<ItemSource>,
    /// Most items have none, which the export writes as `null`.
    #[serde(default)]
    changes: Option<Vec<ItemChange>>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawRecipe {
    pub station: String,
    pub ingredients: Vec<RawIngredient>,
    /// Another way to get something that is normally found; decided by the export,
    /// which sees every recipe of the item.
    #[serde(default)]
    pub convert: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawIngredient {
    #[serde(default)]
    pub item_id: Option<String>,
    pub name: String,
    pub count: u32,
}

#[derive(Debug, Clone)]
pub(crate) struct CatalogItem {
    pub id: String,
    pub item_type: i32,
    pub name: String,
    pub en_name: String,
    pub mod_key: &'static str,
    pub mod_label: &'static str,
    pub category: &'static str,
    pub class_key: &'static str,
    pub rarity: String,
    pub summary: String,
    summary_lower: String,
    pub stats: Vec<String>,
    pub sources: Vec<ItemSource>,
    changes: Vec<ItemChange>,
    pub has_recipe: bool,
    name_lower: String,
    en_lower: String,
    py_full: String,
    py_initials: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SearchHit {
    pub id: String,
    pub item_type: i32,
    pub name: String,
    pub mod_key: &'static str,
    pub mod_label: &'static str,
    pub category: &'static str,
    pub has_recipe: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SearchResponse {
    pub total: usize,
    pub items: Vec<SearchHit>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TreeNode {
    pub id: Option<String>,
    pub item_type: i32,
    pub name: String,
    pub count: u32,
    pub station: Option<String>,
    /// Usually picked up. The branch is only another way to get it, so totals stop here.
    pub gathered: bool,
    pub children: Vec<TreeNode>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MaterialTotal {
    pub id: Option<String>,
    pub item_type: i32,
    pub name: String,
    pub count: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ItemDetail {
    pub id: String,
    pub item_type: i32,
    pub name: String,
    pub en_name: String,
    pub mod_key: &'static str,
    pub mod_label: &'static str,
    pub category: &'static str,
    pub class_key: &'static str,
    pub rarity: String,
    pub summary: String,
    pub stats: Vec<String>,
    pub sources: Vec<ItemSource>,
    pub changes: Vec<ItemChange>,
    pub station: Option<String>,
    pub tree: Vec<TreeNode>,
    pub total_materials: Vec<MaterialTotal>,
    /// Found in the world; the recipe is only another way to get it.
    pub gathered: bool,
}

type CharIndex = HashMap<char, Vec<u32>>;
type BigramIndex = HashMap<[u8; 2], Vec<u32>>;
/// A mod that adds something, and how much.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct ModCount {
    pub id: String,
    pub count: usize,
}

/// Which mod every item comes from. Any mod that adds items has its own group here,
/// known to the book or not.
#[derive(Default)]
struct ModIndex {
    mods: Vec<ModCount>,
    /// Position in `mods` of each item's mod.
    of_item: Vec<u32>,
    /// Item positions of each mod by `cat_slot` (`0` = all categories).
    buckets: Vec<[Vec<u32>; 5]>,
}
/// Pre-indexed item positions by class (`0..7`: melee..healer) for instant class filter clicks.
type ClassBuckets = [Vec<u32>; 7];
/// Pre-indexed item positions by single ASCII alphanumeric (`0-9`, `a-z`) for instant 1-letter search.
type AsciiCharIndex = [Vec<u32>; 36];

pub(crate) struct Catalog {
    items: Vec<CatalogItem>,
    by_id: HashMap<String, usize>,
    /// Display name -> first item with it, built on the first lookup.
    by_name: OnceLock<HashMap<String, usize>>,
    /// Game item type -> item, built on the first lookup.
    by_type: OnceLock<HashMap<i32, usize>>,
    recipes: HashMap<String, RawRecipe>,
    used_in: HashMap<String, Vec<usize>>,
    /// Inverted index: CJK/Unicode character -> sorted item indices containing that character.
    char_index: CharIndex,
    /// Inverted index: ASCII 2-byte gram -> sorted item indices matching name/en/pinyin/initials/summary.
    bigram_index: BigramIndex,
    /// Inverted index: single ASCII alphanumeric (`0-9`, `a-z`) -> sorted item indices.
    ascii_char_index: AsciiCharIndex,
    /// Grouped by mod for O(limit) empty-query mod/category toggles.
    by_mod: ModIndex,
    /// Pre-grouped indices for instant empty-query class filtering.
    class_buckets: ClassBuckets,
}

const CACHE_MAGIC: &[u8; 8] = b"AKCAT001";
const CACHE_VERSION: u32 = 7;

impl Catalog {
    pub(crate) fn load_from_resource_root(resource_root: &Path) -> Self {
        let data_dir = resource_root.join("data");
        let path = data_dir.join("catalog.json");
        let cache_path = data_dir.join("catalog.cache.bin");
        let source_sig = file_fingerprint(&path);

        if let Some((src_len, src_hash)) = source_sig
            && let Some(cached) = Self::load_binary_cache(&cache_path, src_len, src_hash)
        {
            return cached;
        }

        let Ok(text) = fs::read_to_string(&path) else {
            return Self::empty();
        };
        let Ok(raw) = serde_json::from_str::<RawCatalog>(&text) else {
            return Self::empty();
        };

        let mut items = Vec::with_capacity(raw.items.len());
        let mut by_id = HashMap::with_capacity(raw.items.len());

        for r in raw.items {
            if is_placeholder(&r, raw.recipes.contains_key(&r.id)) {
                continue;
            }
            if by_id.contains_key(&r.id) {
                continue;
            }

            let (mod_key, mod_label) = normalize_mod(&r.r#mod, &r.mod_name);
            let category = normalize_category(&r.category);
            let (name, summary) = apply_zh_override(&r.id, r.name, r.summary);
            let class_key = normalize_or_infer_class(&r.damage_class, &name, &summary);
            let summary_lower = summary.to_lowercase();
            let (py_full, py_initials) = compute_pinyin(&name);
            let has_recipe = raw.recipes.contains_key(&r.id);

            let idx = items.len();
            by_id.insert(r.id.clone(), idx);
            items.push(CatalogItem {
                id: r.id,
                item_type: r.item_type,
                name_lower: name.to_lowercase(),
                en_lower: r.en_name.to_lowercase(),
                name,
                en_name: r.en_name,
                mod_key,
                mod_label,
                category,
                class_key,
                rarity: r.rarity,
                summary,
                summary_lower,
                stats: r.stats,
                sources: r.sources,
                changes: r.changes.unwrap_or_default(),
                has_recipe,
                py_full,
                py_initials,
            });
        }

        let mut used_in: HashMap<String, Vec<usize>> = HashMap::new();
        for (result_id, recipe) in &raw.recipes {
            let Some(&res_idx) = by_id.get(result_id) else {
                continue;
            };
            for ing in &recipe.ingredients {
                if let Some(ing_id) = &ing.item_id {
                    let list = used_in.entry(ing_id.clone()).or_default();
                    if !list.contains(&res_idx) {
                        list.push(res_idx);
                    }
                }
            }
        }

        let (char_index, bigram_index, ascii_char_index) = build_inverted_index(&items);
        let by_mod = ModIndex::new(&items);
        let class_buckets = build_class_buckets(&items);

        let catalog = Self {
            items,
            by_id,
            by_name: OnceLock::new(),
            by_type: OnceLock::new(),
            recipes: raw.recipes,
            used_in,
            char_index,
            bigram_index,
            ascii_char_index,
            by_mod,
            class_buckets,
        };

        if let Some((src_len, src_hash)) = source_sig {
            let _ = catalog.save_binary_cache(&cache_path, src_len, src_hash);
        }

        catalog
    }

    fn save_binary_cache(
        &self,
        cache_path: &Path,
        source_len: u64,
        source_hash: u64,
    ) -> std::io::Result<()> {
        let mut buf = Vec::with_capacity(6 * 1024 * 1024);
        buf.extend_from_slice(CACHE_MAGIC);
        write_u32(&mut buf, CACHE_VERSION);
        write_u64(&mut buf, source_len);
        write_u64(&mut buf, source_hash);

        write_u32(&mut buf, self.items.len() as u32);
        for it in &self.items {
            write_str(&mut buf, &it.id);
            write_i32(&mut buf, it.item_type);
            write_str(&mut buf, &it.name);
            write_str(&mut buf, &it.en_name);
            buf.push(mod_slot(it.mod_key) as u8);
            buf.push(category_slot(it.category) as u8);
            buf.push(class_slot(it.class_key));
            buf.push(u8::from(it.has_recipe));
            write_str(&mut buf, &it.rarity);
            write_str(&mut buf, &it.summary);
            write_str(&mut buf, &it.summary_lower);
            write_u32(&mut buf, it.stats.len() as u32);
            for s in &it.stats {
                write_str(&mut buf, s);
            }
            write_u32(&mut buf, it.sources.len() as u32);
            for src in &it.sources {
                write_str(&mut buf, &src.kind);
                write_str(&mut buf, &src.text);
            }
            write_u32(&mut buf, it.changes.len() as u32);
            for change in &it.changes {
                write_str(&mut buf, &change.r#mod);
                write_u32(&mut buf, change.lines.len() as u32);
                for line in &change.lines {
                    write_str(&mut buf, line);
                }
            }
            write_str(&mut buf, &it.name_lower);
            write_str(&mut buf, &it.en_lower);
            write_str(&mut buf, &it.py_full);
            write_str(&mut buf, &it.py_initials);
        }

        write_u32(&mut buf, self.recipes.len() as u32);
        for (id, rec) in &self.recipes {
            write_str(&mut buf, id);
            write_str(&mut buf, &rec.station);
            buf.push(u8::from(rec.convert));
            write_u32(&mut buf, rec.ingredients.len() as u32);
            for ing in &rec.ingredients {
                match &ing.item_id {
                    Some(iid) => {
                        buf.push(1);
                        write_str(&mut buf, iid);
                    }
                    None => buf.push(0),
                }
                write_str(&mut buf, &ing.name);
                write_u32(&mut buf, ing.count);
            }
        }

        write_u32(&mut buf, self.used_in.len() as u32);
        for (id, indices) in &self.used_in {
            write_str(&mut buf, id);
            write_u32(&mut buf, indices.len() as u32);
            for &idx in indices {
                write_u32(&mut buf, idx as u32);
            }
        }

        write_u32(&mut buf, self.char_index.len() as u32);
        for (&ch, indices) in &self.char_index {
            write_u32(&mut buf, ch as u32);
            write_u32_slice(&mut buf, indices);
        }

        write_u32(&mut buf, self.bigram_index.len() as u32);
        for (&bg, indices) in &self.bigram_index {
            buf.extend_from_slice(&bg);
            write_u32_slice(&mut buf, indices);
        }

        for bucket in &self.ascii_char_index {
            write_u32_slice(&mut buf, bucket);
        }

        for bucket in &self.class_buckets {
            write_u32_slice(&mut buf, bucket);
        }

        let tmp = cache_path.with_extension("bin.tmp");
        fs::write(&tmp, &buf)?;
        if fs::rename(&tmp, cache_path).is_err() {
            fs::write(cache_path, &buf)?;
            let _ = fs::remove_file(&tmp);
        }
        Ok(())
    }

    fn load_binary_cache(cache_path: &Path, expected_len: u64, expected_hash: u64) -> Option<Self> {
        let bytes = fs::read(cache_path).ok()?;
        let mut rd = BinReader::new(&bytes);
        if rd.read_bytes(8)? != CACHE_MAGIC {
            return None;
        }
        if rd.read_u32()? != CACHE_VERSION {
            return None;
        }
        if rd.read_u64()? != expected_len || rd.read_u64()? != expected_hash {
            return None;
        }

        let item_count = rd.read_u32()? as usize;
        let mut items = Vec::with_capacity(item_count);
        let mut by_id = HashMap::with_capacity(item_count);

        for idx in 0..item_count {
            let id = rd.read_string()?;
            let item_type = rd.read_i32()?;
            let name = rd.read_string()?;
            let en_name = rd.read_string()?;
            let (mod_key, mod_label) = mod_from_slot(rd.read_u8()?);
            let category = category_from_slot(rd.read_u8()?);
            let class_key = class_from_slot(rd.read_u8()?);
            let has_recipe = rd.read_u8()? != 0;
            let rarity = rd.read_string()?;
            let summary = rd.read_string()?;
            let summary_lower = rd.read_string()?;
            let stat_count = rd.read_u32()? as usize;
            let mut stats = Vec::with_capacity(stat_count);
            for _ in 0..stat_count {
                stats.push(rd.read_string()?);
            }
            let src_count = rd.read_u32()? as usize;
            let mut sources = Vec::with_capacity(src_count);
            for _ in 0..src_count {
                let kind = rd.read_string()?;
                let text = rd.read_string()?;
                sources.push(ItemSource { kind, text });
            }
            let change_count = rd.read_u32()? as usize;
            let mut changes = Vec::with_capacity(change_count);
            for _ in 0..change_count {
                let r#mod = rd.read_string()?;
                let lines = (0..rd.read_u32()?)
                    .map(|_| rd.read_string())
                    .collect::<Option<Vec<_>>>()?;
                changes.push(ItemChange { r#mod, lines });
            }
            let name_lower = rd.read_string()?;
            let en_lower = rd.read_string()?;
            let py_full = rd.read_string()?;
            let py_initials = rd.read_string()?;

            by_id.insert(id.clone(), idx);
            items.push(CatalogItem {
                id,
                item_type,
                name,
                en_name,
                mod_key,
                mod_label,
                category,
                class_key,
                rarity,
                summary,
                summary_lower,
                stats,
                sources,
                changes,
                has_recipe,
                name_lower,
                en_lower,
                py_full,
                py_initials,
            });
        }

        let recipe_count = rd.read_u32()? as usize;
        let mut recipes = HashMap::with_capacity(recipe_count);
        for _ in 0..recipe_count {
            let id = rd.read_string()?;
            let station = rd.read_string()?;
            let convert = rd.read_u8()? != 0;
            let ing_count = rd.read_u32()? as usize;
            let mut ingredients = Vec::with_capacity(ing_count);
            for _ in 0..ing_count {
                let has_iid = rd.read_u8()? != 0;
                let item_id = if has_iid {
                    Some(rd.read_string()?)
                } else {
                    None
                };
                let name = rd.read_string()?;
                let count = rd.read_u32()?;
                ingredients.push(RawIngredient {
                    item_id,
                    name,
                    count,
                });
            }
            recipes.insert(
                id,
                RawRecipe {
                    station,
                    ingredients,
                    convert,
                },
            );
        }

        let used_in_count = rd.read_u32()? as usize;
        let mut used_in = HashMap::with_capacity(used_in_count);
        for _ in 0..used_in_count {
            let id = rd.read_string()?;
            let n = rd.read_u32()? as usize;
            let mut list = Vec::with_capacity(n);
            for _ in 0..n {
                list.push(rd.read_u32()? as usize);
            }
            used_in.insert(id, list);
        }

        let char_count = rd.read_u32()? as usize;
        let mut char_index = HashMap::with_capacity(char_count);
        for _ in 0..char_count {
            let ch = char::from_u32(rd.read_u32()?)?;
            let indices = rd.read_u32_vec()?;
            char_index.insert(ch, indices);
        }

        let bg_count = rd.read_u32()? as usize;
        let mut bigram_index = HashMap::with_capacity(bg_count);
        for _ in 0..bg_count {
            let b = rd.read_bytes(2)?;
            let indices = rd.read_u32_vec()?;
            bigram_index.insert([b[0], b[1]], indices);
        }

        let mut ascii_char_index: AsciiCharIndex = std::array::from_fn(|_| Vec::new());
        for bucket in &mut ascii_char_index {
            *bucket = rd.read_u32_vec()?;
        }

        let mut class_buckets: ClassBuckets = Default::default();
        for bucket in &mut class_buckets {
            *bucket = rd.read_u32_vec()?;
        }

        Some(Self {
            by_mod: ModIndex::new(&items),
            items,
            by_id,
            by_name: OnceLock::new(),
            by_type: OnceLock::new(),
            recipes,
            used_in,
            char_index,
            bigram_index,
            ascii_char_index,
            class_buckets,
        })
    }

    pub(crate) fn empty() -> Self {
        Self {
            items: Vec::new(),
            by_id: HashMap::new(),
            by_name: OnceLock::new(),
            by_type: OnceLock::new(),
            recipes: HashMap::new(),
            used_in: HashMap::new(),
            char_index: HashMap::new(),
            bigram_index: HashMap::new(),
            ascii_char_index: std::array::from_fn(|_| Vec::new()),
            by_mod: ModIndex::default(),
            class_buckets: Default::default(),
        }
    }

    /// Searches all items using Chinese, English, full Pinyin, Pinyin initials, and full-text
    /// tooltip keywords (`summary_lower`), plus optional class filtering (`all` or class key).
    /// Name/pinyin matches are always ranked ahead of tooltip-only matches.
    /// `mods` are mod names as in item ids; none means every mod. `changed_by` keeps only
    /// items that one of those mods changed.
    #[expect(clippy::too_many_arguments, reason = "one per filter of the page")]
    pub(crate) fn search(
        &self,
        query: &str,
        mods: &[String],
        changed_by: &[String],
        category: &str,
        class_filter: &str,
        offset: usize,
        limit: usize,
    ) -> SearchResponse {
        let q = query.trim().to_lowercase();
        let wanted = self.by_mod.wanted(mods);
        let has_class = !class_filter.is_empty() && class_filter != "all";
        if q.is_empty() && !has_class && changed_by.is_empty() {
            return self.search_by_buckets(&wanted, category, offset, limit);
        }

        let q_nospace: String = q.chars().filter(|c| !c.is_whitespace()).collect();
        let total_cap = offset.saturating_add(limit);
        let mut primary: Vec<usize> = Vec::with_capacity(total_cap.min(64));
        let mut primary_total = 0usize;
        let mut secondary: Vec<usize> = Vec::with_capacity(total_cap.min(64));
        let mut secondary_total = 0usize;

        let mut visit = |idx: usize| {
            let it = &self.items[idx];
            if !wanted[self.by_mod.of_item[idx] as usize] {
                return;
            }
            if category != "all" && it.category != category {
                return;
            }
            if has_class && it.class_key != class_filter {
                return;
            }
            if !changed_by.is_empty()
                && !it.changes.iter().any(|one| changed_by.contains(&one.r#mod))
            {
                return;
            }
            if q.is_empty() || matches_item(it, &q, &q_nospace) {
                primary_total += 1;
                if primary.len() < total_cap {
                    primary.push(idx);
                }
            } else if it.summary_lower.contains(&q) || it.summary_lower.contains(&q_nospace) {
                secondary_total += 1;
                if primary.len() + secondary.len() < total_cap {
                    secondary.push(idx);
                }
            }
        };

        let class_slice = if has_class {
            let slot = class_slot(class_filter);
            if slot > 0 {
                Some(self.class_buckets[(slot - 1) as usize].as_slice())
            } else {
                Some(&[][..])
            }
        } else {
            None
        };

        if let Some(candidates) = self.candidate_indices(&q, &q_nospace, class_slice) {
            for &idx in candidates.as_ref() {
                visit(idx as usize);
            }
        } else {
            for idx in 0..self.items.len() {
                visit(idx);
            }
        }

        let total = primary_total + secondary_total;
        let items = primary
            .into_iter()
            .chain(secondary)
            .skip(offset)
            .take(limit)
            .map(|idx| make_search_hit(&self.items[idx]))
            .collect();

        SearchResponse { total, items }
    }

    /// O(offset + limit) k-way merge across the enabled `(mod, category)` buckets.
    fn search_by_buckets(
        &self,
        wanted: &[bool],
        category: &str,
        offset: usize,
        limit: usize,
    ) -> SearchResponse {
        let cat_idx = category_slot(category);
        let active: Vec<&[u32]> = (self.by_mod.buckets.iter().zip(wanted))
            .filter(|(buckets, wanted)| **wanted && !buckets[cat_idx].is_empty())
            .map(|(buckets, _)| buckets[cat_idx].as_slice())
            .collect();
        let total = active.iter().map(|slice| slice.len()).sum();

        if limit == 0 || offset >= total {
            return SearchResponse {
                total,
                items: Vec::new(),
            };
        }

        // Single enabled mod bucket: direct O(limit) slice without k-way merge
        if let [slice] = active[..] {
            let end = (offset + limit).min(slice.len());
            let items = slice[offset..end]
                .iter()
                .map(|&idx| make_search_hit(&self.items[idx as usize]))
                .collect();
            return SearchResponse { total, items };
        }

        // K-way merge preserving canonical catalog index order, stopping after offset + limit
        let mut cursors = vec![0usize; active.len()];
        let mut hits = Vec::with_capacity(limit.min(64));
        let mut seen = 0usize;
        let target = offset.saturating_add(limit);

        while seen < target {
            let mut best_k = usize::MAX;
            let mut best_idx = u32::MAX;
            for (k, slice) in active.iter().enumerate() {
                if let Some(&v) = slice.get(cursors[k])
                    && v < best_idx
                {
                    best_idx = v;
                    best_k = k;
                }
            }
            if best_k == usize::MAX {
                break;
            }
            cursors[best_k] += 1;
            if seen >= offset {
                hits.push(make_search_hit(&self.items[best_idx as usize]));
            }
            seen += 1;
        }

        SearchResponse { total, items: hits }
    }

    /// Every mod with items: the ones the book covers first, then by number of items.
    pub(crate) fn mods(&self) -> &[ModCount] {
        &self.by_mod.mods
    }

    /// Every mod that changed items of others, and how many.
    pub(crate) fn changing_mods(&self) -> Vec<ModCount> {
        count_mods(
            (self.items.iter()).flat_map(|it| it.changes.iter().map(|one| one.r#mod.as_str())),
        )
    }

    /// Intersects the rarest pre-sorted posting lists covering `(q, q_nospace, class_slice)` so
    /// multi-character queries narrow 11k+ items down to a handful of candidates in microseconds.
    fn candidate_indices<'a>(
        &'a self,
        q: &str,
        q_nospace: &str,
        class_slice: Option<&'a [u32]>,
    ) -> Option<Cow<'a, [u32]>> {
        let mut lists: Vec<&'a [u32]> = Vec::with_capacity(8);

        if let Some(cs) = class_slice {
            if cs.is_empty() {
                return Some(Cow::Borrowed(&[]));
            }
            lists.push(cs);
        }

        for ch in q_nospace.chars() {
            if !ch.is_ascii() {
                let list = self.char_index.get(&ch).map(Vec::as_slice).unwrap_or(&[]);
                if list.is_empty() {
                    return Some(Cow::Borrowed(&[]));
                }
                lists.push(list);
            }
        }

        for tok in q.split_whitespace() {
            let bytes = tok.as_bytes();
            let mut had_bigram = false;
            for win in bytes.windows(2) {
                if win[0].is_ascii_alphanumeric() && win[1].is_ascii_alphanumeric() {
                    had_bigram = true;
                    let list = self
                        .bigram_index
                        .get(&[win[0], win[1]])
                        .map(Vec::as_slice)
                        .unwrap_or(&[]);
                    if list.is_empty() {
                        return Some(Cow::Borrowed(&[]));
                    }
                    lists.push(list);
                }
            }
            if !had_bigram {
                for &b in bytes {
                    if let Some(slot) = ascii_alnum_slot(b) {
                        let list = self.ascii_char_index[slot].as_slice();
                        if list.is_empty() {
                            return Some(Cow::Borrowed(&[]));
                        }
                        lists.push(list);
                    }
                }
            }
        }

        if lists.is_empty() {
            return None;
        }
        if lists.len() == 1 {
            return Some(Cow::Borrowed(lists[0]));
        }

        lists.sort_unstable_by_key(|l| l.len());
        // If the rarest list is already tiny, no intersection allocation is needed
        if lists[0].len() <= 24 {
            return Some(Cow::Borrowed(lists[0]));
        }

        let mut acc = intersect_sorted(lists[0], lists[1]);
        for &next in lists.iter().skip(2).take(3) {
            if acc.len() <= 16 {
                break;
            }
            acc = intersect_sorted(&acc, next);
        }
        Some(Cow::Owned(acc))
    }

    pub(crate) fn detail(&self, id: &str) -> Option<ItemDetail> {
        let &idx = self.by_id.get(id)?;
        let it = &self.items[idx];
        let recipe = self.recipes.get(id);
        let forward = self.forward_recipe(id);

        let mut tree = Vec::new();
        let mut totals_map: HashMap<String, MaterialTotal> = HashMap::new();

        if let Some(rec) = forward {
            let mut ancestors = HashSet::new();
            ancestors.insert(it.id.clone());
            for ing in &rec.ingredients {
                tree.push(self.build_tree_node(ing, 0, &ancestors));
                self.collect_totals(ing, 1, 0, &ancestors, &mut totals_map);
            }
        }

        let mut total_materials: Vec<MaterialTotal> = totals_map.into_values().collect();
        total_materials.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));

        let gathered = recipe.is_some_and(|recipe| self.is_gathered(&it.id, recipe));
        let mut sources = it.sources.clone();
        if let Some(text) = lookup::found_in_world(it.item_type) {
            sources.insert(
                0,
                ItemSource {
                    kind: "info".to_owned(),
                    text: text.to_owned(),
                },
            );
        }
        if let Some(rec) = recipe {
            let text = if rec.station.is_empty() || rec.station == "徒手合成" {
                "徒手合成".to_owned()
            } else {
                format!("在「{}」合成", rec.station)
            };
            // The export lists only alternative recipes as sources.
            if !sources.iter().any(|s| s.text == text) {
                let place = if gathered { sources.len() } else { 0 };
                sources.insert(
                    place,
                    ItemSource {
                        kind: "craft".to_owned(),
                        text,
                    },
                );
            }
        }
        if let Some(hint) = extract_tooltip_source(&it.summary)
            && !sources.iter().any(|s| s.text.contains(&hint))
        {
            sources.push(ItemSource {
                kind: "info".to_owned(),
                text: hint,
            });
        }

        Some(ItemDetail {
            id: it.id.clone(),
            item_type: it.item_type,
            name: it.name.clone(),
            en_name: it.en_name.clone(),
            mod_key: it.mod_key,
            mod_label: it.mod_label,
            category: it.category,
            class_key: it.class_key,
            rarity: it.rarity.clone(),
            summary: it.summary.clone(),
            stats: it.stats.clone(),
            sources,
            changes: it.changes.clone(),
            station: forward.map(|r| r.station.clone()),
            tree,
            total_materials,
            gathered,
        })
    }

    pub(crate) fn find_id_by_name(&self, query: &str) -> Option<String> {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return None;
        }
        if let Some(it) = self
            .items
            .iter()
            .find(|it| it.name_lower == q || it.en_lower == q)
        {
            return Some(it.id.clone());
        }
        let q_ns: String = q.chars().filter(|c| !c.is_whitespace()).collect();
        self.items
            .iter()
            .find(|it| matches_item(it, &q, &q_ns))
            .map(|it| it.id.clone())
    }

    /// Returns up to `limit` most frequent non-ASCII characters across the catalog so runtime
    /// font atlases can load every item-name glyph once and avoid rebuilds while typing.
    pub(crate) fn top_cjk_chars(&self, limit: usize) -> String {
        if limit == 0 || self.char_index.is_empty() {
            return String::new();
        }
        let mut ranked: Vec<(char, usize)> = self
            .char_index
            .iter()
            .map(|(&ch, list)| (ch, list.len()))
            .collect();
        ranked.sort_unstable_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        ranked.into_iter().take(limit).map(|(ch, _)| ch).collect()
    }

    fn build_tree_node(
        &self,
        ing: &RawIngredient,
        depth: usize,
        ancestors: &HashSet<String>,
    ) -> TreeNode {
        let linked = ing
            .item_id
            .as_deref()
            .and_then(|id| self.by_id.get(id).map(|&i| &self.items[i]));

        let mut children = Vec::new();
        let mut station = None;
        let mut gathered = false;

        if let Some(item) = linked
            && depth < 4
            && !ancestors.contains(&item.id)
            && let Some(rec) = self.branch_recipe(&item.id, ancestors)
        {
            gathered = self.is_gathered(&item.id, rec);
            station = Some(rec.station.clone());
            let mut next = ancestors.clone();
            next.insert(item.id.clone());
            for sub in &rec.ingredients {
                children.push(self.build_tree_node(sub, depth + 1, &next));
            }
        }

        TreeNode {
            id: linked.map(|l| l.id.clone()),
            item_type: linked.map_or(0, |l| l.item_type),
            name: linked.map_or_else(|| ing.name.clone(), |l| l.name.clone()),
            count: ing.count,
            station,
            gathered,
            children,
        }
    }

    fn collect_totals(
        &self,
        ing: &RawIngredient,
        mult: u32,
        depth: usize,
        ancestors: &HashSet<String>,
        out: &mut HashMap<String, MaterialTotal>,
    ) {
        let needed = ing.count.saturating_mul(mult);
        let linked = ing
            .item_id
            .as_deref()
            .and_then(|id| self.by_id.get(id).map(|&i| &self.items[i]));

        if let Some(item) = linked
            && depth < 7
            && !ancestors.contains(&item.id)
            && let Some(rec) = self.ingredient_recipe(&item.id)
            && !rec.ingredients.is_empty()
        {
            let mut next = ancestors.clone();
            next.insert(item.id.clone());
            for sub in &rec.ingredients {
                self.collect_totals(sub, needed, depth + 1, &next, out);
            }
            return;
        }

        let key = linked.map_or_else(|| ing.name.clone(), |l| l.id.clone());
        out.entry(key)
            .and_modify(|e| e.count = e.count.saturating_add(needed))
            .or_insert_with(|| MaterialTotal {
                id: linked.map(|l| l.id.clone()),
                item_type: linked.map_or(0, |l| l.item_type),
                name: linked.map_or_else(|| ing.name.clone(), |l| l.name.clone()),
                count: needed,
            });
    }
}

fn matches_item(it: &CatalogItem, q: &str, q_nospace: &str) -> bool {
    it.name_lower.contains(q)
        || it.en_lower.contains(q)
        || (!q_nospace.is_empty()
            && (it.py_full.contains(q_nospace) || it.py_initials.contains(q_nospace)))
}

pub(crate) fn compute_pinyin(text: &str) -> (String, String) {
    let mut full = String::with_capacity(text.len() * 2);
    let mut initials = String::with_capacity(text.len());
    for ch in text.chars() {
        if let Some(py) = ch.to_pinyin() {
            let plain = py.plain();
            full.push_str(plain);
            if let Some(first) = plain.chars().next() {
                initials.push(first);
            }
        } else if ch.is_ascii_alphanumeric() {
            let lo = ch.to_ascii_lowercase();
            full.push(lo);
            initials.push(lo);
        }
    }
    (full, initials)
}

fn normalize_mod(m: &str, mod_name: &str) -> (&'static str, &'static str) {
    let mn = mod_name.to_ascii_lowercase();
    if mn == "magicstorage" || m == "magicstorage" {
        return ("magicstorage", "魔储");
    }
    if m == "calamity"
        || mn.contains("calamity")
        || mn == "ragnarokmod"
        || mn.contains("infernaleclipse")
    {
        return ("calamity", "灾厄");
    }
    if m == "thorium" || mn.contains("thorium") {
        return ("thorium", "瑟银");
    }
    if mn.is_empty() || mn == "vanilla" || mn == "terraria" {
        return ("vanilla", "原版");
    }
    ("other", "辅助")
}

fn normalize_category(c: &str) -> &'static str {
    match c {
        "weapon" => "weapon",
        "accessory" => "accessory",
        "tool" => "tool",
        _ => "material",
    }
}

fn apply_zh_override(id: &str, name: String, summary: String) -> (String, String) {
    match id {
        "MagicStorage:DecraftingAccess" => (
            "微光拆解单元".to_owned(),
            "接入魔法存储网络后可直接对仓库物品执行微光转化与拆解。".to_owned(),
        ),
        "MagicStorage:StorageExtractor" => (
            "存储核心扳手".to_owned(),
            "右键存储单元取出存储核心模块，连同内部全部物品无损打包搬家。".to_owned(),
        ),
        "MagicStorage:StorageSecurity" => (
            "存储安全魔杖".to_owned(),
            "左键存储核心管理联机密码锁，防止他人误拿仓库物品。".to_owned(),
        ),
        "MagicStorage:StorageUnitEmpty" => (
            "空存储单元".to_owned(),
            "已取出核心的单元外壳，手持存储核心模块右键即可无损还原。".to_owned(),
        ),
        "MagicStorage:StorageCore" => (
            "存储核心模块(基础)".to_owned(),
            "封装了基础存储单元(40格)全部物品的数据核心，右键空存储单元装回。".to_owned(),
        ),
        "MagicStorage:StorageCoreDemonite" => (
            "存储核心模块(魔金)".to_owned(),
            "封装了魔金存储单元(80格)全部物品的数据核心。".to_owned(),
        ),
        "MagicStorage:StorageCoreCrimtane" => (
            "存储核心模块(猩红)".to_owned(),
            "封装了猩红存储单元(80格)全部物品的数据核心。".to_owned(),
        ),
        "MagicStorage:StorageCoreHellstone" => (
            "存储核心模块(狱岩)".to_owned(),
            "封装了狱岩存储单元(120格)全部物品的数据核心。".to_owned(),
        ),
        "MagicStorage:StorageCoreHallowed" => (
            "存储核心模块(神圣)".to_owned(),
            "封装了神圣存储单元(160格)全部物品的数据核心。".to_owned(),
        ),
        "MagicStorage:StorageCoreBlueChlorophyte" => (
            "存储核心模块(蓝叶绿)".to_owned(),
            "封装了蓝色叶绿存储单元(240格)全部物品的数据核心。".to_owned(),
        ),
        "MagicStorage:StorageCoreLuminite" => (
            "存储核心模块(夜明)".to_owned(),
            "封装了夜明存储单元(320格)全部物品的数据核心。".to_owned(),
        ),
        "MagicStorage:StorageCoreTerra" => (
            "存储核心模块(泰拉)".to_owned(),
            "封装了泰拉存储单元(640格)全部物品的数据核心。".to_owned(),
        ),
        "MagicStorage:PortableCraftingAccessPreHM" => (
            "基础便携远程制作装置".to_owned(),
            "右键绑定制作单元后可在1000格内随身远程合成。".to_owned(),
        ),
        "MagicStorage:PortableCraftingAccessHM" => (
            "进阶便携远程制作装置".to_owned(),
            "右键绑定制作单元后可在3000格内随身远程合成。".to_owned(),
        ),
        "MagicStorage:CreativeStorageUnit" => (
            "创造存储单元".to_owned(),
            "无限容量存储单元，创造/测试模式专用。".to_owned(),
        ),
        "MagicStorage:EnvironmentAccess" => (
            "存储网络配置单元".to_owned(),
            "用于管理其它模组接入魔法存储的跨模组兼容模块。".to_owned(),
        ),
        _ => (name, summary),
    }
}

fn push_unique_sorted(list: &mut Vec<u32>, idx: u32) {
    if list.last().copied() != Some(idx) {
        list.push(idx);
    }
}

fn ascii_alnum_slot(b: u8) -> Option<usize> {
    match b {
        b'0'..=b'9' => Some((b - b'0') as usize),
        b'a'..=b'z' => Some(10 + (b - b'a') as usize),
        b'A'..=b'Z' => Some(10 + (b - b'A') as usize),
        _ => None,
    }
}

fn intersect_sorted(a: &[u32], b: &[u32]) -> Vec<u32> {
    let mut out = Vec::with_capacity(a.len().min(b.len()));
    let (mut i, mut j) = (0usize, 0usize);
    while i < a.len() && j < b.len() {
        let va = a[i];
        let vb = b[j];
        match va.cmp(&vb) {
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
            std::cmp::Ordering::Equal => {
                out.push(va);
                i += 1;
                j += 1;
            }
        }
    }
    out
}

fn index_ascii_chars_and_bigrams(
    s: &str,
    idx: u32,
    bigrams: &mut HashMap<[u8; 2], Vec<u32>>,
    ascii_chars: &mut AsciiCharIndex,
) {
    let bytes = s.as_bytes();
    for &b in bytes {
        if let Some(slot) = ascii_alnum_slot(b) {
            push_unique_sorted(&mut ascii_chars[slot], idx);
        }
    }
    for win in bytes.windows(2) {
        if win[0].is_ascii_alphanumeric() && win[1].is_ascii_alphanumeric() {
            let list = bigrams.entry([win[0], win[1]]).or_default();
            push_unique_sorted(list, idx);
        }
    }
}

fn make_search_hit(it: &CatalogItem) -> SearchHit {
    SearchHit {
        id: it.id.clone(),
        item_type: it.item_type,
        name: it.name.clone(),
        mod_key: it.mod_key,
        mod_label: it.mod_label,
        category: it.category,
        has_recipe: it.has_recipe,
    }
}

fn mod_slot(mod_key: &str) -> usize {
    match mod_key {
        "vanilla" => 0,
        "calamity" => 1,
        "thorium" => 2,
        "magicstorage" => 3,
        _ => 4,
    }
}

fn category_slot(cat: &str) -> usize {
    match cat {
        "weapon" => 1,
        "accessory" => 2,
        "tool" => 3,
        "material" => 4,
        _ => 0,
    }
}

fn mod_from_slot(slot: u8) -> (&'static str, &'static str) {
    match slot {
        0 => ("vanilla", "原版"),
        1 => ("calamity", "灾厄"),
        2 => ("thorium", "瑟银"),
        3 => ("magicstorage", "魔储"),
        _ => ("other", "辅助"),
    }
}

fn category_from_slot(slot: u8) -> &'static str {
    match slot {
        1 => "weapon",
        2 => "accessory",
        3 => "tool",
        _ => "material",
    }
}

fn class_slot(class_key: &str) -> u8 {
    match class_key {
        "melee" => 1,
        "ranged" => 2,
        "mage" => 3,
        "summoner" => 4,
        "rogue" => 5,
        "bard" => 6,
        "healer" => 7,
        _ => 0,
    }
}

fn class_from_slot(slot: u8) -> &'static str {
    match slot {
        1 => "melee",
        2 => "ranged",
        3 => "mage",
        4 => "summoner",
        5 => "rogue",
        6 => "bard",
        7 => "healer",
        _ => "",
    }
}

fn normalize_or_infer_class(raw: &str, name: &str, summary: &str) -> &'static str {
    match raw {
        "melee" => return "melee",
        "ranged" => return "ranged",
        "mage" => return "mage",
        "summoner" => return "summoner",
        "rogue" => return "rogue",
        "bard" => return "bard",
        "healer" => return "healer",
        _ => {}
    }
    if summary.contains("音波")
        || summary.contains("灵感值")
        || summary.contains("咒音增幅")
        || name.contains("吉他")
        || name.contains("陶笛")
        || name.contains("萨克斯")
    {
        return "bard";
    }
    if summary.contains("光辉伤害")
        || summary.contains("治疗法术")
        || summary.contains("灵魂精华")
        || name.contains("镰刀")
    {
        return "healer";
    }
    if summary.contains("盗贼伤害")
        || summary.contains("潜伏")
        || summary.contains("投掷伤害")
        || summary.contains("技巧值")
    {
        return "rogue";
    }
    if summary.contains("召唤伤害")
        || summary.contains("仆从")
        || summary.contains("哨兵")
        || summary.contains("召唤标记")
        || name.ends_with('鞭')
    {
        return "summoner";
    }
    if summary.contains("魔法伤害") || summary.contains("魔力消耗") || summary.contains("最大魔力")
    {
        return "mage";
    }
    if summary.contains("远程伤害") || summary.contains("消耗弹药") || summary.contains("箭矢")
    {
        return "ranged";
    }
    if summary.contains("近战伤害")
        || summary.contains("近战攻击速度")
        || summary.contains("真近战")
    {
        return "melee";
    }
    ""
}

/// Fast content-based fingerprint `(file_len, sampled_fnv1a64)` so precompiled `catalog.cache.bin`
/// remains valid after zip extraction or file copy across different machines (independent of `mtime`).
fn file_fingerprint(path: &Path) -> Option<(u64, u64)> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let feed = |h: &mut u64, bytes: &[u8]| {
        for &b in bytes {
            *h ^= u64::from(b);
            *h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
    };
    feed(&mut hash, &len.to_le_bytes());

    let mut chunk = [0u8; 8192];
    let offsets = [0u64, len / 2, len.saturating_sub(chunk.len() as u64)];
    for &off in &offsets {
        if file.seek(SeekFrom::Start(off)).is_ok()
            && let Ok(n) = file.read(&mut chunk)
            && n > 0
        {
            feed(&mut hash, &chunk[..n]);
        }
    }
    Some((len, hash))
}

fn write_u32(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn write_i32(out: &mut Vec<u8>, v: i32) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn write_u64(out: &mut Vec<u8>, v: u64) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn write_str(out: &mut Vec<u8>, s: &str) {
    write_u32(out, s.len() as u32);
    out.extend_from_slice(s.as_bytes());
}

fn write_u32_slice(out: &mut Vec<u8>, vals: &[u32]) {
    write_u32(out, vals.len() as u32);
    for &v in vals {
        write_u32(out, v);
    }
}

struct BinReader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> BinReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    fn read_bytes(&mut self, n: usize) -> Option<&'a [u8]> {
        let end = self.pos.checked_add(n)?;
        let slice = self.data.get(self.pos..end)?;
        self.pos = end;
        Some(slice)
    }

    fn read_u8(&mut self) -> Option<u8> {
        Some(self.read_bytes(1)?[0])
    }

    fn read_u32(&mut self) -> Option<u32> {
        let b = self.read_bytes(4)?;
        Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn read_i32(&mut self) -> Option<i32> {
        let b = self.read_bytes(4)?;
        Some(i32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn read_u64(&mut self) -> Option<u64> {
        let b = self.read_bytes(8)?;
        Some(u64::from_le_bytes([
            b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        ]))
    }

    fn read_string(&mut self) -> Option<String> {
        let n = self.read_u32()? as usize;
        let bytes = self.read_bytes(n)?;
        std::str::from_utf8(bytes).ok().map(str::to_owned)
    }

    fn read_u32_vec(&mut self) -> Option<Vec<u32>> {
        let n = self.read_u32()? as usize;
        let byte_len = n.checked_mul(4)?;
        let bytes = self.read_bytes(byte_len)?;
        let mut out = Vec::with_capacity(n);
        for chunk in bytes.as_chunks::<4>().0 {
            out.push(u32::from_le_bytes(*chunk));
        }
        Some(out)
    }
}

/// Counts by mod name: the ones the book covers first, then the largest.
pub(crate) fn count_mods<'a>(owners: impl Iterator<Item = &'a str>) -> Vec<ModCount> {
    const COVERED: [&str; 4] = ["Vanilla", "CalamityMod", "ThoriumMod", "MagicStorage"];
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for owner in owners {
        *counts.entry(owner).or_default() += 1;
    }
    let mut mods: Vec<ModCount> = counts
        .into_iter()
        .map(|(id, count)| ModCount {
            id: id.to_owned(),
            count,
        })
        .collect();
    let place = |id: &str| COVERED.iter().position(|known| *known == id).unwrap_or(4);
    mods.sort_unstable_by(|a, b| {
        (place(&a.id).cmp(&place(&b.id)))
            .then(b.count.cmp(&a.count))
            .then_with(|| a.id.cmp(&b.id))
    });
    mods
}

/// Item ids are `Mod:Item`.
fn owner(id: &str) -> &str {
    id.split_once(':').map_or(id, |(owner, _)| owner)
}

impl ModIndex {
    fn new(items: &[CatalogItem]) -> Self {
        let mods = count_mods(items.iter().map(|it| owner(&it.id)));
        let slots: HashMap<&str, usize> = (mods.iter().enumerate())
            .map(|(slot, one)| (one.id.as_str(), slot))
            .collect();
        let mut of_item = Vec::with_capacity(items.len());
        let mut buckets: Vec<[Vec<u32>; 5]> = vec![Default::default(); mods.len()];
        for (i, it) in items.iter().enumerate() {
            let slot = slots[owner(&it.id)];
            of_item.push(slot as u32);
            buckets[slot][0].push(i as u32);
            buckets[slot][category_slot(it.category)].push(i as u32);
        }
        Self {
            mods,
            of_item,
            buckets,
        }
    }

    /// Which of `mods` to show; naming none shows all.
    fn wanted(&self, names: &[String]) -> Vec<bool> {
        (self.mods.iter())
            .map(|one| names.is_empty() || names.contains(&one.id))
            .collect()
    }
}

/// Items a mod registers only to draw an icon or a menu. A training dummy is a real item,
/// which shows in it having a recipe or a place to get it.
fn is_placeholder(item: &RawItem, has_recipe: bool) -> bool {
    ["Config//", "Error//", "Meta//", "ItemName.Fake_newchest"]
        .iter()
        .any(|start| item.name.starts_with(start))
        || item.en_name == "ShellphoneDummy"
        || (item.en_name.ends_with("Dummy") && !has_recipe && item.sources.is_empty())
}

fn build_class_buckets(items: &[CatalogItem]) -> ClassBuckets {
    let mut buckets: ClassBuckets = Default::default();
    for (i, it) in items.iter().enumerate() {
        let slot = class_slot(it.class_key);
        if slot > 0 {
            buckets[(slot - 1) as usize].push(i as u32);
        }
    }
    buckets
}

fn build_inverted_index(items: &[CatalogItem]) -> (CharIndex, BigramIndex, AsciiCharIndex) {
    let mut char_index: HashMap<char, Vec<u32>> = HashMap::with_capacity(4096);
    let mut bigram_index: HashMap<[u8; 2], Vec<u32>> = HashMap::with_capacity(2048);
    let mut ascii_char_index: AsciiCharIndex = std::array::from_fn(|_| Vec::new());

    for (i, it) in items.iter().enumerate() {
        let idx = i as u32;
        for ch in it.name_lower.chars().chain(it.summary_lower.chars()) {
            if !ch.is_ascii() {
                let list = char_index.entry(ch).or_default();
                push_unique_sorted(list, idx);
            }
        }
        index_ascii_chars_and_bigrams(
            &it.name_lower,
            idx,
            &mut bigram_index,
            &mut ascii_char_index,
        );
        index_ascii_chars_and_bigrams(&it.en_lower, idx, &mut bigram_index, &mut ascii_char_index);
        index_ascii_chars_and_bigrams(&it.py_full, idx, &mut bigram_index, &mut ascii_char_index);
        index_ascii_chars_and_bigrams(
            &it.py_initials,
            idx,
            &mut bigram_index,
            &mut ascii_char_index,
        );
        index_ascii_chars_and_bigrams(
            &it.summary_lower,
            idx,
            &mut bigram_index,
            &mut ascii_char_index,
        );
    }

    (char_index, bigram_index, ascii_char_index)
}

fn extract_tooltip_source(summary: &str) -> Option<String> {
    for part in summary.split(['；', '\n']) {
        let trimmed = part.trim();
        for prefix in [
            "获取方式：",
            "获取方式:",
            "掉落自：",
            "掉落自:",
            "来源：",
            "来源:",
        ] {
            if let Some(rest) = trimmed.strip_prefix(prefix) {
                let clean = rest.trim();
                if !clean.is_empty() {
                    return Some(clean.to_owned());
                }
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_chinese_pinyin_and_initials() {
        let (full, init) = compute_pinyin("天顶剑");
        assert_eq!(full, "tiandingjian");
        assert_eq!(init, "tdj");

        let (full2, init2) = compute_pinyin("存储核心");
        assert_eq!(full2, "cunchuhexin");
        assert_eq!(init2, "cchx");
    }

    #[test]
    fn inverted_index_matches_chinese_english_and_pinyin() {
        let (py_full, py_initials) = compute_pinyin("天顶剑");
        let items = vec![CatalogItem {
            id: "Vanilla:Zenith".to_owned(),
            item_type: 4956,
            name: "天顶剑".to_owned(),
            en_name: "Zenith".to_owned(),
            name_lower: "天顶剑".to_owned(),
            en_lower: "zenith".to_owned(),
            mod_key: "vanilla",
            mod_label: "原版",
            category: "weapon",
            class_key: "melee",
            rarity: "稀有度 15".to_owned(),
            summary: "终极近战吸血神剑".to_owned(),
            summary_lower: "终极近战吸血神剑".to_owned(),
            stats: Vec::new(),
            sources: vec![ItemSource {
                kind: "boss".to_owned(),
                text: "月亮领主（22.2%）".to_owned(),
            }],
            changes: Vec::new(),
            has_recipe: true,
            py_full,
            py_initials,
        }];
        let mut by_id = HashMap::new();
        by_id.insert("Vanilla:Zenith".to_owned(), 0);
        let mut recipes = HashMap::new();
        recipes.insert(
            "Vanilla:Zenith".to_owned(),
            RawRecipe {
                station: "秘银砧 / 山铜砧".to_owned(),
                ingredients: Vec::new(),
                convert: false,
            },
        );
        let (char_index, bigram_index, ascii_char_index) = build_inverted_index(&items);
        let by_mod = ModIndex::new(&items);
        let class_buckets = build_class_buckets(&items);
        let cat = Catalog {
            items,
            by_id,
            by_name: OnceLock::new(),
            by_type: OnceLock::new(),
            recipes,
            used_in: HashMap::new(),
            char_index,
            bigram_index,
            ascii_char_index,
            by_mod,
            class_buckets,
        };
        let vanilla = ["Vanilla".to_owned()];
        let calamity = ["CalamityMod".to_owned()];

        for q in [
            "z",
            "天",
            "天顶",
            "天顶剑",
            "zen",
            "tianding",
            "tdj",
            "吸血",
        ] {
            let res = cat.search(q, &[], &[], "all", "all", 0, 10);
            assert_eq!(res.total, 1, "query {q} should match Zenith");
        }
        assert_eq!(
            cat.search("", &vanilla, &[], "weapon", "melee", 0, 10)
                .total,
            1
        );
        assert_eq!(
            cat.search("", &vanilla, &[], "weapon", "mage", 0, 10).total,
            0
        );
        assert_eq!(cat.search("", &calamity, &[], "all", "all", 0, 10).total, 0);
        assert_eq!(cat.search("zzz", &[], &[], "all", "all", 0, 10).total, 0);

        let cache = std::env::temp_dir().join("akashic_catalog_test_cache.bin");
        cat.save_binary_cache(&cache, 1234, 5678)
            .expect("save binary cache");
        let reloaded =
            Catalog::load_binary_cache(&cache, 1234, 5678).expect("reload matching binary cache");
        assert_eq!(
            reloaded.search("tdj", &[], &[], "all", "all", 0, 10).total,
            1
        );
        assert_eq!(
            reloaded
                .search("吸血", &vanilla, &[], "all", "melee", 0, 10)
                .total,
            1
        );
        assert_eq!(
            reloaded
                .search("", &vanilla, &[], "weapon", "all", 0, 10)
                .total,
            1
        );
        let detail = reloaded.detail("Vanilla:Zenith").expect("detail zenith");
        assert_eq!(detail.sources.len(), 2);
        assert_eq!(detail.sources[0].kind, "craft");
        assert_eq!(detail.sources[1].kind, "boss");
        assert!(Catalog::load_binary_cache(&cache, 9999, 5678).is_none());
        let _ = fs::remove_file(&cache);
    }

    #[test]
    fn items_are_found_by_the_mod_that_changed_them() {
        let root = std::env::temp_dir().join("akashic_catalog_changes");
        fs::create_dir_all(root.join("data")).unwrap();
        let _ = fs::remove_file(root.join("data/catalog.cache.bin"));
        let item = |id: &str, name: &str, changes: serde_json::Value| serde_json::json!({"id": id, "type": 1, "name": name, "enName": name, "changes": changes});
        let json = serde_json::json!({"items": [
            item("Vanilla:1", "铁镐", serde_json::Value::Null),
            item("Vanilla:757", "泰拉刃", serde_json::json!([
                {"mod": "CalamityMod", "lines": ["配方加入：生命碎片 ×12", "伤害：85 → 90"]},
                {"mod": "Balance", "lines": ["伤害：90 → 80"]},
            ])),
            item("CalamityMod:Sludge", "淤泥", serde_json::json!([{"mod": "Balance", "lines": ["伤害：1 → 2"]}])),
        ]});
        fs::write(root.join("data/catalog.json"), json.to_string()).unwrap();
        // The second time comes from the cache.
        for _ in 0..2 {
            let catalog = Catalog::load_from_resource_root(&root);
            let mods: Vec<_> = (catalog.changing_mods().into_iter())
                .map(|one| (one.id, one.count))
                .collect();
            assert_eq!(
                mods,
                [("CalamityMod".to_owned(), 1), ("Balance".to_owned(), 2)]
            );
            let names = |query: &str, mods: &[String], by: &str| -> Vec<String> {
                (catalog
                    .search(query, mods, &[by.to_owned()], "all", "all", 0, 10)
                    .items)
                    .into_iter()
                    .map(|hit| hit.name)
                    .collect()
            };
            assert_eq!(names("", &[], "Balance"), ["泰拉刃", "淤泥"]);
            assert_eq!(names("淤泥", &[], "Balance"), ["淤泥"]);
            assert_eq!(names("", &["Vanilla".to_owned()], "Balance"), ["泰拉刃"]);
            let changes = catalog.detail("Vanilla:757").unwrap().changes;
            assert_eq!(
                changes[0].lines,
                ["配方加入：生命碎片 ×12", "伤害：85 → 90"]
            );
            assert!(catalog.detail("Vanilla:1").unwrap().changes.is_empty());
        }
    }

    #[test]
    fn a_mod_the_book_does_not_know_has_its_own_group() {
        let root = std::env::temp_dir().join("akashic_catalog_mods");
        fs::create_dir_all(root.join("data")).unwrap();
        let _ = fs::remove_file(root.join("data/catalog.cache.bin"));
        let item = |id: &str, name: &str| {
            let (owner, en_name) = id.split_once(':').unwrap();
            serde_json::json!({"id": id, "type": 1, "name": name, "enName": en_name,
                "mod": "other", "modName": owner, "category": "tool"})
        };
        let json = serde_json::json!({
            "items": [
                item("Unheard:Wand", "魔杖"),
                item("ImproveGame:Dummy", "稻草人"),
                item("ImproveGame:AddIconDummy", "Add Icon Dummy"),
                item("ImproveGame:Wand", "构造魔杖"),
                item("Vanilla:1", "铁镐"),
            ],
            "recipes": {"ImproveGame:Dummy": {"station": "", "ingredients": []}}
        });
        fs::write(root.join("data/catalog.json"), json.to_string()).unwrap();
        // The second time comes from the cache.
        for _ in 0..2 {
            let catalog = Catalog::load_from_resource_root(&root);
            let mods: Vec<_> = (catalog.mods().iter())
                .map(|one| (one.id.as_str(), one.count))
                .collect();
            assert_eq!(mods, [("Vanilla", 1), ("ImproveGame", 2), ("Unheard", 1)]);
            let names = |query: &str, mods: &[&str]| -> Vec<String> {
                let mods: Vec<String> = mods.iter().map(|one| (*one).to_owned()).collect();
                (catalog.search(query, &mods, &[], "all", "all", 0, 10).items)
                    .into_iter()
                    .map(|hit| hit.name)
                    .collect()
            };
            assert_eq!(names("", &["ImproveGame"]), ["稻草人", "构造魔杖"]);
            assert_eq!(names("魔杖", &["Unheard", "Vanilla"]), ["魔杖"]);
            assert_eq!(names("", &[]).len(), 4);
            assert!(names("", &["NotInstalled"]).is_empty());
        }
    }
}
