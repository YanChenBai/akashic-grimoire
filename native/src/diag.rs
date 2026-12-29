//! What went wrong and how long things took, for the log file the mod writes.
//!
//! The game has no console, so script errors, panics and slow frames wait here until the
//! game thread collects them.

use std::{
    collections::VecDeque,
    fmt::Write as _,
    panic,
    sync::{
        LazyLock, Mutex, MutexGuard, Once, PoisonError,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};

const MOST_LINES: usize = 200;
/// A frame of the book that takes this long is felt.
const SLOW: Duration = Duration::from_millis(80);
const STUCK_MS: u64 = 5000;

#[derive(Clone, Copy)]
pub(crate) enum Level {
    Info,
    Warn,
    Error,
}

#[derive(Default)]
struct Lines {
    waiting: VecDeque<String>,
    last: String,
    repeats: u32,
}

#[derive(Default)]
struct Stats {
    ticks: u32,
    total: Duration,
    longest: Duration,
    longest_at: String,
    over_16ms: u32,
    draw: Duration,
    compose: Duration,
    pixels: u64,
}

static LINES: LazyLock<Mutex<Lines>> = LazyLock::new(Mutex::default);
static STATS: LazyLock<Mutex<Stats>> = LazyLock::new(Mutex::default);
static PAGE: Mutex<String> = Mutex::new(String::new());
static ANY: AtomicBool = AtomicBool::new(false);
static START: LazyLock<Instant> = LazyLock::new(Instant::now);
/// When the running tick began, in milliseconds since `START` plus one; zero between ticks.
static RUNNING_SINCE: AtomicU64 = AtomicU64::new(0);
static STUCK_REPORTED: AtomicBool = AtomicBool::new(false);

/// A panic elsewhere must not stop the log.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn now_ms() -> u64 {
    START.elapsed().as_millis() as u64 + 1
}

pub(crate) fn log(level: Level, text: &str) {
    let mark = match level {
        Level::Info => 'I',
        Level::Warn => 'W',
        Level::Error => 'E',
    };
    let line = format!("{mark}{text}");
    let mut lines = lock(&LINES);
    // The same error every frame would push out the first one, which matters most.
    if lines.last == line {
        lines.repeats += 1;
        return;
    }
    if lines.repeats > 0 {
        let note = format!("I上一条又重复了 {} 次", lines.repeats);
        push(&mut lines.waiting, note);
        lines.repeats = 0;
    }
    push(&mut lines.waiting, line.clone());
    lines.last = line;
    ANY.store(true, Ordering::Release);
}

fn push(waiting: &mut VecDeque<String>, line: String) {
    if waiting.len() < MOST_LINES {
        waiting.push_back(line);
    }
}

/// The oldest line, starting with I, W or E. Called every frame, so it costs nothing when idle.
pub(crate) fn take() -> Option<String> {
    let since = RUNNING_SINCE.load(Ordering::Acquire);
    if since != 0
        && now_ms().saturating_sub(since) > STUCK_MS
        && !STUCK_REPORTED.swap(true, Ordering::AcqRel)
    {
        let page = lock(&PAGE).clone();
        log(
            Level::Error,
            &format!("界面线程超过 {STUCK_MS} ms 没有完成一帧，页面 {page}"),
        );
    }
    if !ANY.load(Ordering::Acquire) {
        return None;
    }
    let mut lines = lock(&LINES);
    let line = lines.waiting.pop_front();
    if lines.waiting.is_empty() {
        ANY.store(false, Ordering::Release);
    }
    line
}

pub(crate) fn set_page(page: String) {
    *lock(&PAGE) = page;
}

pub(crate) fn tick_started() {
    RUNNING_SINCE.store(now_ms(), Ordering::Release);
}

/// `doing` is the input that came in since the frame before.
pub(crate) fn tick_done([script, draw, compose]: [Duration; 3], pixels: usize, doing: &str) {
    RUNNING_SINCE.store(0, Ordering::Release);
    if STUCK_REPORTED.swap(false, Ordering::AcqRel) {
        log(Level::Info, "界面线程恢复了");
    }
    let took = script + draw + compose;
    let mut stats = lock(&STATS);
    stats.ticks += 1;
    stats.total += took;
    stats.draw += draw;
    stats.compose += compose;
    stats.pixels += pixels as u64;
    stats.over_16ms += u32::from(took.as_millis() >= 16);
    if took > stats.longest {
        stats.longest = took;
        stats.longest_at = lock(&PAGE).clone();
    }
    drop(stats);
    if took >= SLOW {
        let page = lock(&PAGE).clone();
        log(
            Level::Info,
            &format!(
                "界面一帧用了 {:.0} ms（脚本 {:.0}，绘制 {:.0}，合成 {:.0}），页面 {page}，刚收到 {doing}",
                ms(took),
                ms(script),
                ms(draw),
                ms(compose)
            ),
        );
    }
}

/// One line about the frames since the last call, empty when there were none.
pub(crate) fn take_stats() -> String {
    let stats = std::mem::take(&mut *lock(&STATS));
    let mut out = String::new();
    if stats.ticks > 0 {
        let count = f64::from(stats.ticks);
        let _ = write!(
            out,
            "{} 帧，平均 {:.2} ms（绘制 {:.2}，合成 {:.2}），超过 16 ms {} 次，最长 {:.0} ms（{}），平均重画 {:.0} 千像素",
            stats.ticks,
            ms(stats.total) / count,
            ms(stats.draw) / count,
            ms(stats.compose) / count,
            stats.over_16ms,
            ms(stats.longest),
            stats.longest_at,
            stats.pixels as f64 / count / 1000.0
        );
    }
    out
}

fn ms(time: Duration) -> f64 {
    time.as_secs_f64() * 1000.0
}

pub(crate) fn log_panics() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let before = panic::take_hook();
        panic::set_hook(Box::new(move |info| {
            log(Level::Error, &format!("原生引擎崩溃：{info}"));
            before(info);
        }));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeats_are_counted_and_stats_start_over() {
        log(Level::Error, "a");
        log(Level::Error, "a");
        log(Level::Error, "a");
        log(Level::Warn, "b");
        let lines: Vec<_> = std::iter::from_fn(take).collect();
        assert_eq!(lines, ["Ea", "I上一条又重复了 2 次", "Wb"]);
        assert_eq!(take(), None);

        tick_started();
        tick_done([15, 5, 4].map(Duration::from_millis), 3000, "");
        assert!(take_stats().starts_with("1 帧，平均 24.00 ms"));
        assert_eq!(take_stats(), "");
    }
}
