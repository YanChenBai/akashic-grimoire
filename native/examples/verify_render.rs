use std::{
    env,
    fs::{self, File},
    io::BufWriter,
    path::{Path, PathBuf},
};

use akashic_grimoire_native::ffi;

fn main() {
    run_verify();
}

fn save_frame(w: u32, h: u32, path: &Path) {
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    let copied = unsafe { ffi::wiki_pocket_copy_rgba(rgba.as_mut_ptr(), rgba.len()) };
    let non_zero = rgba.iter().filter(|&&b| b != 0).count();
    println!(
        "FRAME {}: {w}x{h}, copied={copied}, non_zero={non_zero}",
        path.display()
    );

    let file = File::create(path).expect("create verify png");
    let mut encoder = png::Encoder::new(BufWriter::new(file), w, h);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().expect("write png header");
    writer.write_image_data(&rgba).expect("write png pixels");
}

fn click_and_bench(label: &str, x: f32, y: f32) {
    ffi::wiki_pocket_mouse(x, y, 0);
    ffi::wiki_pocket_tick();
    let t_total = std::time::Instant::now();
    let mut max_tick_ms = 0.0f64;
    let mut click_tick_ms = 0.0f64;

    ffi::wiki_pocket_mouse(x, y, 1);
    let t = std::time::Instant::now();
    ffi::wiki_pocket_tick();
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    max_tick_ms = max_tick_ms.max(ms);

    ffi::wiki_pocket_mouse(x, y, 0);
    for i in 0..15 {
        let t = std::time::Instant::now();
        ffi::wiki_pocket_tick();
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        if i == 0 {
            click_tick_ms = ms;
        }
        max_tick_ms = max_tick_ms.max(ms);
    }
    println!(
        "BENCH {label}: total={:.1}ms, release_tick={:.1}ms, max_tick={:.1}ms",
        t_total.elapsed().as_secs_f64() * 1000.0,
        click_tick_ms,
        max_tick_ms
    );
}

fn click_and_settle(x: f32, y: f32) {
    ffi::wiki_pocket_mouse(x, y, 0);
    ffi::wiki_pocket_tick();
    ffi::wiki_pocket_mouse(x, y, 1);
    ffi::wiki_pocket_tick();
    ffi::wiki_pocket_mouse(x, y, 0);
    for _ in 0..15 {
        ffi::wiki_pocket_tick();
    }
}

fn run_verify() {
    let project = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let web_root = env::var_os("AKASHIC_WEB")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(
                env::var_os("USERPROFILE").expect("set AKASHIC_WEB to the installed web directory"),
            )
            .join("Documents/My Games/Terraria/tModLoader/AkashicGrimoireHost/web")
        });
    let web_root = web_root.to_string_lossy();
    let pkb_path = project.join("ui/dist/ui.pkb");
    let pkb_path = pkb_path.to_string_lossy();
    let scratch = project.join("dist/verify");
    fs::create_dir_all(&scratch).expect("create verification directory");

    let t_init = std::time::Instant::now();
    let rc = unsafe {
        ffi::wiki_pocket_init(
            web_root.as_ptr(),
            web_root.len(),
            pkb_path.as_ptr(),
            pkb_path.len(),
        )
    };
    let init_ms = t_init.elapsed().as_secs_f64() * 1000.0;
    if rc != 0 {
        let mut buf = vec![0u8; 512];
        let n = unsafe { ffi::wiki_pocket_last_error(buf.as_mut_ptr(), buf.len()) };
        eprintln!(
            "INIT FAILED rc={rc}: {}",
            String::from_utf8_lossy(&buf[..n])
        );
        std::process::exit(1);
    }
    println!("BENCH init={init_ms:.1}ms");

    let w = ffi::wiki_pocket_width();
    let h = ffi::wiki_pocket_height();
    let t_first = std::time::Instant::now();
    let mut first_max = 0.0f64;
    for _ in 0..20 {
        let t = std::time::Instant::now();
        ffi::wiki_pocket_tick();
        first_max = first_max.max(t.elapsed().as_secs_f64() * 1000.0);
    }
    println!(
        "BENCH first_20_ticks={:.1}ms, max_tick={first_max:.1}ms",
        t_first.elapsed().as_secs_f64() * 1000.0
    );
    save_frame(w, h, &scratch.join("AkashicGrimoire.png"));

    // Benchmark toggling all 5 mod filter buttons: 原版(560), 灾厄(607), 瑟银(654), 魔储(701), 辅助(748)
    click_and_bench("toggle_vanilla_off", 560.0, 70.0);
    click_and_bench("toggle_calamity_off", 607.0, 70.0);
    click_and_bench("toggle_thorium_off", 654.0, 70.0);
    click_and_bench("toggle_magicstorage_off", 701.0, 70.0);
    click_and_bench("toggle_vanilla_on", 560.0, 70.0);
    click_and_bench("toggle_calamity_on", 607.0, 70.0);
    click_and_bench("toggle_thorium_on", 654.0, 70.0);
    click_and_bench("toggle_magicstorage_on", 701.0, 70.0);

    // Scroll right detail pane down to inspect the crafting tree
    ffi::wiki_pocket_mouse(740.0, 420.0, 0);
    for _ in 0..8 {
        ffi::wiki_pocket_wheel(80.0);
        ffi::wiki_pocket_tick();
    }
    for _ in 0..15 {
        ffi::wiki_pocket_tick();
    }
    save_frame(w, h, &scratch.join("AkashicGrimoire_tree.png"));

    // Click Boss Flowchart bookmark tab
    click_and_settle(240.0, 32.0);
    save_frame(w, h, &scratch.join("AkashicGrimoire_bosses.png"));

    // Click King Slime card (center top) -> save open Boss drawer -> click "盖章击败" -> close drawer
    click_and_settle(540.0, 145.0);
    save_frame(w, h, &scratch.join("AkashicGrimoire_boss_drawer.png"));
    click_and_settle(745.0, 140.0);
    click_and_settle(975.0, 82.0);
    save_frame(w, h, &scratch.join("AkashicGrimoire_boss_defeated.png"));

    // Click Mod Guides bookmark tab
    click_and_settle(350.0, 32.0);
    save_frame(w, h, &scratch.join("AkashicGrimoire_guides.png"));

    // Click Ore Divination bookmark tab (5th tab, x~460)
    click_and_settle(460.0, 32.0);
    save_frame(w, h, &scratch.join("AkashicGrimoire_ores.png"));

    // Click Game Events bookmark tab (shifted right, x~555)
    click_and_settle(555.0, 32.0);
    save_frame(w, h, &scratch.join("AkashicGrimoire_events.png"));

    ffi::wiki_pocket_shutdown();
}
