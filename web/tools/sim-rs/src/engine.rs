// The MetaDeck rules engine, ported line for line from src/engine/game.js so a seeded game plays out exactly
// as it does in JS (tools/sim-parity.mjs checks this). Logs and UI-only events are left out; the events the
// statistics need (draws and plays) are recorded only for the real game, never for the AI's lookahead clones.
// When game.js changes, change this file the same way, keeping the order of every random call.

use crate::arr::ArrVec;
use crate::data::*;

// Inline lists (arr.rs) for the hand, the board and the small temporary lists, so copying a state for the AI's
// lookahead allocates only for the two piles per player (deck and graveyard), which can grow well past 40 cards.
pub const MAX_BOARD: usize = 5;
pub const HAND_CAP: usize = 16;
pub type Pile = Vec<HCard>;
pub type Hand = ArrVec<HCard, HAND_CAP>;
pub type Uids = ArrVec<u32, 10>;
pub type Refs = ArrVec<Ref, 12>;
type Ps = ArrVec<u8, 2>;

// ---------------------------------------------------------------- RNG (engine/rng.js, mulberry32)

#[inline]
pub fn next_random(rng: &mut i32) -> f64 {
    *rng = rng.wrapping_add(0x6d2b79f5u32 as i32);
    let mut t = *rng as u32;
    t = (t ^ (t >> 15)).wrapping_mul(t | 1);
    t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
    ((t ^ (t >> 14)) as f64) / 4294967296.0
}
#[inline]
pub fn rand_int(rng: &mut i32, n: usize) -> usize { (next_random(rng) * n as f64).floor() as usize }

// ---------------------------------------------------------------- state

#[derive(Clone, Copy, Debug)]
pub struct HCard { pub uid: u32, pub id: Cid, pub owner: u8, pub cost: Option<i32>, pub atk: Option<i32> }
impl HCard { fn strip(&self) -> HCard { HCard { uid: self.uid, id: self.id, owner: self.owner, cost: None, atk: None } } }

// JS keeps a list of buffs ({ atk, hp, temp }); only their sums are ever read (and only Attack buffs are temporary),
// so they are kept here as running totals: same numbers, nothing to allocate.
#[derive(Clone, Copy, Debug)]
pub struct Mon {
    pub uid: u32, pub id: Cid, pub owner: u8, pub damage: i32, pub perm_atk: i32, pub perm_hp: i32, pub temp_atk: i32, pub kw: KwList, pub tkw: KwList,
    pub silenced: bool, pub xp: i32, pub summoned: i32, pub played: i32, pub attacks: i32, pub supp: i32, pub token: bool,
    pub ruled: Option<Kw>, pub base_atk: Option<i32>, pub base_hp: Option<i32>,
}

#[derive(Clone, Copy, Debug)]
pub struct Obj { pub id: u8, pub progress: i32, pub last_hit: Option<i32> }

#[derive(Clone, Debug)]
pub struct Player {
    pub hp: i32, pub max_bw: i32, pub bw: i32, pub nitro: i32, pub fatigue: i32,
    pub deck: Pile, pub hand: Hand, pub grave: Pile, pub board: [Option<Mon>; MAX_BOARD],
    pub played_now: i32, pub attacks_now: i32, pub objection: bool, pub objective: Option<Obj>, pub style: usize,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Ref { P(u8), M(u32) }

#[derive(Clone, Copy, Debug)]
pub struct Pending { pub attacker: u32, pub target: Ref, pub responder: u8 }

#[derive(Clone, Copy, Debug)]
pub struct Rule { pub id: RuleId, pub owner: u8, pub until: i32, pub keyword: Option<Kw> }

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Winner { None, P(u8), Draw }

#[derive(Clone, Copy, Debug)]
pub enum Ev { Draw { pid: u8, id: Cid }, Play { pid: u8, id: Cid } }

#[derive(Clone, Debug)]
pub struct State {
    pub rng: i32, pub turn: i32, pub active: u8, pub uid_seq: u32, pub p: [Player; 2], pub rule: Option<Rule>,
    pub mulligan: Option<[bool; 2]>, pub pending: Option<Pending>, pub over: bool, pub winner: Winner, pub ending: Option<u8>,
    pub events: Vec<Ev>, pub record: bool,
}

#[derive(Clone, PartialEq, Debug)]
pub enum Act { Mulligan(Vec<u32>), Play { uid: u32, target: Option<Ref>, boost: bool }, Respond { uid: u32, target: Option<Ref>, boost: bool }, Attack { uid: u32, target: Ref }, Pass, End }

// The thing an effect comes from: a monster (on the board, or just died and off it) or a card being cast. A monster
// on the board is read live; JS keeps the object even after it leaves the board, so the snapshot covers that.
#[derive(Clone)]
pub enum Src { Board(Mon), Detached(Mon), Card(HCard) }
impl Src {
    fn uid(&self) -> u32 { match self { Src::Board(m) | Src::Detached(m) => m.uid, Src::Card(c) => c.uid } }
    fn id(&self) -> Cid { match self { Src::Board(m) | Src::Detached(m) => m.id, Src::Card(c) => c.id } }
    fn owner(&self) -> u8 { match self { Src::Board(m) | Src::Detached(m) => m.owner, Src::Card(c) => c.owner } }
}

#[inline] pub fn def(id: Cid) -> &'static CardDef { &d().cards[id as usize] }
#[inline] fn opp(pid: u8) -> u8 { 1 - pid }

pub fn has_kw(m: &Mon, k: Kw) -> bool { m.kw.contains(&k) || m.tkw.contains(&k) }
pub fn base_attack(m: &Mon) -> i32 { m.base_atk.unwrap_or(def(m.id).atk) }
fn base_health(m: &Mon) -> i32 { m.base_hp.unwrap_or(def(m.id).hp) }
pub fn max_health(m: &Mon) -> i32 { base_health(m) + m.perm_hp }
pub fn health(m: &Mon) -> i32 { max_health(m) - m.damage }
pub fn alive(m: &Mon) -> bool { health(m) > 0 }
fn survives(m: &Mon) -> bool { alive(m) || has_kw(m, d().k.checkpoint) }
fn damaged(m: &Mon) -> bool { m.damage > 0 }
fn standing_attack(m: &Mon) -> i32 { (base_attack(m) + m.perm_atk).max(0) }
pub fn printed_cost(c: &HCard) -> i32 { c.cost.unwrap_or(def(c.id).cost) }
pub fn hand_attack(c: &HCard) -> i32 { c.atk.unwrap_or(def(c.id).atk) }
fn add_kw(m: &mut Mon, k: Kw) { if !m.kw.contains(&k) { m.kw.push(k); } }
fn remove_kw(m: &mut Mon, k: Kw) { m.kw.retain(|&x| x != k); m.tkw.retain(|&x| x != k); }

impl State {
    pub fn new(decks: [&[Cid]; 2], styles: [usize; 2], seed: i32, first: u8, mulligan: bool) -> State {
        let dd = d();
        let player = |style| Player {
            hp: dd.start_hp, max_bw: 0, bw: 0, nitro: 0, fatigue: 0, deck: Pile::new(), hand: Hand::new(), grave: Pile::new(),
            board: [None; MAX_BOARD], played_now: 0, attacks_now: 0, objection: false, objective: None, style,
        };
        let mut s = State {
            rng: seed, turn: 1, active: first, uid_seq: 1, p: [player(styles[0]), player(styles[1])], rule: None,
            mulligan: if mulligan { Some([true, true]) } else { None }, pending: None, over: false, winner: Winner::None, ending: None,
            events: vec![], record: true,
        };
        for pid in 0..2u8 {
            let mut deck: Pile = decks[pid as usize].iter().map(|&id| s.new_card(id, pid)).collect();
            for i in (1..deck.len()).rev() { let j = rand_int(&mut s.rng, i + 1); deck.swap(i, j); }
            // A deck's cheapest objective card always starts in its opening hand (the deck is drawn from the end).
            let mut first_ix: Option<usize> = None;
            for (i, c) in deck.iter().enumerate() {
                if def(c.id).starts_objective && first_ix.map_or(true, |f| def(c.id).cost < def(deck[f].id).cost) { first_ix = Some(i); }
            }
            if let Some(i) = first_ix { let c = deck.remove(i); deck.push(c); }
            if let Some(i) = deck.iter().position(|c| def(c.id).leader) { let c = deck.remove(i); deck.push(c); }
            s.p[pid as usize].deck = deck;
        }
        s.p[first as usize].max_bw = 1;
        s.p[first as usize].bw = 1;
        s.draw(first, dd.opening_hand[0], false);
        s.draw(opp(first), dd.opening_hand[1], false);
        s
    }

    fn new_card(&mut self, id: Cid, owner: u8) -> HCard { let uid = self.uid_seq; self.uid_seq += 1; HCard { uid, id, owner, cost: None, atk: None } }

    // The AI's lookahead copy: it must not see the real game's future draws, and records no events.
    pub fn clone_sim(&self) -> State {
        let mut c = self.clone();
        c.rng ^= 0x5bd1e995u32 as i32;
        c.events = Vec::new();
        c.record = false;
        c
    }

    // clone_sim into a state that already exists, reusing its piles' memory: the AI's lookahead does this for
    // every move it weighs, so it never allocates (ai.rs Scratch).
    pub fn clone_sim_into(&self, dst: &mut State) {
        for (d, s) in dst.p.iter_mut().zip(self.p.iter()) {
            d.hp = s.hp; d.max_bw = s.max_bw; d.bw = s.bw; d.nitro = s.nitro; d.fatigue = s.fatigue;
            d.deck.clone_from(&s.deck);
            d.grave.clone_from(&s.grave);
            d.hand = s.hand.clone();
            d.board = s.board;
            d.played_now = s.played_now; d.attacks_now = s.attacks_now; d.objection = s.objection;
            d.objective = s.objective; d.style = s.style;
        }
        dst.rng = self.rng ^ 0x5bd1e995u32 as i32;
        dst.turn = self.turn; dst.active = self.active; dst.uid_seq = self.uid_seq; dst.rule = self.rule;
        dst.mulligan = self.mulligan; dst.pending = self.pending; dst.over = self.over; dst.winner = self.winner;
        dst.ending = self.ending;
        dst.events.clear();
        dst.record = false;
    }

    pub fn decision_player(&self) -> u8 {
        if let Some(m) = self.mulligan { return if m[0] { 0 } else if m[1] { 1 } else { 255 }; }
        match self.pending { Some(p) => p.responder, None => self.active }
    }

    pub fn mons(&self, pid: u8) -> impl Iterator<Item = &Mon> { self.p[pid as usize].board.iter().flatten() }
    fn mon_uids(&self, pid: u8) -> Uids { self.mons(pid).map(|m| m.uid).collect() }
    fn all_uids(&self) -> Uids { let mut v = self.mon_uids(0); v.extend_from(&self.mon_uids(1)); v }
    pub fn find(&self, uid: u32) -> Option<&Mon> {
        for p in &self.p { for m in p.board.iter().flatten() { if m.uid == uid { return Some(m); } } }
        None
    }
    fn find_mut(&mut self, uid: u32) -> Option<&mut Mon> {
        for p in self.p.iter_mut() { for m in p.board.iter_mut().flatten() { if m.uid == uid { return Some(m); } } }
        None
    }
    fn monsters_len(&self, pid: u8) -> usize { self.mons(pid).count() }

    // A source monster's keywords and Silence: live while it's on the board, else as it last was.
    fn src_mon<'a>(&'a self, src: &'a Src) -> Option<&'a Mon> {
        match src { Src::Board(m) => Some(self.find(m.uid).unwrap_or(m)), Src::Detached(m) => Some(m), Src::Card(_) => None }
    }

    pub fn attack_bonus(&self, m: &Mon) -> i32 {
        let k = &d().k;
        let owner = &self.p[m.owner as usize];
        let mut out = 0;
        if has_kw(m, k.slipstream) && owner.nitro > 0 { out += 1; }
        if has_kw(m, k.momentum) && self.active == m.owner && owner.attacks_now >= 1 { out += 1; }
        if has_kw(m, k.clutch) && owner.hp < self.p[opp(m.owner) as usize].hp { out += 2; }
        if has_kw(m, k.combo) && self.active == m.owner {
            let others = owner.played_now - if m.played == self.turn { 1 } else { 0 };
            out += others.max(0).min(2);
        }
        for ally in self.mons(m.owner) { if ally.uid != m.uid && has_kw(ally, k.inspire) && alive(ally) { out += 1; } }
        if matches!(self.rule, Some(Rule { id: RuleId::HandSize, .. })) && owner.hand.len() > self.p[opp(m.owner) as usize].hand.len() { out += 1; }
        out
    }
    pub fn get_attack(&self, m: &Mon) -> i32 { (base_attack(m) + m.perm_atk + m.temp_atk + self.attack_bonus(m)).max(0) }
    pub fn board_power(&self, pid: u8) -> i32 { self.mons(pid).map(|m| self.get_attack(m) + health(m)).sum() }

    pub fn effective_cost(&self, c: &HCard) -> i32 {
        if !def(c.id).spell { return printed_cost(c); }
        printed_cost(c) + self.mons(opp(c.owner)).filter(|m| has_kw(m, d().k.tax)).count() as i32
    }

    fn board_limit(&self) -> usize { if matches!(self.rule, Some(Rule { id: RuleId::LimitedFormat, .. })) { d().limited_board } else { d().board_slots } }
    pub fn can_summon(&self, pid: u8) -> bool { self.p[pid as usize].board.iter().any(|x| x.is_none()) && self.monsters_len(pid) < self.board_limit() }
    fn hand_limit(&self) -> usize { if matches!(self.rule, Some(Rule { id: RuleId::HandSize, .. })) { d().rule_hand } else { d().max_hand } }

    // ---------------------------------------------------------------- House Rules

    fn errata_week_keyword(&self, pid: u8) -> Option<Kw> {
        let mut counts: ArrVec<(Kw, i32), 48> = ArrVec::new();
        for m in self.mons(opp(pid)) {
            if !alive(m) { continue; }
            for &k in &m.kw {
                if d().on_play[k as usize] { continue; }
                match counts.iter_mut().find(|(x, _)| *x == k) { Some(c) => c.1 += 1, None => counts.push((k, 1)) }
            }
        }
        let mut best: Option<(Kw, i32)> = None;
        for &(k, n) in &counts { if best.map_or(true, |b| n > b.1) { best = Some((k, n)); } }
        best.map(|b| b.0)
    }

    fn set_rule(&mut self, pid: u8, id: RuleId) {
        if self.rule.is_some() { self.end_rule(); }
        let mut rule = Rule { id, owner: pid, until: self.turn + d().rule_turns, keyword: None };
        if id == RuleId::ErrataWeek { rule.keyword = self.errata_week_keyword(pid); }
        self.rule = Some(rule);
        if id == RuleId::ErrataWeek { for uid in self.all_uids().iter().copied() { self.errata_kw(uid); } }
    }

    fn end_rule(&mut self) {
        self.rule = None;
        for p in self.p.iter_mut() {
            for m in p.board.iter_mut().flatten() {
                let Some(k) = m.ruled else { continue };
                if !m.silenced { add_kw(m, k); }
                m.ruled = None;
            }
        }
    }

    fn balance_patch(&mut self) {
        let all: ArrVec<&Mon, 10> = self.mons(0).chain(self.mons(1)).filter(|m| alive(m)).collect();
        if all.len() < 2 { return; }
        let by = |a: &Mon, b: &Mon| { let x = standing_attack(a) - standing_attack(b); if x != 0 { x } else { health(a) - health(b) } };
        let mut strongest = all[0];
        let mut weakest = all[0];
        for &m in &all[1..] {
            let c = by(m, strongest);
            if c > 0 || (c == 0 && m.uid < strongest.uid) { strongest = m; }
            let c = by(m, weakest);
            if c < 0 || (c == 0 && m.uid < weakest.uid) { weakest = m; }
        }
        let (su, wu) = (strongest.uid, weakest.uid);
        if su == wu { return; }
        self.find_mut(su).unwrap().perm_atk -= 1;
        self.find_mut(wu).unwrap().perm_atk += 1;
    }

    fn errata_kw(&mut self, uid: u32) {
        let Some(k) = self.rule.and_then(|r| r.keyword) else { return };
        let Some(m) = self.find_mut(uid) else { return };
        errata_on(m, k);
    }

    fn controls(&self, pid: u8, k: Kw) -> bool { self.mons(pid).any(|m| alive(m) && has_kw(m, k)) }

    fn check_cond(&self, pid: u8, c: Cond) -> bool {
        let p = &self.p[pid as usize];
        let k = &d().k;
        match c {
            Cond::None | Cond::TargetMustBeDamaged => true,
            Cond::CardsPlayed1 => p.played_now >= 1,
            Cond::CardsPlayed2 => p.played_now >= 2,
            Cond::Attacked3 => p.attacks_now >= 3,
            Cond::FriendlyAttackedThisTurn => p.attacks_now >= 1,
            Cond::ControlsDistrict => self.controls(pid, k.district),
            Cond::ControlsStructure => self.controls(pid, k.structure),
            Cond::ControlsDrone => self.controls(pid, k.drone),
            Cond::FriendlyBoardAtLeast3 => self.monsters_len(pid) >= 3,
            Cond::HealthLessThanOpponent => p.hp < self.p[opp(pid) as usize].hp,
        }
    }

    pub fn can_boost(&self, pid: u8, c: &HCard) -> bool { let cost = def(c.id).boost_cost; cost > 0 && self.p[pid as usize].nitro >= cost }

    fn valid_targets(&self, pid: u8, cd: &CardDef) -> Option<Refs> {
        let tg = cd.chosen?;
        let must = cd.must_be_damaged;
        let enemy = opp(pid);
        let ok = |m: &Mon| alive(m) && (!must || damaged(m));
        let mut refs = Refs::new();
        if matches!(tg, Tg::EnemyMonster | Tg::AnyMonster | Tg::EnemyCharacter) {
            for m in self.mons(enemy) { if ok(m) && !has_kw(m, d().k.stealth) { refs.push(Ref::M(m.uid)); } }
        }
        if matches!(tg, Tg::FriendlyMonster | Tg::OtherFriendlyMonster | Tg::AnyMonster) {
            for m in self.mons(pid) { if ok(m) { refs.push(Ref::M(m.uid)); } }
        }
        if tg == Tg::EnemyCharacter { refs.push(Ref::P(enemy)); }
        Some(refs)
    }

    // Can `pid` play this hand card now? Err if not; Ok(targets) if so. `probe`: ask as if a response window were open.
    fn play_info(&self, pid: u8, c: &HCard, as_response: bool, probe: bool) -> Result<Option<Refs>, ()> {
        let cd = def(c.id);
        let p = &self.p[pid as usize];
        if self.over { return Err(()); }
        if as_response {
            if !probe && !matches!(self.pending, Some(pd) if pd.responder == pid) { return Err(()); }
            if !cd.quick { return Err(()); }
        } else if self.pending.is_some() || self.active != pid { return Err(()); }
        let cost = self.effective_cost(c);
        if p.bw < cost { return Err(()); }
        if matches!(self.rule, Some(Rule { id: RuleId::PauperFormat, .. })) && cost > d().pauper_max { return Err(()); }
        if !cd.spell && !self.can_summon(pid) { return Err(()); }
        if cd.rule == Some(RuleId::ErrataWeek) && self.errata_week_keyword(pid).is_none() { return Err(()); }
        let targets = self.valid_targets(pid, cd);
        if cd.spell && matches!(&targets, Some(t) if t.is_empty()) { return Err(()); }
        Ok(targets)
    }

    pub fn attack_ok(&self, m: &Mon) -> bool {
        let k = &d().k;
        !(self.over || self.pending.is_some() || self.active != m.owner || has_kw(m, k.structure) || !alive(m)
            || (m.summoned == self.turn && !has_kw(m, k.rush)) || self.turn <= m.supp || m.attacks >= 1 || self.get_attack(m) <= 0)
    }

    fn is_guarding(m: &Mon) -> bool { alive(m) && has_kw(m, d().k.guard) && !has_kw(m, d().k.stealth) }
    fn has_guard(&self, pid: u8) -> bool { self.mons(pid).any(State::is_guarding) }

    pub fn attack_targets(&self, m: &Mon) -> Refs {
        let k = &d().k;
        let enemy = opp(m.owner);
        let guarded = self.has_guard(enemy) && !has_kw(m, k.double_jump);
        let mut refs = Refs::new();
        for t in self.mons(enemy) {
            if !alive(t) || has_kw(t, k.stealth) { continue; }
            if guarded && !has_kw(t, k.guard) { continue; }
            refs.push(Ref::M(t.uid));
        }
        if !guarded { refs.push(Ref::P(enemy)); }
        refs
    }

    // Just the attacks legal_actions would list, in its order, without allocating (the AI's follow-up search).
    pub fn legal_attacks(&self) -> ArrVec<(u32, Ref), 32> {
        let mut out = ArrVec::new();
        if self.over || self.mulligan.is_some() || self.pending.is_some() { return out; }
        for m in self.mons(self.active) {
            if !self.attack_ok(m) { continue; }
            for &t in self.attack_targets(m).iter() { out.push((m.uid, t)); }
        }
        out
    }

    pub fn legal_actions(&self) -> Vec<Act> {
        if self.over { return vec![]; }
        let pid = self.decision_player();
        if self.mulligan.is_some() { return vec![Act::Mulligan(vec![])]; }
        let mut out = vec![];
        let p = &self.p[pid as usize];
        let expand = |out: &mut Vec<Act>, respond: bool, c: &HCard, targets: Option<Refs>| {
            let boosts: &[bool] = if self.can_boost(pid, c) { &[false, true] } else { &[false] };
            for &boost in boosts {
                match &targets {
                    Some(ts) if !ts.is_empty() => for &t in ts {
                        out.push(if respond { Act::Respond { uid: c.uid, target: Some(t), boost } } else { Act::Play { uid: c.uid, target: Some(t), boost } });
                    },
                    _ => out.push(if respond { Act::Respond { uid: c.uid, target: None, boost } } else { Act::Play { uid: c.uid, target: None, boost } }),
                }
            }
        };
        if self.pending.is_some() {
            out.push(Act::Pass);
            for c in &p.hand { if let Ok(t) = self.play_info(pid, c, true, false) { expand(&mut out, true, c, t); } }
            return out;
        }
        out.push(Act::End);
        for c in &p.hand { if let Ok(t) = self.play_info(pid, c, false, false) { expand(&mut out, false, c, t); } }
        for m in self.mons(pid) {
            if !self.attack_ok(m) { continue; }
            for &t in self.attack_targets(m).iter() { out.push(Act::Attack { uid: m.uid, target: t }); }
        }
        out
    }

    // ---------------------------------------------------------------- actions

    pub fn apply(&mut self, a: &Act) -> bool {
        if self.over { return false; }
        if self.mulligan.is_some() && !matches!(a, Act::Mulligan(_)) { return false; }
        let ok = match a {
            Act::Mulligan(uids) => self.do_mulligan(uids),
            Act::Play { uid, target, boost } => self.do_play(*uid, *target, *boost, false),
            Act::Respond { uid, target, boost } => self.do_play(*uid, *target, *boost, true),
            Act::Attack { uid, target } => self.do_attack(*uid, *target),
            Act::Pass => { if self.pending.is_none() { false } else { self.resolve_pending(); true } }
            Act::End => self.do_end_turn(),
        };
        if ok { self.cleanup(); }
        ok
    }

    fn do_mulligan(&mut self, uids: &[u32]) -> bool {
        let Some(m) = self.mulligan else { return false };
        let pid = self.decision_player();
        if pid > 1 || !m[pid as usize] { return false; }
        let pi = pid as usize;
        for (i, u) in uids.iter().enumerate() { if uids[..i].contains(u) { return false; } }
        for u in uids {
            match self.p[pi].hand.iter().find(|c| c.uid == *u) { None => return false, Some(c) if def(c.id).leader => return false, _ => {} }
        }
        let mut back = Hand::new();
        for i in 0..self.p[pi].hand.len() {
            if !uids.contains(&self.p[pi].hand[i].uid) || self.p[pi].deck.is_empty() { continue; }
            back.push(self.p[pi].hand[i].strip());
            let fresh = self.p[pi].deck.pop().unwrap().strip();
            self.p[pi].hand[i] = fresh;
        }
        for &c in back.iter() { let at = rand_int(&mut self.rng, self.p[pi].deck.len() + 1); self.p[pi].deck.insert(at, c); }
        let mut m = m;
        m[pi] = false;
        self.mulligan = if m[0] || m[1] { Some(m) } else { None };
        true
    }

    fn do_play(&mut self, uid: u32, target: Option<Ref>, boost: bool, as_response: bool) -> bool {
        let pid = self.decision_player();
        if pid > 1 { return false; }
        let pi = pid as usize;
        let Some(hi) = self.p[pi].hand.iter().position(|c| c.uid == uid) else { return false };
        let card = self.p[pi].hand[hi].clone();
        let Ok(targets) = self.play_info(pid, &card, as_response, false) else { return false };
        if let Some(ts) = &targets { if !ts.is_empty() && !target.is_some_and(|t| ts.contains(&t)) { return false; } }
        if boost && !self.can_boost(pid, &card) { return false; }
        let cd = def(card.id);
        let cost = self.effective_cost(&card);
        self.p[pi].bw -= cost;
        self.p[pi].hand.remove(hi);
        if self.record { self.events.push(Ev::Play { pid, id: card.id }); }
        let k = &d().k;
        if !cd.spell {
            let m = self.summon(pid, &card, true).expect("play_info checked the board has room");
            let src = Src::Board(self.find(m).unwrap().clone());
            self.resolve_effects(&src, Trig::Play, target, boost);
            if self.src_mon(&src).is_some_and(|m| has_kw(m, k.populate)) { self.summon_token(pid, d().citizen); }
            if self.src_mon(&src).is_some_and(|m| has_kw(m, k.judge_call)) {
                let pool: Uids = self.mons(opp(pid)).filter(|e| alive(e) && !e.silenced).map(|e| e.uid).collect();
                if let Some(v) = self.pick(&pool) { self.silence(v); }
            }
            if self.src_mon(&src).is_some_and(|m| has_kw(m, k.copy)) {
                let copy = self.new_card(card.id, pid);
                let len = self.p[pi].deck.len();
                let at = len - rand_int(&mut self.rng, 3.min(len + 1));
                self.p[pi].deck.insert(at, copy);
            }
        } else if self.p[pi].objection {
            self.p[pi].objection = false;
            self.p[pi].grave.push(card.strip());
        } else {
            self.resolve_effects(&Src::Card(card.clone()), Trig::Play, target, boost);
            self.p[pi].grave.push(card.strip());
        }
        if !as_response { self.p[pi].played_now += 1; }
        if let Some(o) = &self.p[pi].objective {
            if d().objectives[o.id as usize].measure == Measure::Foundation && cost == o.progress + 1 { self.advance_objective(pid, 1); }
        }
        if as_response { self.resolve_pending(); }
        true
    }

    fn pick(&mut self, list: &[u32]) -> Option<u32> { if list.is_empty() { None } else { Some(list[rand_int(&mut self.rng, list.len())]) } }

    fn do_attack(&mut self, uid: u32, target: Ref) -> bool {
        let Some(m) = self.find(uid) else { return false };
        if m.owner != self.active || !self.attack_ok(m) || !self.attack_targets(m).contains(&target) { return false; }
        let responder = opp(m.owner);
        let can_respond = self.p[responder as usize].hand.iter().any(|c| def(c.id).quick && self.play_info(responder, c, true, true).is_ok());
        if can_respond {
            self.pending = Some(Pending { attacker: uid, target, responder });
            return true;
        }
        self.resolve_attack(uid, target);
        true
    }

    fn resolve_pending(&mut self) {
        let Pending { attacker, target, .. } = self.pending.take().unwrap();
        self.cleanup();
        if self.over { return; }
        let k = &d().k;
        let fizzle = |s: &mut State| { if let Some(m) = s.find_mut(attacker) { m.attacks += 1; } };
        let Some(m) = self.find(attacker) else { return fizzle(self) };
        if !alive(m) || self.turn <= m.supp { return fizzle(self); }
        let dj = has_kw(m, k.double_jump);
        match target {
            Ref::P(pid) => if self.has_guard(pid) && !dj { return fizzle(self); },
            Ref::M(t) => match self.find(t) {
                Some(dm) if alive(dm) && !has_kw(dm, k.stealth) => {}
                _ => return fizzle(self),
            },
        }
        self.resolve_attack(attacker, target);
    }

    fn resolve_attack(&mut self, au: u32, target: Ref) {
        let k = &d().k;
        let att = self.find_mut(au).unwrap();
        remove_kw(att, k.stealth);
        let owner = att.owner;
        let oi = owner as usize;
        if let Ref::P(face) = target {
            let dmg = self.get_attack(self.find(au).unwrap());
            self.find_mut(au).unwrap().attacks += 1;
            self.p[oi].attacks_now += 1;
            self.damage_player(face, dmg);
            if dmg > 0 {
                self.objective_on(owner, On::Face, 1);
                let turn = self.turn;
                let hit = match self.p[oi].objective.as_mut() { Some(o) if o.last_hit != Some(turn) => { o.last_hit = Some(turn); true } _ => false };
                if hit { self.objective_on(owner, On::FaceTurn, 1); }
            }
            self.after_attack(au, false);
            return;
        }
        let Ref::M(du) = target else { unreachable!() };
        if has_kw(self.find(au).unwrap(), k.fear) { self.find_mut(du).unwrap().temp_atk -= 1; }
        let a_atk = self.get_attack(self.find(au).unwrap());
        let d_atk = self.get_attack(self.find(du).unwrap());
        self.find_mut(au).unwrap().attacks += 1;
        self.p[oi].attacks_now += 1;
        let (att, dm) = (self.find(au).unwrap(), self.find(du).unwrap());
        if has_kw(att, k.headshot) && damaged(dm) {
            let mh = max_health(dm);
            self.find_mut(du).unwrap().damage = mh;
        } else {
            let a_first = has_kw(att, k.first_strike);
            let d_first = has_kw(dm, k.first_strike) || has_kw(dm, k.counter);
            if a_first && !d_first {
                self.damage_monster_from(Some(au), du, a_atk);
                if self.find(du).is_some_and(alive) { self.damage_monster_from(Some(du), au, d_atk); }
            } else if d_first && !a_first {
                self.damage_monster_from(Some(du), au, d_atk);
                if self.find(au).is_some_and(alive) { self.damage_monster_from(Some(au), du, a_atk); }
            } else {
                self.damage_monster_from(Some(au), du, a_atk);
                self.damage_monster_from(Some(du), au, d_atk);
            }
        }
        let killed = !survives(self.find(du).unwrap());
        self.after_attack(au, killed);
    }

    fn after_attack(&mut self, au: u32, killed: bool) {
        let k = &d().k;
        let owner = self.find(au).unwrap().owner;
        if killed { self.objective_on(owner, On::Kill, 1); }
        let att = self.find(au).unwrap();
        if !survives(att) { return; }
        let (devour, overtake, xp) = (has_kw(att, k.devour), has_kw(att, k.overtake), has_kw(att, k.xp));
        if killed && devour { let m = self.find_mut(au).unwrap(); m.perm_atk += 1; m.perm_hp += 1; }
        if overtake { self.gain_nitro(owner, 1); }
        if xp { self.gain_xp(au, 1); }
    }

    fn do_end_turn(&mut self) -> bool {
        if self.pending.is_some() { return false; }
        let dd = d();
        let ap = self.active;
        self.run_triggers(ap, Trig::TurnEnd);
        self.drone_fire(ap);
        self.cleanup();
        if self.over { return true; }
        for p in self.p.iter_mut() {
            for m in p.board.iter_mut().flatten() { m.temp_atk = 0; m.tkw.clear(); m.attacks = 0; }
        }
        self.active = opp(ap);
        self.turn += 1;
        if self.rule.is_some_and(|r| self.turn > r.until) { self.end_rule(); }
        for p in self.p.iter_mut() { p.played_now = 0; p.attacks_now = 0; }
        let np = self.active;
        let ni = np as usize;
        self.p[ni].max_bw = dd.max_bw.min(self.p[ni].max_bw + 1);
        let generators = self.mons(np).filter(|m| has_kw(m, dd.k.generate)).count() as i32;
        self.p[ni].bw = self.p[ni].max_bw + generators;
        if self.turn > dd.turn_limit {
            self.over = true;
            self.winner = Winner::Draw;
            return true;
        }
        self.draw(np, 1, false);
        if matches!(self.rule, Some(Rule { id: RuleId::DraftNight, .. })) { self.draw(np, 1, true); }
        if matches!(self.rule, Some(Rule { id: RuleId::BalancePatch, .. })) { self.balance_patch(); }
        self.run_triggers(np, Trig::TurnStart);
        if let Some(o) = &self.p[ni].objective {
            let od = &dd.objectives[o.id as usize];
            if od.measure == Measure::Held && self.mons(np).filter(|m| alive(m)).count() as i32 >= od.hold { self.advance_objective(np, 1); }
        }
        self.objective_on(np, On::TurnStart, 1);
        true
    }

    // ---------------------------------------------------------------- zones

    fn summon(&mut self, pid: u8, c: &HCard, played: bool) -> Option<u32> {
        if !self.can_summon(pid) { return None; }
        let pi = pid as usize;
        let slot = self.p[pi].board.iter().position(|x| x.is_none()).unwrap();
        let cd = def(c.id);
        let mut m = Mon {
            uid: c.uid, id: c.id, owner: pid, damage: 0, perm_atk: 0, perm_hp: 0, temp_atk: 0, kw: KwList::from(&cd.keywords), tkw: KwList::new(), silenced: false, xp: 0,
            summoned: self.turn, played: if played { self.turn } else { -1 }, attacks: 0, supp: 0, token: cd.token, ruled: None,
            base_atk: c.atk, base_hp: None,
        };
        if let Some(k) = self.rule.and_then(|r| r.keyword) { errata_on(&mut m, k); }
        let uid = m.uid;
        self.p[pi].board[slot] = Some(m);
        if c.id == d().citizen { self.objective_on(pid, On::Citizen, 1); }
        if cd.keywords.contains(&d().k.district) { self.objective_on(pid, On::District, 1); }
        Some(uid)
    }

    fn summon_token(&mut self, pid: u8, token: Cid) -> Option<u32> {
        let c = self.new_card(token, pid);
        let m = self.summon(pid, &c, false);
        if m.is_none() && token == d().citizen { self.objective_on(pid, On::Citizen, 1); }
        if m.is_none() && def(token).keywords.contains(&d().k.district) { self.objective_on(pid, On::District, 1); }
        m
    }

    fn take_from_board(&mut self, uid: u32) -> Option<Mon> {
        for p in self.p.iter_mut() { for slot in p.board.iter_mut() { if slot.as_ref().is_some_and(|m| m.uid == uid) { return slot.take(); } } }
        None
    }

    fn add_to_hand(&mut self, pid: u8, c: &HCard) -> bool {
        let pi = pid as usize;
        if self.p[pi].hand.len() >= self.hand_limit() { self.p[pi].grave.push(c.strip()); return false; }
        self.p[pi].hand.push(c.strip());
        true
    }

    pub fn draw(&mut self, pid: u8, n: usize, triggers: bool) {
        let pi = pid as usize;
        for _ in 0..n {
            if self.over { return; }
            let Some(card) = self.p[pi].deck.pop() else {
                self.p[pi].fatigue += 1;
                let f = self.p[pi].fatigue;
                self.damage_player(pid, f);
                continue;
            };
            let kept = self.add_to_hand(pid, &card);
            if kept && self.record { self.events.push(Ev::Draw { pid, id: card.id }); }
            if triggers { self.on_draw(pid); }
        }
    }

    fn on_draw(&mut self, pid: u8) {
        let k = &d().k;
        for uid in self.mon_uids(pid).iter().copied() {
            let Some(m) = self.find_mut(uid) else { continue };
            if !alive(m) { continue; }
            if has_kw(m, k.topdeck) { m.perm_atk += 1; m.perm_hp += 1; }
            let src = Src::Board(m.clone());
            self.resolve_effects(&src, Trig::Draw, None, false);
        }
    }

    // ---------------------------------------------------------------- damage & death

    // `from`: the monster dealing it, if any (its Suppression suppresses the target).
    fn damage_monster_from(&mut self, from: Option<u32>, uid: u32, amount: i32) {
        let supp = from.and_then(|f| self.find(f)).map(|m| (m.owner, has_kw(m, d().k.suppression)));
        self.damage_monster(supp, uid, amount);
    }

    // `supp`: the source's owner and whether it has Suppression.
    fn damage_monster(&mut self, supp: Option<(u8, bool)>, uid: u32, mut amount: i32) {
        let k = &d().k;
        if amount <= 0 { return; }
        let Some(m) = self.find_mut(uid) else { return };
        if has_kw(m, k.powered_up) { remove_kw(m, k.powered_up); return; }
        if has_kw(m, k.fortify) { amount -= 1; }
        if amount <= 0 { return; }
        m.damage += amount;
        let owner = m.owner;
        if let Some((src_owner, true)) = supp { if src_owner != owner { self.suppress(uid); } }
    }

    fn drone_fire(&mut self, pid: u8) {
        let k = &d().k;
        let turn = self.turn;
        let Some(drone) = self.mons(pid).find(|m| alive(m) && has_kw(m, k.drone) && m.summoned < turn).map(|m| (m.owner, has_kw(m, k.suppression))) else { return };
        let pool: Uids = self.mons(opp(pid)).filter(|m| alive(m)).map(|m| m.uid).collect();
        let Some(t) = self.pick(&pool) else { return };
        self.damage_monster(Some(drone), t, 1);
    }

    fn damage_player(&mut self, pid: u8, amount: i32) { if amount > 0 { self.p[pid as usize].hp -= amount; } }

    fn cleanup(&mut self) {
        let k = &d().k;
        for _ in 0..30 {
            let dead: Uids = self.mons(0).chain(self.mons(1)).filter(|m| !alive(m)).map(|m| m.uid).collect();
            if dead.is_empty() { break; }
            let mut died: ArrVec<Mon, 10> = ArrVec::new();
            for uid in dead.iter().copied() {
                let m = self.find_mut(uid).unwrap();
                if has_kw(m, k.checkpoint) {
                    remove_kw(m, k.checkpoint);
                    m.damage = max_health(m) - 1;
                    continue;
                }
                let m = self.take_from_board(uid).unwrap();
                if !m.token { self.p[m.owner as usize].grave.push(HCard { uid: m.uid, id: m.id, owner: m.owner, cost: None, atk: None }); }
                died.push(m);
            }
            for m in &died {
                if m.silenced { continue; }
                let src = Src::Detached(m.clone());
                self.resolve_effects(&src, Trig::Death, None, false);
                if has_kw(m, k.haunt) {
                    let pool: Uids = self.mons(opp(m.owner)).filter(|x| alive(x)).map(|x| x.uid).collect();
                    if let Some(v) = self.pick(&pool) { self.damage_monster(Some((m.owner, has_kw(m, k.suppression))), v, 2); }
                }
            }
            for m in &died {
                for ally in self.mon_uids(m.owner).iter().copied() {
                    let Some(a) = self.find(ally) else { continue };
                    if !alive(a) { continue; }
                    let src = Src::Board(a.clone());
                    self.resolve_effects(&src, Trig::AllyDeath, None, false);
                }
            }
        }
        self.check_winner();
    }

    fn check_winner(&mut self) {
        if self.over { return; }
        let dead: Ps = (0..2u8).filter(|&p| self.p[p as usize].hp <= 0).collect();
        if dead.is_empty() { return self.check_objectives(); }
        self.over = true;
        self.pending = None;
        self.winner = if dead.len() == 2 { Winner::Draw } else { Winner::P(opp(dead[0])) };
    }

    // ---------------------------------------------------------------- objectives

    pub fn objective_progress(&self, pid: u8) -> i32 {
        let p = &self.p[pid as usize];
        let Some(o) = &p.objective else { return 0 };
        match d().objectives[o.id as usize].measure {
            Measure::Level => self.mons(pid).filter(|m| alive(m)).map(|m| 1 + m.xp.div_euclid(d().level_xp)).max().unwrap_or(0).max(0),
            Measure::Hits => if self.active == pid { p.played_now + p.attacks_now } else { 0 },
            _ => o.progress,
        }
    }

    fn start_objective(&mut self, pid: u8, id: u8) {
        let p = &mut self.p[pid as usize];
        if p.objective.as_ref().is_some_and(|o| o.id == id) { return; }
        p.objective = Some(Obj { id, progress: 0, last_hit: None });
    }

    fn objective_on(&mut self, pid: u8, kind: On, n: i32) {
        let Some(o) = &self.p[pid as usize].objective else { return };
        let od = &d().objectives[o.id as usize];
        let per = match kind {
            On::Kill => od.on_kill, On::Face => od.on_face, On::Nitro => od.on_nitro, On::Citizen => od.on_citizen,
            On::District => od.on_district, On::TurnStart => od.on_turn_start, On::FaceTurn => od.on_face_turn,
        };
        if per == 0 { return; }
        if kind == On::TurnStart {
            if let Some(need) = od.needs { if !self.mons(pid).any(|m| m.id == need && alive(m) && !m.silenced) { return; } }
        }
        self.advance_objective(pid, per * n);
    }

    fn advance_objective(&mut self, pid: u8, n: i32) {
        if let Some(o) = &self.p[pid as usize].objective { let v = o.progress + n; self.set_objective(pid, v); }
    }

    fn set_objective(&mut self, pid: u8, progress: i32) {
        let o = self.p[pid as usize].objective.as_mut().unwrap();
        let goal = d().objectives[o.id as usize].goal;
        o.progress = progress.max(0).min(goal);
    }

    fn check_objectives(&mut self) {
        for pid in [self.active, opp(self.active)] {
            let Some(o) = &self.p[pid as usize].objective else { continue };
            let od = &d().objectives[o.id as usize];
            if let Some(need) = od.needs { if !self.mons(pid).any(|m| m.id == need && alive(m)) { self.set_objective(pid, 0); } }
            let o = self.p[pid as usize].objective.as_ref().unwrap();
            let live = matches!(od.measure, Measure::Level | Measure::Hits);
            let n = if live { self.objective_progress(pid) } else { o.progress };
            if n < od.goal { continue; }
            self.over = true;
            self.pending = None;
            self.winner = Winner::P(pid);
            self.ending = Some(o.id);
            return;
        }
    }

    // ---------------------------------------------------------------- effects

    fn run_triggers(&mut self, pid: u8, trig: Trig) {
        for uid in self.mon_uids(pid).iter().copied() {
            if self.over { return; }
            let Some(m) = self.find(uid) else { continue };
            if !alive(m) { continue; }
            let src = Src::Board(m.clone());
            self.resolve_effects(&src, trig, None, false);
        }
    }

    fn resolve_effects(&mut self, src: &Src, trig: Trig, chosen: Option<Ref>, boost: bool) {
        let cd = def(src.id());
        let owner = src.owner();
        for e in &cd.effects {
            if self.over { return; }
            if e.trig != trig { continue; }
            if trig != Trig::Play && self.src_mon(src).is_some_and(|m| m.silenced) { continue; }
            if !self.check_cond(owner, e.cond) { continue; }
            if e.nitro_cost > 0 {
                if trig == Trig::Play && !boost { continue; }
                let p = &mut self.p[owner as usize];
                if p.nitro < e.nitro_cost { continue; }
                p.nitro -= e.nitro_cost;
            }
            let (mons, players) = self.effect_targets(src, e, chosen);
            self.apply_effect(src, e, &mons, &players);
        }
    }

    fn effect_targets(&mut self, src: &Src, e: &Effect, chosen: Option<Ref>) -> (Uids, Ps) {
        let pid = src.owner();
        let friendly = |s: &State| s.mons(pid).filter(|m| alive(m)).map(|m| m.uid).collect::<Uids>();
        let enemies = |s: &State| s.mons(opp(pid)).filter(|m| alive(m)).map(|m| m.uid).collect::<Uids>();
        let both = |s: &State| { let mut v = friendly(s); v.extend_from(&enemies(s)); v };
        let none = (Uids::new(), Ps::new());
        match e.tg {
            Tg::None => none,
            Tg::SelfT => match src { Src::Board(m) if self.find(m.uid).is_some() => ([m.uid].into_iter().collect(), Ps::new()), _ => none },
            Tg::FriendlyPlayer => (Uids::new(), [pid].into_iter().collect()),
            Tg::EnemyPlayer => (Uids::new(), [opp(pid)].into_iter().collect()),
            Tg::RandomEnemyMonster => { let l = enemies(self); (self.pick(&l).into_iter().collect(), Ps::new()) }
            Tg::RandomOtherFriendlyMonster => { let l: Uids = friendly(self).iter().copied().filter(|&u| u != src.uid()).collect(); (self.pick(&l).into_iter().collect(), Ps::new()) }
            Tg::AllFriendlyMonsters => (friendly(self), Ps::new()),
            Tg::AllOtherFriendlyMonsters => (friendly(self).iter().copied().filter(|&u| u != src.uid()).collect(), Ps::new()),
            Tg::AllEnemyMonsters => (enemies(self), Ps::new()),
            Tg::AllMonsters => (both(self), Ps::new()),
            Tg::AllDamagedMonsters => (both(self).iter().copied().filter(|&u| damaged(self.find(u).unwrap())).collect(), Ps::new()),
            Tg::SmallEnemyAttackers => (enemies(self).iter().copied().filter(|&u| self.get_attack(self.find(u).unwrap()) <= 2).collect(), Ps::new()),
            Tg::LowCostNonDistricts => (both(self).iter().copied().filter(|&u| { let m = self.find(u).unwrap(); def(m.id).cost <= 2 && !has_kw(m, d().k.district) }).collect(), Ps::new()),
            Tg::HighAttackMonsters => (both(self).iter().copied().filter(|&u| self.get_attack(self.find(u).unwrap()) >= 4).collect(), Ps::new()),
            _ => match chosen {
                None => none,
                Some(Ref::P(p)) => (Uids::new(), [p].into_iter().collect()),
                Some(Ref::M(u)) => match self.find(u) {
                    Some(m) if alive(m) && !(e.cond == Cond::TargetMustBeDamaged && !damaged(m)) => ([u].into_iter().collect(), Ps::new()),
                    _ => none,
                },
            },
        }
    }

    fn apply_effect(&mut self, src: &Src, e: &Effect, mons: &[u32], players: &[u8]) {
        let dd = d();
        let k = &dd.k;
        let pid = src.owner();
        let pi = pid as usize;
        let n = e.amount;
        let supp = self.src_mon(src).map(|m| (m.owner, has_kw(m, k.suppression)));
        match e.ty {
            Fx::Draw => self.draw(pid, n.max(0) as usize, true),
            Fx::DealDamage => {
                for &u in mons { self.damage_monster(supp, u, n); }
                for &t in players { self.damage_player(t, n); }
            }
            Fx::Buff | Fx::Equip => for &u in mons {
                let Some(m) = self.find_mut(u) else { continue };
                m.perm_atk += e.attack.unwrap_or(n);
                m.perm_hp += e.health.unwrap_or(n);
                if let Some(kw) = e.keyword { add_kw(m, kw); self.errata_kw(u); }
            },
            Fx::BuffAttackThisTurn => for &u in mons { if let Some(m) = self.find_mut(u) { m.temp_atk += n; } },
            Fx::DebuffAttack => for &u in mons { if let Some(m) = self.find_mut(u) { m.temp_atk -= n; } },
            Fx::Heal => {
                for &t in players { let p = &mut self.p[t as usize]; p.hp = dd.start_hp.min(p.hp + n); }
                for &u in mons { if let Some(m) = self.find_mut(u) { m.damage = if n != 0 { (m.damage - n).max(0) } else { 0 }; } }
            }
            Fx::Destroy => for &u in mons { if let Some(m) = self.find_mut(u) { m.damage = m.damage.max(max_health(m)); } },
            Fx::Silence => for &u in mons { self.silence(u); },
            Fx::Suppress => for &u in mons { self.suppress(u); },
            Fx::Bounce => for &u in mons {
                let Some(m) = self.take_from_board(u) else { continue };
                if !m.token { let c = HCard { uid: m.uid, id: m.id, owner: m.owner, cost: None, atk: None }; self.add_to_hand(m.owner, &c); }
            },
            Fx::GrantKeyword => for &u in mons {
                let kw = e.keyword.unwrap();
                if let Some(m) = self.find_mut(u) { add_kw(m, kw); }
                self.errata_kw(u);
            },
            Fx::GrantKeywordThisTurn => {
                let kw = e.keyword.unwrap();
                if self.rule.is_some_and(|r| r.keyword == Some(kw)) { return; }
                for &u in mons { if let Some(m) = self.find_mut(u) { if !m.tkw.contains(&kw) { m.tkw.push(kw); } } }
            }
            Fx::StartObjective => self.start_objective(pid, e.objective.unwrap()),
            Fx::Advance => if self.p[pi].objective.as_ref().is_some_and(|o| Some(o.id) == e.objective) { self.advance_objective(pid, n); },
            Fx::RemoveKeyword => for &u in mons { if let Some(m) = self.find_mut(u) { remove_kw(m, e.keyword.unwrap()); } },
            Fx::SummonToken => for _ in 0..n.max(1) { self.summon_token(pid, e.token.unwrap()); },
            Fx::Revive => {
                if !self.can_summon(pid) { return; }
                let Some(ix) = self.p[pi].grave.iter().rposition(|c| !def(c.id).spell) else { return };
                let c = self.p[pi].grave.remove(ix);
                self.summon(pid, &c, false);
            }
            Fx::ReturnFromGraveyardToHand => if let Some(c) = self.p[pi].grave.pop() { self.add_to_hand(pid, &c); },
            Fx::Respawn => {
                let uid = src.uid();
                let Some(at) = self.p[pi].grave.iter().position(|c| c.uid == uid) else { return };
                let c = self.p[pi].grave.remove(at);
                self.add_to_hand(pid, &c);
            }
            Fx::AddCard => {
                let id = e.card.unwrap();
                let c = self.new_card(id, pid);
                if !self.add_to_hand(pid, &c) { return; }
                if n != 0 { self.p[pi].hand.last_mut().unwrap().cost = Some((def(id).cost - n).max(0)); }
            }
            Fx::DiscardRandom => for &t in players {
                let ti = t as usize;
                let mut i = 0;
                while i < n.max(1) && !self.p[ti].hand.is_empty() {
                    let at = rand_int(&mut self.rng, self.p[ti].hand.len());
                    let c = self.p[ti].hand.remove(at);
                    self.p[ti].grave.push(c); // as JS: pushed as it was in hand
                    i += 1;
                }
            },
            Fx::RevealHand => {}
            Fx::GainNitro => self.gain_nitro(pid, n),
            Fx::GainXP => for &u in mons { if self.find(u).is_some() { self.gain_xp(u, n); } },
            Fx::Generate => self.p[pi].bw += n,
            Fx::GainMaxBandwidth => self.p[pi].max_bw = dd.max_bw.min(self.p[pi].max_bw + n),
            Fx::ShuffleGraveyardIntoDeck => {
                let g = self.p[pi].grave.clone();
                self.p[pi].grave.clear();
                self.p[pi].deck.extend_from_slice(&g);
                let len = self.p[pi].deck.len();
                for i in (1..len).rev() { let j = rand_int(&mut self.rng, i + 1); self.p[pi].deck.swap(i, j); }
            }
            Fx::CopyBestHandCard => for _ in 0..n.max(1) {
                let top = self.p[pi].hand.iter().map(|c| def(c.id).cost).max();
                let pool: ArrVec<Cid, HAND_CAP> = match top { Some(t) => self.p[pi].hand.iter().filter(|c| def(c.id).cost == t).map(|c| c.id).collect(), None => ArrVec::new() };
                if pool.is_empty() { continue; }
                let id = pool[rand_int(&mut self.rng, pool.len())];
                let c = self.new_card(id, pid);
                self.add_to_hand(pid, &c);
            },
            Fx::SwapStats => for &u in mons {
                let Some(m) = self.find_mut(u) else { continue };
                let (atk, hp) = (standing_attack(m), health(m));
                m.base_atk = Some(hp);
                m.base_hp = Some(atk);
                m.perm_atk = 0;
        m.perm_hp = 0;
        m.temp_atk = 0;
                m.damage = 0;
            },
            Fx::AltArt => for c in self.p[pi].hand.iter_mut() {
                let cd = def(c.id);
                if cd.spell { continue; }
                let (cost, atk) = (printed_cost(c), hand_attack(c));
                c.cost = Some(atk);
                c.atk = Some(cost);
                if atk == cd.cost && cost == cd.atk { c.cost = None; c.atk = None; }
            },
            Fx::SetRule => self.set_rule(pid, e.rule.unwrap()),
            Fx::ExileGraveyards => for p in self.p.iter_mut() { p.grave.clear(); },
            Fx::Typo => for &t in players {
                for c in self.p[t as usize].hand.iter_mut() { if !def(c.id).spell { c.cost = Some(printed_cost(c) + 1); } }
            },
            Fx::ReprintErrata => for &u in mons {
                let Some(m) = self.find(u) else { continue };
                let id = m.id;
                let c = self.new_card(id, pid);
                let Some(cu) = self.summon(pid, &c, false) else { break };
                let cm = self.find_mut(cu).unwrap();
                cm.token = true;
                cm.base_atk = Some(def(id).hp);
                cm.base_hp = Some(def(id).atk);
            },
            Fx::Objection => for &t in players { self.p[t as usize].objection = true; },
        }
    }

    fn silence(&mut self, uid: u32) {
        let Some(m) = self.find_mut(uid) else { return };
        m.kw.clear();
        m.tkw.clear();
        m.perm_atk = 0;
        m.perm_hp = 0;
        m.temp_atk = 0;
        m.xp = 0;
        m.ruled = None;
        m.silenced = true;
        m.damage = m.damage.min(max_health(m) - 1);
    }

    fn suppress(&mut self, uid: u32) {
        let (turn, active) = (self.turn, self.active);
        let Some(m) = self.find_mut(uid) else { return };
        m.supp = m.supp.max(turn + if active == m.owner { 2 } else { 1 });
    }

    fn gain_nitro(&mut self, pid: u8, n: i32) {
        let p = &mut self.p[pid as usize];
        p.nitro = (p.nitro + n).max(0);
        if n > 0 { self.objective_on(pid, On::Nitro, n); }
    }

    fn gain_xp(&mut self, uid: u32, n: i32) {
        let (lx, lb) = (d().level_xp, d().level_bonus);
        let m = self.find_mut(uid).unwrap();
        let before = m.xp.div_euclid(lx);
        m.xp += n;
        let after = m.xp.div_euclid(lx);
        for _ in before..after { m.perm_atk += lb; m.perm_hp += lb; }
    }
}

fn errata_on(m: &mut Mon, k: Kw) {
    if !(m.kw.contains(&k) || m.tkw.contains(&k)) { return; }
    if m.kw.contains(&k) { m.ruled = Some(k); }
    m.kw.retain(|&x| x != k);
    m.tkw.retain(|&x| x != k);
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum On { Kill, Face, Nitro, Citizen, District, TurnStart, FaceTurn }

// A monster's keywords, kept in order (Errata Week and the AI read them in order) and stored inline, so cloning a
// state for the AI's lookahead doesn't allocate for them. A monster never holds the same keyword twice, so the list
// never outgrows the number of keywords in the game (data.rs checks there are at most KW_CAP).
pub const KW_CAP: usize = 40;
#[derive(Clone, Copy)]
pub struct KwList { len: u8, a: [Kw; KW_CAP] }
impl KwList {
    pub fn new() -> Self { KwList { len: 0, a: [0; KW_CAP] } }
    pub fn from(list: &[Kw]) -> Self { let mut k = KwList::new(); for &x in list { k.push(x); } k }
    #[inline] pub fn as_slice(&self) -> &[Kw] { &self.a[..self.len as usize] }
    #[inline] pub fn contains(&self, k: &Kw) -> bool { self.as_slice().contains(k) }
    #[inline] pub fn push(&mut self, k: Kw) { self.a[self.len as usize] = k; self.len += 1; }
    pub fn clear(&mut self) { self.len = 0; }
    pub fn retain(&mut self, keep: impl Fn(&Kw) -> bool) {
        let mut n = 0;
        for i in 0..self.len as usize { if keep(&self.a[i]) { self.a[n] = self.a[i]; n += 1; } }
        self.len = n as u8;
    }
    pub fn iter(&self) -> std::slice::Iter<'_, Kw> { self.as_slice().iter() }
}
impl<'a> IntoIterator for &'a KwList { type Item = &'a Kw; type IntoIter = std::slice::Iter<'a, Kw>; fn into_iter(self) -> Self::IntoIter { self.iter() } }
impl std::fmt::Debug for KwList { fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { self.as_slice().fmt(f) } }
