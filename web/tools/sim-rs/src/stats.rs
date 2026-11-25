// One game as the Balance lab's worker plays it (src/ui/balance-worker.js), and the tallies the lab keeps
// (snowball.js, win-paths.js, card-stats.js, card-guide.js, and the lab's own grid), written out in the same
// JSON shapes so the lab can load a run and show it.

use crate::ai::{choose_action, Scratch};
use crate::data::*;
use crate::engine::*;
use crate::json::W;
use std::collections::BTreeMap;

pub const LEAD_TURNS: [i32; 3] = [6, 8, 12];
pub const LEAD_MIN: f64 = 6.0;
const FLIPS_FROM: i32 = 4;
const LAST_TURN: i32 = 24;

#[derive(Clone, Default)]
pub struct SideLog { pub offered: Vec<Cid>, offered_uids: Vec<u32>, pub kept: Option<Vec<Cid>>, pub drawn: Vec<(Cid, i32)>, pub played: Vec<(Cid, i32)> }

pub struct GameResult {
    pub winner: Winner, pub turns: i32, pub ending: Option<u8>, pub first: u8,
    pub leads: [Option<f64>; 3], pub scores: Vec<Option<f64>>, pub flips: i32, pub cards: [SideLog; 2], pub swaps: [i32; 2],
    pub uid_seq: u32, pub hp: [i32; 2],
}

fn first_of(list: &mut Vec<(Cid, i32)>, id: Cid, turn: i32) { if !list.iter().any(|x| x.0 == id) { list.push((id, turn)); } }

// cardLog().watch (engine/card-log.js).
fn watch_cards(log: &mut [SideLog; 2], s: &State, started: &mut bool) {
    for pid in 0..2usize {
        let side = &mut log[pid];
        let hand = &s.p[pid].hand;
        if side.offered_uids.is_empty() && side.offered.is_empty() {
            side.offered = hand.iter().map(|c| c.id).collect();
            side.offered_uids = hand.iter().map(|c| c.uid).collect();
        }
        if side.kept.is_none() && !s.mulligan.is_some_and(|m| m[pid]) {
            side.kept = Some(hand.iter().filter(|c| side.offered_uids.contains(&c.uid)).map(|c| c.id).collect());
            for c in hand { first_of(&mut side.drawn, c.id, 0); }
        }
    }
    if !*started { *started = true; return; }
    for e in &s.events {
        match *e {
            Ev::Draw { pid, id } => if log[pid as usize].kept.is_some() { first_of(&mut log[pid as usize].drawn, id, s.turn); },
            Ev::Play { pid, id } => first_of(&mut log[pid as usize].played, id, s.turn),
        }
    }
}

fn lead_score(s: &State) -> f64 {
    (s.board_power(0) - s.board_power(1)) as f64 + (s.p[0].hp - s.p[1].hp) as f64 * 0.5 + (s.p[0].hand.len() as f64 - s.p[1].hand.len() as f64) * 2.0
}

// The worker's coin for the card guide's random mulligans.
fn coin_flips(seed: i32) -> impl FnMut() -> bool {
    let mut t = (seed ^ 0x5bd1e995u32 as i32).wrapping_mul(0x9e3779b1u32 as i32);
    move || next_random(&mut t) < 0.5
}

pub fn play_game(a: &Deck, b: &Deck, seed: i32, first: u8, mulligan: bool, explore: bool) -> GameResult {
    let mut s = State::new([&a.cards, &b.cards], [a.style, b.style], seed, first, mulligan);
    let mut log: [SideLog; 2] = Default::default();
    let mut started = false;
    watch_cards(&mut log, &s, &mut started);
    s.events.clear();
    let mut coin = coin_flips(seed);
    let (mut lead_turn, mut sign, mut flips) = (0, 0.0f64, 0);
    let mut leads = [None; 3];
    let mut scores: Vec<Option<f64>> = vec![];
    let mut guard = 0;
    let mut scratch = Scratch::default();
    while !s.over && guard < 4000 {
        guard += 1;
        let action = if explore && s.mulligan.is_some() {
            let pid = s.decision_player() as usize;
            Act::Mulligan(s.p[pid].hand.iter().filter(|c| coin() && !def(c.id).leader).map(|c| c.uid).collect())
        } else {
            match choose_action(&s, &mut scratch) { Some(a) => a, None => break }
        };
        if !s.apply(&action) { panic!("AI chose an illegal action: {action:?}"); }
        watch_cards(&mut log, &s, &mut started);
        // leadTracker().watch (engine/snowball.js)
        if s.turn != lead_turn {
            lead_turn = s.turn;
            let score = lead_score(&s);
            let t = lead_turn as usize;
            if scores.len() <= t { scores.resize(t + 1, None); }
            scores[t] = Some((score * 2.0 + 0.5).floor() / 2.0);
            if lead_turn >= FLIPS_FROM {
                if let Some(i) = LEAD_TURNS.iter().position(|&x| x == lead_turn) { leads[i] = Some(score); }
                let sg = if score > 0.0 { 1.0 } else if score < 0.0 { -1.0 } else { 0.0 };
                if sg != 0.0 { if sign != 0.0 && sg != sign { flips += 1; } sign = sg; }
            }
        }
        s.events.clear();
    }
    let swaps = [0, 1].map(|i| log[i].offered.len() as i32 - log[i].kept.as_ref().map_or(0, |k| k.len() as i32));
    GameResult {
        winner: if s.over { s.winner } else { Winner::Draw }, turns: s.turn, ending: s.ending, first, leads, scores, flips, cards: log, swaps,
        uid_seq: s.uid_seq, hp: [s.p[0].hp, s.p[1].hp],
    }
}

// ---------------------------------------------------------------- tallies

type Pair = (f64, f64);
fn bump(p: &mut Pair, w: f64) { p.0 += w; p.1 += 1.0; }
fn add_pair(a: &mut Pair, b: &Pair) { a.0 += b.0; a.1 += b.1; }
fn merge_pairs<K: Ord + Clone>(a: &mut BTreeMap<K, Pair>, b: &BTreeMap<K, Pair>) { for (k, v) in b { add_pair(a.entry(k.clone()).or_default(), v); } }

#[derive(Clone, Default)]
pub struct WinRow { wins: f64, hp: BTreeMap<i32, f64>, objective: BTreeMap<i32, f64>, other: f64, objective_id: Option<u8> }

#[derive(Clone, Default)]
pub struct CardRow { deck: usize, w: f64, n: f64, cells: BTreeMap<i32, f64> }

// The lab's per-scope run (ui/balance.js newStats / addGame), keyed by deck index.
#[derive(Clone, Default)]
pub struct Stats {
    games: f64, turns: f64, draws: f64, decided: f64, first_wins: f64,
    played: BTreeMap<usize, f64>, arch_played: BTreeMap<String, f64>, grid: BTreeMap<(usize, usize), Pair>,
    base: BTreeMap<String, BTreeMap<i32, Pair>>, cards: BTreeMap<Cid, CardRow>,
    lead_all: BTreeMap<i32, Pair>, lead: BTreeMap<(usize, i32), Pair>, behind: BTreeMap<(usize, i32), Pair>, flips: f64, flipless: f64, lead_games: f64,
    wins: BTreeMap<usize, WinRow>,
}

fn cell(r: &GameResult, side: u8, turn: i32) -> i32 {
    let s = r.scores.get(turn as usize).copied().flatten().unwrap_or(0.0) * if side == 1 { -1.0 } else { 1.0 };
    let lead = if s >= LEAD_MIN { 2 } else if s <= -LEAD_MIN { 0 } else { 1 };
    let own = if (turn % 2 == 1) == (r.first == side) { 1 } else { 0 };
    (turn.min(LAST_TURN) * 2 + own) * 3 + lead
}

fn score_of(r: &GameResult, side: u8) -> f64 { match r.winner { Winner::P(w) if w == side => 1.0, Winner::Draw => 0.5, _ => 0.0 } }

impl Stats {
    pub fn add(&mut self, a: usize, b: usize, r: &GameResult) {
        let dd = d();
        self.games += 1.0;
        self.turns += r.turns as f64;
        *self.played.entry(a).or_default() += 1.0;
        *self.played.entry(b).or_default() += 1.0;
        let side = [a, b];
        // tallyLead
        if let Winner::P(wn) = r.winner {
            self.lead_games += 1.0;
            self.flips += r.flips as f64;
            if r.flips == 0 { self.flipless += 1.0; }
            for (i, &turn) in LEAD_TURNS.iter().enumerate() {
                let Some(score) = r.leads[i] else { continue };
                if score.abs() < LEAD_MIN { continue; }
                let leader = if score > 0.0 { 0 } else { 1 };
                let won = if wn == leader { 1.0 } else { 0.0 };
                bump(self.lead_all.entry(turn).or_default(), won);
                bump(self.lead.entry((side[leader as usize], turn)).or_default(), won);
                bump(self.behind.entry((side[1 - leader as usize], turn)).or_default(), 1.0 - won);
            }
            // tallyWin
            let row = self.wins.entry(side[wn as usize]).or_default();
            row.wins += 1.0;
            match r.ending { Some(o) => { *row.objective.entry(r.turns).or_default() += 1.0; row.objective_id = Some(o); } None => *row.hp.entry(r.turns).or_default() += 1.0 }
        }
        self.grid.entry((a, b)).or_default().1 += 1.0;
        self.grid.entry((b, a)).or_default().1 += 1.0;
        match r.winner {
            Winner::P(w) => {
                let (wk, lk) = if w == 0 { (a, b) } else { (b, a) };
                self.grid.get_mut(&(wk, lk)).unwrap().0 += 1.0;
                self.decided += 1.0;
                if w == r.first { self.first_wins += 1.0; }
            }
            _ => { self.draws += 1.0; self.grid.get_mut(&(a, b)).unwrap().0 += 0.5; self.grid.get_mut(&(b, a)).unwrap().0 += 0.5; }
        }
        for sd in 0..2u8 {
            let arch = &dd.decks[side[sd as usize]].arch;
            *self.arch_played.entry(arch.clone()).or_default() += 1.0;
        }
        // tallyCards
        for sd in 0..2u8 {
            let won = score_of(r, sd);
            let deck_ix = side[sd as usize];
            let arch = dd.decks[deck_ix].arch.clone();
            let base = self.base.entry(arch).or_default();
            for turn in 1..=r.turns { bump(base.entry(cell(r, sd, turn)).or_default(), won); }
            for &(id, turn) in &r.cards[sd as usize].played {
                let c = self.cards.entry(id).or_insert_with(|| CardRow { deck: deck_ix, ..Default::default() });
                c.w += won;
                c.n += 1.0;
                *c.cells.entry(cell(r, sd, turn)).or_default() += 1.0;
            }
        }
    }

    pub fn merge(&mut self, o: &Stats) {
        self.games += o.games; self.turns += o.turns; self.draws += o.draws; self.decided += o.decided; self.first_wins += o.first_wins;
        for (k, v) in &o.played { *self.played.entry(*k).or_default() += v; }
        for (k, v) in &o.arch_played { *self.arch_played.entry(k.clone()).or_default() += v; }
        merge_pairs(&mut self.grid, &o.grid);
        for (k, m) in &o.base { merge_pairs(self.base.entry(k.clone()).or_default(), m); }
        for (id, c) in &o.cards {
            let t = self.cards.entry(*id).or_insert_with(|| CardRow { deck: c.deck, ..Default::default() });
            t.w += c.w; t.n += c.n;
            for (k, n) in &c.cells { *t.cells.entry(*k).or_default() += n; }
        }
        merge_pairs(&mut self.lead_all, &o.lead_all);
        merge_pairs(&mut self.lead, &o.lead);
        merge_pairs(&mut self.behind, &o.behind);
        self.flips += o.flips; self.flipless += o.flipless; self.lead_games += o.lead_games;
        for (k, r) in &o.wins {
            let t = self.wins.entry(*k).or_default();
            t.wins += r.wins; t.other += r.other;
            for (turn, n) in &r.hp { *t.hp.entry(*turn).or_default() += n; }
            for (turn, n) in &r.objective { *t.objective.entry(*turn).or_default() += n; }
            if r.objective_id.is_some() { t.objective_id = r.objective_id; }
        }
    }

    // The lab's stats object for `scope`.
    pub fn write(&self, w: &mut W, scope: &Scope, games_per: usize, total: f64) {
        let dd = d();
        let key = |i: usize| dd.decks[i].key.as_str();
        w.obj();
        w.key("scope").s(&scope.name);
        w.key("ids").arr(); for id in &scope.ids { w.s(id); } w.end_arr();
        w.key("rows").arr(); for id in &scope.rows { w.s(id); } w.end_arr();
        w.key("games").n(self.games).key("assigned").n(0.0).key("draws").n(self.draws).key("turns").n(self.turns)
            .key("decided").n(self.decided).key("firstWins").n(self.first_wins).key("total").n(total).key("gamesPer").n(games_per as f64);
        w.key("played").obj();
        for id in &scope.ids { let n = dd.deck_ix.get(id).and_then(|i| self.played.get(i)).copied().unwrap_or(0.0); w.key(id).n(n); }
        w.end_obj();
        w.key("archPlayed").obj();
        let mut archs: Vec<&String> = dd.decks.iter().map(|x| &x.arch).collect(); archs.dedup();
        let mut seen = vec![];
        for a in archs { if seen.contains(&a) { continue; } seen.push(a); w.key(a).n(self.arch_played.get(a).copied().unwrap_or(0.0)); }
        w.end_obj();
        w.key("grid").obj();
        let mut rows: BTreeMap<usize, Vec<(usize, Pair)>> = BTreeMap::new();
        for (&(a, b), &p) in &self.grid { rows.entry(a).or_default().push((b, p)); }
        for (a, list) in &rows { w.key(key(*a)).obj(); for (b, p) in list { w.key(key(*b)).pair(p.0, p.1); } w.end_obj(); }
        w.end_obj();
        w.key("cards").obj();
        w.key("base").obj();
        for (arch, cells) in &self.base { w.key(arch).pairs(cells); }
        w.end_obj();
        w.key("cards").obj();
        for (id, c) in &self.cards {
            w.key(&dd.cards[*id as usize].id).obj().key("deck").s(&dd.decks[c.deck].arch).key("w").n(c.w).key("n").n(c.n).key("cells").obj();
            for (k, n) in &c.cells { w.key(&k.to_string()).n(*n); }
            w.end_obj().end_obj();
        }
        w.end_obj().end_obj();
        w.key("lead").obj();
        w.key("all").pairs(&self.lead_all);
        for (name, map) in [("lead", &self.lead), ("behind", &self.behind)] {
            w.key(name).obj();
            let mut by: BTreeMap<usize, Vec<(i32, Pair)>> = BTreeMap::new();
            for (&(dk, turn), &p) in map { by.entry(dk).or_default().push((turn, p)); }
            for (dk, list) in &by { w.key(key(*dk)).obj(); for (turn, p) in list { w.key(&turn.to_string()).pair(p.0, p.1); } w.end_obj(); }
            w.end_obj();
        }
        w.key("flips").n(self.flips).key("flipless").n(self.flipless).key("games").n(self.lead_games);
        w.end_obj();
        w.key("wins").obj();
        for (dk, r) in &self.wins {
            w.key(key(*dk)).obj().key("wins").n(r.wins).key("other").n(r.other);
            w.key("objectiveId"); match r.objective_id { Some(o) => { w.s(&dd.objectives[o as usize].id); } None => { w.raw("null"); } }
            for (name, h) in [("hp", &r.hp), ("objective", &r.objective)] {
                w.key(name).obj(); for (t, n) in h { w.key(&t.to_string()).n(*n); } w.end_obj();
            }
            w.end_obj();
        }
        w.end_obj();
        w.end_obj();
    }
}

// The card guide (engine/card-guide.js), per archetype.
#[derive(Clone, Default)]
pub struct GuideCard { offered: Pair, kept: Pair, swapped: Pair, opening: Pair, drawn: Pair, played: Pair, turns: f64, held: f64 }
#[derive(Clone, Default)]
pub struct GuideDeck { games: f64, wins: f64, cards: BTreeMap<Cid, GuideCard> }
#[derive(Clone, Default)]
pub struct Guide { decks: BTreeMap<String, GuideDeck> }

impl Guide {
    pub fn add(&mut self, arch: &str, side: &SideLog, score: f64) {
        let gd = self.decks.entry(arch.to_string()).or_default();
        gd.games += 1.0;
        gd.wins += score;
        let kept: &Vec<Cid> = side.kept.as_ref().unwrap_or(&side.offered);
        let mut seen: Vec<Cid> = vec![];
        for &id in &side.offered {
            if seen.contains(&id) { continue; }
            seen.push(id);
            let c = gd.cards.entry(id).or_default();
            bump(&mut c.offered, score);
            if kept.contains(&id) { bump(&mut c.kept, score); } else { bump(&mut c.swapped, score); }
        }
        for &(id, turn) in &side.drawn {
            let c = gd.cards.entry(id).or_default();
            bump(&mut c.drawn, score);
            if turn == 0 { bump(&mut c.opening, score); }
        }
        for &(id, turn) in &side.played {
            let drawn = side.drawn.iter().find(|x| x.0 == id).map_or(turn, |x| x.1);
            let c = gd.cards.entry(id).or_default();
            bump(&mut c.played, score);
            c.turns += turn as f64;
            c.held += (turn - drawn).max(0) as f64;
        }
    }
    pub fn merge(&mut self, o: &Guide) {
        for (arch, od) in &o.decks {
            let gd = self.decks.entry(arch.clone()).or_default();
            gd.games += od.games; gd.wins += od.wins;
            for (id, c) in &od.cards {
                let t = gd.cards.entry(*id).or_default();
                for (x, y) in [(&mut t.offered, &c.offered), (&mut t.kept, &c.kept), (&mut t.swapped, &c.swapped), (&mut t.opening, &c.opening), (&mut t.drawn, &c.drawn), (&mut t.played, &c.played)] { add_pair(x, y); }
                t.turns += c.turns; t.held += c.held;
            }
        }
    }
    pub fn write(&self, w: &mut W) {
        let dd = d();
        w.obj();
        for (arch, gd) in &self.decks {
            w.key(arch).obj().key("games").n(gd.games).key("wins").n(gd.wins).key("cards").obj();
            for (id, c) in &gd.cards {
                w.key(&dd.cards[*id as usize].id).obj();
                for (name, p) in [("offered", c.offered), ("kept", c.kept), ("swapped", c.swapped), ("opening", c.opening), ("drawn", c.drawn), ("played", c.played)] { w.key(name).pair(p.0, p.1); }
                w.key("turns").n(c.turns).key("held").n(c.held).end_obj();
            }
            w.end_obj().end_obj();
        }
        w.end_obj();
    }
}

// Everything one run collects, per worker thread, merged at the end.
#[derive(Clone, Default)]
pub struct Totals {
    pub balance: Stats, pub mull_on: Stats, pub mull_off: Stats, pub swaps: [f64; 3], pub mull_games: f64,
    pub guide: Guide, pub guide_games: f64, pub starters: BTreeMap<(String, String), Pair>, pub starter_games: f64,
}

impl Totals {
    pub fn merge(&mut self, o: &Totals) {
        self.balance.merge(&o.balance);
        self.mull_on.merge(&o.mull_on);
        self.mull_off.merge(&o.mull_off);
        for i in 0..3 { self.swaps[i] += o.swaps[i]; }
        self.mull_games += o.mull_games;
        self.guide.merge(&o.guide);
        self.guide_games += o.guide_games;
        merge_pairs(&mut self.starters, &o.starters);
        self.starter_games += o.starter_games;
    }
}

// A job's kind: which tally its games go to.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Task { Balance, MullOn, MullOff, Guide, Starters }

pub fn record(t: &mut Totals, task: Task, a: usize, b: usize, r: &GameResult) {
    let dd = d();
    match task {
        Task::Balance => t.balance.add(a, b, r),
        Task::MullOn => {
            t.mull_on.add(a, b, r);
            t.swaps[0] += r.swaps[r.first as usize] as f64;
            t.swaps[1] += r.swaps[1 - r.first as usize] as f64;
            t.swaps[2] += 1.0;
            t.mull_games += 1.0;
        }
        Task::MullOff => { t.mull_off.add(a, b, r); t.mull_games += 1.0; }
        Task::Guide => {
            for sd in 0..2u8 { t.guide.add(&dd.decks[[a, b][sd as usize]].arch, &r.cards[sd as usize], score_of(r, sd)); }
            t.guide_games += 1.0;
        }
        Task::Starters => {
            let key = (dd.decks[a].arch.clone(), dd.decks[b].arch.clone());
            bump(t.starters.entry(key).or_default(), score_of(r, 0));
            t.starter_games += 1.0;
        }
    }
}

pub fn write_starters(w: &mut W, t: &Totals, games_per: usize, total: f64) {
    w.obj().key("wins").obj();
    let mut by: BTreeMap<&String, Vec<(&String, Pair)>> = BTreeMap::new();
    for ((a, b), p) in &t.starters { by.entry(a).or_default().push((b, *p)); }
    for (a, list) in by { w.key(a).obj(); for (b, p) in list { w.key(b).pair(p.0, p.1); } w.end_obj(); }
    w.end_obj().key("games").n(t.starter_games).key("total").n(total).key("gamesPer").n(games_per as f64).end_obj();
}

