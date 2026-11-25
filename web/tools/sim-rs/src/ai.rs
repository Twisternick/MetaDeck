// The greedy one-ply AI, ported line for line from src/engine/ai.js (normal difficulty: the only one the
// simulator plays). Floating-point sums follow the JS order so the same game picks the same moves.

use crate::data::*;
use crate::arr::ArrVec;
use crate::engine::*;

const MANA_USE_BONUS: f64 = 0.35;
const GOAL_VALUE: f64 = 24.0;

fn monster_value(s: &State, m: &Mon) -> f64 {
    let dd = d();
    let cd = def(m.id);
    let hp = health(m);
    if hp <= 0 { return 0.0; }
    let temp_atk = m.temp_atk;
    let atk = if has_kw(m, dd.k.structure) { 0 } else { (s.get_attack(m) - temp_atk).max(0) };
    let mut v = atk as f64 * 1.1 + hp as f64 * 0.9 + 0.5;
    for &k in m.kw.iter().chain(m.tkw.iter()) { v += dd.kw_value[k as usize]; }
    if !m.silenced {
        for e in &cd.effects {
            match e.trig {
                Trig::TurnStart | Trig::TurnEnd | Trig::Draw | Trig::AllyDeath => v += 2.5,
                Trig::Death => v += 1.5,
                Trig::Play => {}
            }
        }
    }
    v += m.xp as f64 * 0.6;
    if s.turn <= m.supp && m.owner != s.active { v -= atk as f64 * 0.4; }
    v
}

fn life_value(hp: i32) -> f64 { if hp <= 0 { -1000.0 } else { hp as f64 * 0.8 - (12 - hp).max(0) as f64 * 0.7 } }

fn goal_value(s: &State, pid: u8) -> f64 {
    let Some(o) = &s.p[pid as usize].objective else { return 0.0 };
    let frac = (goal_potential(s, pid) / d().objectives[o.id as usize].goal as f64).min(1.0);
    3.0 + GOAL_VALUE * frac.powf(1.2)
}

fn affordable(s: &State, hand: &[HCard], mut bw: i32) -> i32 {
    let mut costs: ArrVec<i32, HAND_CAP> = hand.iter().map(|c| s.effective_cost(c)).collect();
    costs.sort_unstable();
    let mut n = 0;
    for &c in costs.iter() { if c > bw { break; } bw -= c; n += 1; }
    n
}

fn goal_potential(s: &State, pid: u8) -> f64 {
    let dd = d();
    let p = &s.p[pid as usize];
    let o = p.objective.as_ref().unwrap();
    let od = &dd.objectives[o.id as usize];
    let n = s.objective_progress(pid) as f64;
    match od.id.as_str() {
        "SearchAndDestroy" => n + if s.mons(pid).any(|m| Some(m.id) == od.needs) { 0.5 } else { 0.0 },
        "MaxLevel" => s.mons(pid).map(|m| 1.0 + m.xp as f64 / dd.level_xp as f64).fold(0.0f64, f64::max),
        "WorldConquest" => n + 0.7 * (s.mons(pid).count() as f64 / od.hold as f64).min(1.0),
        "UltraCombo" => {
            let fighters: ArrVec<&Mon, MAX_BOARD> = s.mons(pid).filter(|m| !has_kw(m, dd.k.structure)).collect();
            let goal = od.goal as f64;
            if s.active == pid {
                let now = n + fighters.iter().filter(|m| s.attack_ok(m)).count() as f64 + affordable(s, &p.hand, p.bw) as f64;
                if now >= goal { return goal - 0.1; }
            }
            let next = fighters.len() as f64 + affordable(s, &p.hand, 10.min(p.max_bw + 1)) as f64 + 1.0;
            (goal - 1.0).min(next * 0.9)
        }
        "Solitaire" => {
            let room = p.board.iter().any(|x| x.is_none());
            let mut costs: ArrVec<i32, HAND_CAP> = ArrVec::new();
            for c in &p.hand {
                if room || def(c.id).spell { let cost = s.effective_cost(c); if !costs.contains(&cost) { costs.push(cost); } }
            }
            let ni = n as i32;
            let mut chain = 0;
            while costs.contains(&(ni + 1 + chain)) { chain += 1; }
            let later = costs.iter().filter(|&&c| c > ni + 1 + chain && c <= od.goal).count();
            n + chain as f64 * 0.5 + later as f64 * 0.15
        }
        _ => n,
    }
}

pub fn evaluate(s: &State, pid: u8) -> f64 {
    if s.over {
        return match s.winner { Winner::P(w) if w == pid => 1e6, Winner::Draw => -5e5, _ => -1e6 };
    }
    let dd = d();
    let me = &s.p[pid as usize];
    let them = &s.p[1 - pid as usize];
    let w = &dd.weights[me.style];
    let mut sc = life_value(me.hp) * w.my_life - life_value(them.hp) * w.their_life;
    for m in s.mons(pid) { sc += monster_value(s, m) * w.my_board; }
    for m in s.mons(1 - pid) { sc -= monster_value(s, m) * w.their_board; }
    sc += me.hand.len().min(9) as f64 * w.my_hand - them.hand.len().min(9) as f64 * w.their_hand;
    sc += (me.max_bw - them.max_bw) as f64 * w.bw;
    sc += me.nitro.min(5) as f64 * 0.6;
    let threat: i32 = s.mons(1 - pid).map(|m| if has_kw(m, dd.k.structure) { 0 } else { s.get_attack(m) }).sum();
    if threat >= me.hp { sc -= w.lethal; }
    sc += goal_value(s, pid) * w.my_goal - goal_value(s, 1 - pid) * w.their_goal;
    sc + rules_value(s, pid)
}

fn rules_value(s: &State, pid: u8) -> f64 {
    let dd = d();
    let (me, them) = (&s.p[pid as usize], &s.p[1 - pid as usize]);
    let (mi, ti) = (pid, 1 - pid);
    let mut v = 0.0;
    let count = |p: u8| s.mons(p).count() as f64;
    let topdeckers = |p: u8| s.mons(p).filter(|m| has_kw(m, dd.k.topdeck)).count() as f64;
    let strongest = |p: u8| s.mons(p).map(|m| s.get_attack(m)).fold(0, i32::max) as f64;
    match s.rule.map(|r| r.id) {
        Some(RuleId::LimitedFormat) => v += 0.8 * (count(mi) - count(ti)),
        Some(RuleId::PauperFormat) => {
            v -= 0.8 * me.hand.iter().filter(|c| s.effective_cost(c) > dd.pauper_max).count() as f64;
            if them.max_bw > dd.pauper_max { v += 1.5; }
        }
        Some(RuleId::DraftNight) => v += 0.8 * (topdeckers(mi) - topdeckers(ti)),
        Some(RuleId::HandSize) => v += 0.3 * (me.hand.len() as f64 - them.hand.len() as f64).min(3.0).max(-3.0),
        Some(RuleId::BalancePatch) => v += 0.5 * (strongest(ti) - strongest(mi)).min(3.0).max(-3.0),
        _ => {}
    }
    if them.objection { v += 1.5; }
    if me.objection { v -= 1.5; }
    let rewritten = |p: &Player| p.hand.iter().fold(0.0, |acc, c| {
        let Some(cost) = c.cost else { return acc };
        let cd = def(c.id);
        acc + (cd.cost - cost) as f64 * 0.5 + (hand_attack(c) - cd.atk) as f64 * 0.3
    });
    v + rewritten(me) - rewritten(them)
}

// The AI's lookahead states, one per depth (a move, then a follow-up attack, then the opponent passing on it),
// reused for every move it weighs so the lookahead never allocates. JS makes a fresh clone each time (simulate);
// the states played out are the same.
#[derive(Default)]
pub struct Scratch { d0: Option<State>, d1: Option<State>, d2: Option<State> }

// simulate(): the state after `a`, in `slot`; false if `a` isn't legal there.
fn simulate(slot: &mut Option<State>, s: &State, a: &Act) -> bool {
    match slot {
        Some(dst) => s.clone_sim_into(dst),
        None => *slot = Some(s.clone_sim()),
    }
    slot.as_mut().unwrap().apply(a)
}

fn best_follow_up_attack(s: &State, pid: u8, d1: &mut Option<State>, d2: &mut Option<State>) -> f64 {
    let mut best = f64::NEG_INFINITY;
    for &(uid, target) in s.legal_attacks().iter() {
        if simulate(d1, s, &Act::Attack { uid, target }) { best = best.max(score_after(d1.as_ref().unwrap(), pid, d2)); }
    }
    best
}

fn score_after(s: &State, pid: u8, spare: &mut Option<State>) -> f64 {
    if let Some(p) = s.pending {
        if p.responder != pid && simulate(spare, s, &Act::Pass) { return evaluate(spare.as_ref().unwrap(), pid); }
    }
    evaluate(s, pid)
}

pub fn choose_action(s: &State, sc: &mut Scratch) -> Option<Act> {
    let pid = s.decision_player();
    if s.mulligan.is_some() { return Some(Act::Mulligan(choose_mulligan(s, pid))); }
    let actions = s.legal_actions();
    if actions.is_empty() { return None; }
    let Scratch { d0, d1, d2 } = sc;
    if s.pending.is_some() {
        let baseline = if simulate(d0, s, &Act::Pass) { evaluate(d0.as_ref().unwrap(), pid) } else { f64::NEG_INFINITY };
        let mut best = Act::Pass;
        let mut best_score = baseline + 1.5;
        for a in actions {
            if !matches!(a, Act::Respond { .. }) { continue; }
            if !simulate(d0, s, &a) { continue; }
            let score = evaluate(d0.as_ref().unwrap(), pid);
            if score > best_score { best = a; best_score = score; }
        }
        return Some(best);
    }
    let baseline = evaluate(s, pid);
    let mut best = Act::End;
    let mut best_score = baseline + 0.05;
    for a in actions {
        if a == Act::End { continue; }
        if !simulate(d0, s, &a) { continue; }
        let next = d0.as_ref().unwrap();
        let mut score = score_after(next, pid, d1);
        if let Act::Play { uid, .. } = a {
            if let Some(card) = s.p[pid as usize].hand.iter().find(|c| c.uid == uid) {
                score += MANA_USE_BONUS * s.effective_cost(card) as f64;
                if def(card.id).spell { score = score.max(best_follow_up_attack(next, pid, d1, d2) - 0.5); }
            }
        }
        if score > best_score { best = a; best_score = score; }
    }
    Some(best)
}

pub fn choose_mulligan(s: &State, pid: u8) -> Vec<u32> {
    let hand = &s.p[pid as usize].hand;
    let keep_up_to = if s.p[pid as usize].style == d().aggro { 2 } else { 3 };
    let has_early = hand.iter().any(|c| s.effective_cost(c) < keep_up_to);
    let mut threes = 0;
    let mut out = vec![];
    for c in hand {
        let cd = def(c.id);
        if cd.leader || cd.starts_objective { continue; }
        let cost = s.effective_cost(c);
        if cost < keep_up_to { continue; }
        if cost == keep_up_to {
            let first = threes == 0;
            if has_early || { threes += 1; first } { continue; }
        }
        out.push(c.uid);
    }
    out
}
