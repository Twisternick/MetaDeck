#![allow(dead_code)] // a few data fields (names, owners) are kept for readability and debugging
// MetaDeck simulator: the Balance lab's checks at native speed on every core. See tools/sim-rs/README.md.
//
//   metadeck-sim check-all [--games 1000] [--scope all] [--threads N] [--seed N] [--data data.json] [--out results.json]
//   metadeck-sim balance --scope leaders [--games 1000] ...
//   metadeck-sim replay games.json          (parity: plays listed games and prints each outcome as JSON)

mod ai;
mod arr;
mod data;
mod engine;
mod json;
mod stats;

use data::{d, load};
use json::W;
use stats::{play_game, record, Task, Totals};
use std::io::Write as _;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const CHUNK: usize = 250; // games per job, as in the lab

#[derive(Clone, Copy)]
struct Job { task: Task, a: usize, b: usize, games: usize, seed: i64, mulligan: bool, explore: bool }

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let cmd = args.get(1).map(String::as_str).unwrap_or("help");
    let flag = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(|p| p.to_path_buf()));
    let default_data = exe_dir.as_ref().map(|d| d.join("data.json")).filter(|p| p.exists())
        .map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|| "data.json".into());
    let data_path = flag("--data").unwrap_or(default_data);

    match cmd {
        "check-all" | "balance" => {
            load(&data_path);
            let games: usize = flag("--games").map(|g| g.replace([',', '_'], "").parse().expect("--games")).unwrap_or(1000);
            let scope_name = flag("--scope").unwrap_or_else(|| "all".into());
            let threads: usize = flag("--threads").map(|t| t.parse().expect("--threads")).unwrap_or_else(|| std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4));
            let base: i64 = flag("--seed").map(|s| s.parse().expect("--seed")).unwrap_or_else(|| (now_secs() % 1_000_000_000) as i64);
            let out = flag("--out").unwrap_or_else(|| format!("metadeck-{}-{}-{}.json", if cmd == "check-all" { "check-all" } else { "balance" }, scope_name, stamp()));
            run(cmd == "check-all", &scope_name, games, threads, base, &out);
        }
        "replay" => {
            load(&data_path);
            let path = args.get(2).expect("replay <games.json>");
            replay(path);
        }
        _ => {
            eprintln!("MetaDeck simulator\n");
            eprintln!("  metadeck-sim check-all [--games 1000] [--scope all] [--threads N] [--seed N] [--data data.json] [--out file.json]");
            eprintln!("      Every check the Balance lab's Check all runs: game balance, new player check, mulligan check and card guide.");
            eprintln!("  metadeck-sim balance --scope all|variants|leaders|archetypes [--games 1000] ...");
            eprintln!("      Just the game balance check for one scope.");
            eprintln!("\nLoad the results file in the Balance lab (Load results) to see every table and send them to Claude.");
        }
    }
}

fn run(all: bool, scope_name: &str, games: usize, threads: usize, base: i64, out: &str) {
    let dd = d();
    let scope = dd.scopes.iter().find(|s| s.name == scope_name).unwrap_or_else(|| panic!("Unknown scope {scope_name}"));
    let ix = |k: &str| *dd.deck_ix.get(k).unwrap_or_else(|| panic!("deck {k} missing from data.json"));
    let mut jobs: Vec<Job> = vec![];
    let chunks = games.div_ceil(CHUNK);
    let push = |task: Task, a: usize, b: usize, mulligan: bool, explore: bool, jobs: &mut Vec<Job>| {
        for c in 0..chunks {
            let n = CHUNK.min(games - c * CHUNK);
            let seed = base + jobs.len() as i64 * 100003;
            jobs.push(Job { task, a, b, games: n, seed, mulligan, explore });
        }
    };
    for (a, b) in &scope.matchups { push(Task::Balance, ix(a), ix(b), true, false, &mut jobs); }
    if all {
        for (a, b) in &dd.starter_check { push(Task::Starters, ix(&format!("{a}:starter:0")), ix(b), true, false, &mut jobs); }
        // The mulligan check plays each chunk twice from the same seeds, with and without the mulligan.
        let start = jobs.len();
        for (a, b) in &scope.matchups { push(Task::MullOn, ix(a), ix(b), true, false, &mut jobs); }
        let on: Vec<Job> = jobs[start..].iter().map(|j| Job { task: Task::MullOff, mulligan: false, ..*j }).collect();
        jobs.extend(on);
        for (a, b) in &scope.matchups { push(Task::Guide, ix(a), ix(b), true, true, &mut jobs); }
    }
    let total: u64 = jobs.iter().map(|j| j.games as u64).sum();
    eprintln!("MetaDeck simulator · {} · scope {} ({} decks, {} matchups) · {} games per matchup · {} games on {} threads · data from {}",
        if all { "Check all" } else { "game balance" }, scope.name, scope.ids.len(), scope.matchups.len(), games, fmt_int(total), threads, dd.generated);

    let next = AtomicUsize::new(0);
    let done = AtomicU64::new(0);
    let totals = Mutex::new(Totals::default());
    let started = Instant::now();
    let finished = std::sync::atomic::AtomicBool::new(false);
    std::thread::scope(|s| {
        for _ in 0..threads {
            s.spawn(|| {
                let mut mine = Totals::default();
                loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    let Some(job) = jobs.get(i) else { break };
                    let (da, db) = (&dd.decks[job.a], &dd.decks[job.b]);
                    for g in 0..job.games {
                        let seed = (job.seed + g as i64) as u32 as i32;
                        let r = play_game(da, db, seed, (g % 2) as u8, job.mulligan, job.explore);
                        record(&mut mine, job.task, job.a, job.b, &r);
                        done.fetch_add(1, Ordering::Relaxed);
                    }
                }
                totals.lock().unwrap().merge(&mine);
            });
        }
        s.spawn(|| {
            while !finished.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(500));
                let n = done.load(Ordering::Relaxed);
                let secs = started.elapsed().as_secs_f64();
                let rate = n as f64 / secs.max(0.001);
                let left = if rate > 0.0 { (total - n) as f64 / rate } else { 0.0 };
                eprint!("\r  {} / {} games ({:.1}%) · {} games/s · {} left      ", fmt_int(n), fmt_int(total), 100.0 * n as f64 / total.max(1) as f64, fmt_int(rate as u64), dur(left));
                let _ = std::io::stderr().flush();
                if n >= total { break; }
            }
        });
        // Wait for the workers (every spawned thread but the progress one) by polling the counter.
        while done.load(Ordering::Relaxed) < total { std::thread::sleep(Duration::from_millis(100)); }
        finished.store(true, Ordering::Relaxed);
    });
    let secs = started.elapsed().as_secs_f64();
    eprintln!("\n  Done: {} games in {} ({} games/s).", fmt_int(total), dur(secs), fmt_int((total as f64 / secs) as u64));

    let t = totals.into_inner().unwrap();
    let mut w = W::new();
    let per = scope.matchups.len() as f64 * games as f64;
    w.obj();
    w.key("format").s("metadeck-sim-results").key("version").n(1.0).key("generated").s(&iso_now()).key("data").s(&dd.generated)
        .key("scope").s(&scope.name).key("gamesPer").n(games as f64).key("threads").n(threads as f64).key("seconds").n(secs.round())
        .key("seed").n(base as f64).key("checkAll").raw(if all { "true" } else { "false" });
    w.key("results").obj().key(&scope.name);
    t.balance.write(&mut w, scope, games, per);
    w.end_obj();
    if all {
        w.key("starters");
        stats::write_starters(&mut w, &t, games, dd.starter_check.len() as f64 * games as f64);
        w.key("mull").obj().key("scope").s(&scope.name).key("gamesPer").n(games as f64).key("on");
        t.mull_on.write(&mut w, scope, games, per);
        w.key("off");
        t.mull_off.write(&mut w, scope, games, per);
        w.key("swaps").arr().n(t.swaps[0]).n(t.swaps[1]).n(t.swaps[2]).end_arr().key("games").n(t.mull_games).key("total").n(per * 2.0).end_obj();
        w.key("guide").obj().key("scope").s(&scope.name).key("gamesPer").n(games as f64).key("games").n(t.guide_games).key("total").n(per).key("tally");
        t.guide.write(&mut w);
        w.end_obj();
    }
    w.end_obj();
    std::fs::write(out, &w.out).unwrap_or_else(|e| panic!("Can't write {out}: {e}"));
    eprintln!("  Results: {out}\n  Open the Balance lab, press Load results and pick this file.");
}

// Parity: play the listed games and print each outcome, for tools/sim-parity.mjs to compare with the JS engine.
fn replay(path: &str) {
    let dd = d();
    let list = json::parse(&std::fs::read_to_string(path).expect("read games file"));
    let mut w = W::new();
    w.arr();
    for g in list.arr() {
        let a = &dd.decks[dd.deck_ix[g.at("a").str()]];
        let b = &dd.decks[dd.deck_ix[g.at("b").str()]];
        let seed = g.at("seed").num() as i64 as u32 as i32;
        let r = play_game(a, b, seed, g.at("first").int() as u8, g.at("mulligan").bool(), g.at("explore").bool());
        w.obj().key("winner");
        match r.winner { engine::Winner::P(p) => { w.n(p as f64); } _ => { w.s("draw"); } }
        w.key("turns").n(r.turns as f64).key("uidSeq").n(r.uid_seq as f64).key("hp").arr().n(r.hp[0] as f64).n(r.hp[1] as f64).end_arr()
            .key("swaps").arr().n(r.swaps[0] as f64).n(r.swaps[1] as f64).end_arr().key("flips").n(r.flips as f64);
        w.key("ending"); match r.ending { Some(o) => { w.s(&dd.objectives[o as usize].id); } None => { w.raw("null"); } }
        w.key("played").arr();
        for side in &r.cards { w.arr(); for (id, t) in &side.played { w.arr().s(&dd.cards[*id as usize].id).n(*t as f64).end_arr(); } w.end_arr(); }
        w.end_arr().end_obj();
    }
    w.end_arr();
    println!("{}", w.out);
}

fn now_secs() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

// UTC calendar date from days since 1970 (Howard Hinnant's civil_from_days).
fn civil(secs: u64) -> (i64, u32, u32, u64) {
    let days = (secs / 86400) as i64;
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + if month <= 2 { 1 } else { 0 }, month, day, secs % 86400)
}
fn iso_now() -> String { let (y, m, d, s) = civil(now_secs()); format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", s / 3600, s / 60 % 60, s % 60) }
fn stamp() -> String { let (y, m, d, s) = civil(now_secs()); format!("{y:04}{m:02}{d:02}-{:02}{:02}", s / 3600, s / 60 % 60) }

fn fmt_int(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() { if i > 0 && (s.len() - i) % 3 == 0 { out.push(','); } out.push(c); }
    out
}
fn dur(secs: f64) -> String {
    let s = secs.max(0.0) as u64;
    if s < 90 { format!("{s}s") } else if s < 5400 { format!("{}m{:02}s", s / 60, s % 60) } else { format!("{}h{:02}m", s / 3600, s / 60 % 60) }
}
