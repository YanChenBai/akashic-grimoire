use std::{fs::File, io::BufWriter};

use wiki_pocket_native::ffi;

fn main() {
    run_verify();
}

fn save_frame(w: u32, h: u32, path: &str) {
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    let copied = unsafe { ffi::wiki_pocket_copy_rgba(rgba.as_mut_ptr(), rgba.len()) };
    let non_zero = rgba.iter().filter(|&&b| b != 0).count();
    println!("FRAME {path}: {w}x{h}, copied={copied}, non_zero={non_zero}");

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
    let web_root = r"C:\Users\bycrx\Documents\My Games\Terraria\tModLoader\AkashicGrimoireHost\web";
    let pkb_path = r"c:\Users\bycrx\MyCode\terraria-wiki-pocket\ui\dist\ui.pkb";
    let scratch =
        r"C:\Users\bycrx\.gemini\antigravity\brain\cf280da4-7079-41bc-9e8d-712c108791ed\scratch";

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
    save_frame(w, h, &format!(r"{scratch}\pocket_verify.png"));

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
    save_frame(w, h, &format!(r"{scratch}\pocket_verify_tree.png"));

    // Click Boss Flowchart bookmark tab
    click_and_settle(240.0, 32.0);
    save_frame(w, h, &format!(r"{scratch}\pocket_verify_bosses.png"));

    // Click King Slime card (center top) -> save open Boss drawer -> click "盖章击败" -> close drawer
    click_and_settle(540.0, 145.0);
    save_frame(w, h, &format!(r"{scratch}\pocket_verify_boss_drawer.png"));
    click_and_settle(745.0, 140.0);
    click_and_settle(975.0, 82.0);
    save_frame(w, h, &format!(r"{scratch}\pocket_verify_boss_defeated.png"));

    // Click Mod Guides bookmark tab
    click_and_settle(350.0, 32.0);
    save_frame(w, h, &format!(r"{scratch}\pocket_verify_guides.png"));

    // Click Ore Divination bookmark tab (5th tab, x~460)
    click_and_settle(460.0, 32.0);
    save_frame(w, h, &format!(r"{scratch}\pocket_verify_ores.png"));

    // Click Game Events bookmark tab (shifted right, x~555)
    click_and_settle(555.0, 32.0);
    save_frame(w, h, &format!(r"{scratch}\pocket_verify_events.png"));

    ffi::wiki_pocket_shutdown();
}
