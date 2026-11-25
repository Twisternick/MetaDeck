// The game data, loaded once from data.json (written by tools/sim-data.mjs from the JS sources).

use crate::json::{parse, Json};
use std::collections::HashMap;
use std::sync::OnceLock;

pub type Cid = u16; // card index
pub type Kw = u8; // keyword index

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Fx {
    Draw, DealDamage, Buff, Equip, BuffAttackThisTurn, DebuffAttack, Heal, Destroy, Silence, Suppress, Bounce,
    GrantKeyword, GrantKeywordThisTurn, StartObjective, Advance, RemoveKeyword, SummonToken, Revive,
    ReturnFromGraveyardToHand, Respawn, AddCard, DiscardRandom, RevealHand, GainNitro, GainXP, Generate,
    GainMaxBandwidth, ShuffleGraveyardIntoDeck, CopyBestHandCard, SwapStats, AltArt, SetRule, ExileGraveyards,
    Typo, ReprintErrata, Objection,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Tg {
    None, SelfT, FriendlyPlayer, EnemyPlayer, RandomEnemyMonster, RandomOtherFriendlyMonster, AllFriendlyMonsters,
    AllOtherFriendlyMonsters, AllEnemyMonsters, AllMonsters, AllDamagedMonsters, SmallEnemyAttackers, LowCostNonDistricts,
    HighAttackMonsters, EnemyMonster, FriendlyMonster, OtherFriendlyMonster, AnyMonster, EnemyCharacter,
}
impl Tg {
    pub fn chosen(self) -> bool { matches!(self, Tg::EnemyMonster | Tg::FriendlyMonster | Tg::OtherFriendlyMonster | Tg::AnyMonster | Tg::EnemyCharacter) }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Trig { Play, Death, TurnStart, TurnEnd, Draw, AllyDeath }

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Cond {
    None, TargetMustBeDamaged, CardsPlayed1, CardsPlayed2, Attacked3, FriendlyAttackedThisTurn, ControlsDistrict,
    ControlsStructure, ControlsDrone, FriendlyBoardAtLeast3, HealthLessThanOpponent,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum RuleId { LimitedFormat, PauperFormat, ErrataWeek, DraftNight, BalancePatch, HandSize }

#[derive(Clone, Debug)]
pub struct Effect {
    pub ty: Fx, pub amount: i32, pub tg: Tg, pub trig: Trig, pub cond: Cond, pub keyword: Option<Kw>,
    pub attack: Option<i32>, pub health: Option<i32>, pub token: Option<Cid>, pub objective: Option<u8>,
    pub nitro_cost: i32, pub rule: Option<RuleId>, pub card: Option<Cid>,
}

#[derive(Clone, Debug)]
pub struct CardDef {
    pub id: String, pub spell: bool, pub cost: i32, pub atk: i32, pub hp: i32, pub quick: bool, pub token: bool,
    pub leader: bool, pub keywords: Vec<Kw>, pub effects: Vec<Effect>, pub starts_objective: bool,
    pub rule: Option<RuleId>, // the House Rule it sets, if any (Errata Week needs a keyword to hit)
    pub boost_cost: i32, pub chosen: Option<Tg>, pub must_be_damaged: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Measure { None, Level, Hits, Held, Foundation }

#[derive(Clone, Debug)]
pub struct Objective {
    pub id: String, pub goal: i32, pub hold: i32, pub needs: Option<Cid>, pub measure: Measure,
    pub on_kill: i32, pub on_face: i32, pub on_nitro: i32, pub on_citizen: i32, pub on_district: i32, pub on_turn_start: i32, pub on_face_turn: i32,
}

#[derive(Clone, Copy, Debug)]
pub struct Weights { pub my_life: f64, pub their_life: f64, pub my_board: f64, pub their_board: f64, pub my_hand: f64, pub their_hand: f64, pub bw: f64, pub lethal: f64, pub my_goal: f64, pub their_goal: f64 }

pub struct Deck { pub key: String, pub arch: String, pub style: usize, pub cards: Vec<Cid> }

pub struct Scope { pub name: String, pub ids: Vec<String>, pub rows: Vec<String>, pub matchups: Vec<(String, String)> }

// The keywords the engine and AI ask about by name.
pub struct K {
    pub rush: Kw, pub guard: Kw, pub first_strike: Kw, pub counter: Kw, pub stealth: Kw, pub suppression: Kw, pub headshot: Kw,
    pub drone: Kw, pub fear: Kw, pub haunt: Kw, pub devour: Kw, pub double_jump: Kw, pub powered_up: Kw, pub checkpoint: Kw,
    pub xp: Kw, pub momentum: Kw, pub clutch: Kw, pub combo: Kw, pub structure: Kw, pub fortify: Kw, pub generate: Kw,
    pub district: Kw, pub tax: Kw, pub populate: Kw, pub topdeck: Kw, pub judge_call: Kw, pub copy: Kw, pub overtake: Kw,
    pub slipstream: Kw, pub inspire: Kw,
}

pub struct Data {
    pub generated: String,
    pub start_hp: i32, pub board_slots: usize, pub max_hand: usize, pub max_bw: i32, pub opening_hand: [usize; 2],
    pub turn_limit: i32, pub level_xp: i32, pub level_bonus: i32, pub rule_turns: i32, pub limited_board: usize,
    pub pauper_max: i32, pub rule_hand: usize,
    pub keywords: Vec<String>, pub on_play: Vec<bool>, pub k: K,
    pub cards: Vec<CardDef>, pub card_ix: HashMap<String, Cid>,
    pub objectives: Vec<Objective>,
    pub styles: Vec<String>, pub weights: Vec<Weights>, pub kw_value: Vec<f64>, pub midrange: usize, pub aggro: usize,
    pub decks: Vec<Deck>, pub deck_ix: HashMap<String, usize>,
    pub scopes: Vec<Scope>, pub starter_check: Vec<(String, String)>,
    pub citizen: Cid,
}

static DATA: OnceLock<Data> = OnceLock::new();
pub fn d() -> &'static Data { DATA.get().expect("data not loaded") }

pub fn load(path: &str) -> &'static Data {
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("Can't read {path}: {e}. Run `node tools/sim-data.mjs` first."));
    let j = parse(&text);
    DATA.get_or_init(|| build(&j))
}

fn build(j: &Json) -> Data {
    let c = j.at("constants");
    let keywords: Vec<String> = j.at("keywords").arr().iter().map(|k| k.str().to_string()).collect();
    assert!(keywords.len() <= crate::engine::KW_CAP, "more keywords than KwList holds: raise KW_CAP in engine.rs");
    let kw = |name: &str| -> Kw { keywords.iter().position(|k| k == name).unwrap_or_else(|| panic!("keyword {name}")) as Kw };
    let on_play_list: Vec<&str> = j.at("onPlayKeywords").arr().iter().map(|k| k.str()).collect();
    let on_play = keywords.iter().map(|k| on_play_list.contains(&k.as_str())).collect();
    let k = K {
        rush: kw("Rush"), guard: kw("Guard"), first_strike: kw("FirstStrike"), counter: kw("Counter"), stealth: kw("Stealth"),
        suppression: kw("Suppression"), headshot: kw("Headshot"), drone: kw("Drone"), fear: kw("Fear"), haunt: kw("Haunt"),
        devour: kw("Devour"), double_jump: kw("DoubleJump"), powered_up: kw("PoweredUp"), checkpoint: kw("Checkpoint"), xp: kw("XP"),
        momentum: kw("Momentum"), clutch: kw("Clutch"), combo: kw("Combo"), structure: kw("Structure"), fortify: kw("Fortify"),
        generate: kw("Generate"), district: kw("District"), tax: kw("Tax"), populate: kw("Populate"), topdeck: kw("Topdeck"),
        judge_call: kw("JudgeCall"), copy: kw("Copy"), overtake: kw("Overtake"), slipstream: kw("Slipstream"), inspire: kw("Inspire"),
    };

    let card_list = j.at("cards").arr();
    let card_ix: HashMap<String, Cid> = card_list.iter().enumerate().map(|(i, c)| (c.at("id").str().to_string(), i as Cid)).collect();
    let objective_ids: Vec<String> = j.at("objectives").obj().iter().map(|(k, _)| k.clone()).collect();
    let obj_ix = |id: &str| objective_ids.iter().position(|o| o == id).unwrap_or_else(|| panic!("objective {id}")) as u8;
    let rule = |id: &str| match id {
        "LimitedFormat" => RuleId::LimitedFormat, "PauperFormat" => RuleId::PauperFormat, "ErrataWeek" => RuleId::ErrataWeek,
        "DraftNight" => RuleId::DraftNight, "BalancePatch" => RuleId::BalancePatch, "HandSize" => RuleId::HandSize,
        other => panic!("rule {other}"),
    };
    let cards: Vec<CardDef> = card_list.iter().map(|c| {
        let effects: Vec<Effect> = c.at("effects").arr().iter().map(|e| Effect {
            ty: fx(e.at("type").str()), amount: e.at("amount").int(), tg: tg(e.at("targeting").str()), trig: trig(e.at("trigger").str()),
            cond: cond(e.opt_str("cond")), keyword: e.opt_str("keyword").map(kw), attack: e.get("attack").map(|x| x.int()),
            health: e.get("health").map(|x| x.int()), token: e.opt_str("token").map(|t| card_ix[t]),
            objective: e.opt_str("objective").map(obj_ix), nitro_cost: e.at("nitroCost").int(), rule: e.opt_str("rule").map(rule),
            card: e.opt_str("card").map(|t| card_ix[t]),
        }).collect();
        let play_chosen: Vec<&Effect> = effects.iter().filter(|e| e.trig == Trig::Play && e.tg.chosen()).collect();
        CardDef {
            id: c.at("id").str().to_string(), spell: c.at("type").str() == "Spell", cost: c.at("cost").int(), atk: c.at("atk").int(),
            hp: c.at("hp").int(), quick: c.at("quick").bool(), token: c.at("token").bool(), leader: c.at("leader").bool(),
            keywords: c.at("keywords").arr().iter().map(|k| kw(k.str())).collect(),
            starts_objective: effects.iter().any(|e| e.ty == Fx::StartObjective),
            rule: effects.iter().find(|e| e.ty == Fx::SetRule).and_then(|e| e.rule),
            boost_cost: effects.iter().filter(|e| e.trig == Trig::Play && e.nitro_cost > 0).map(|e| e.nitro_cost).sum(),
            chosen: play_chosen.first().map(|e| e.tg),
            must_be_damaged: play_chosen.iter().any(|e| e.cond == Cond::TargetMustBeDamaged),
            effects,
        }
    }).collect();

    let objectives = j.at("objectives").obj().iter().map(|(id, o)| {
        let on = o.at("on");
        let per = |k: &str| on.get(k).map(|x| x.int()).unwrap_or(0);
        Objective {
            id: id.clone(), goal: o.at("goal").int(), hold: o.at("hold").int(), needs: o.opt_str("needs").map(|t| card_ix[t]),
            measure: match o.opt_str("measure") { Some("level") => Measure::Level, Some("hits") => Measure::Hits, Some("held") => Measure::Held, Some("foundation") => Measure::Foundation, _ => Measure::None },
            on_kill: per("kill"), on_face: per("face"), on_nitro: per("nitro"), on_citizen: per("citizen"), on_district: per("district"),
            on_turn_start: per("turnStart"), on_face_turn: per("faceTurn"),
        }
    }).collect();

    let ai = j.at("ai");
    let styles: Vec<String> = ai.at("styleWeights").obj().iter().map(|(k, _)| k.clone()).collect();
    let weights = ai.at("styleWeights").obj().iter().map(|(_, w)| Weights {
        my_life: w.at("myLife").num(), their_life: w.at("theirLife").num(), my_board: w.at("myBoard").num(), their_board: w.at("theirBoard").num(),
        my_hand: w.at("myHand").num(), their_hand: w.at("theirHand").num(), bw: w.at("bw").num(), lethal: w.at("lethal").num(),
        my_goal: w.at("myGoal").num(), their_goal: w.at("theirGoal").num(),
    }).collect();
    let mut kw_value = vec![0.0; keywords.len()];
    for (name, v) in ai.at("keywordValue").obj() { kw_value[kw(name) as usize] = v.num(); }
    let style_ix = |s: &str| styles.iter().position(|x| x == s);
    let midrange = style_ix("Midrange").expect("Midrange style");
    let aggro = style_ix("Aggro").expect("Aggro style");

    let decks: Vec<Deck> = j.at("decks").obj().iter().map(|(key, dk)| Deck {
        key: key.clone(), arch: dk.at("arch").str().to_string(), style: style_ix(dk.at("style").str()).unwrap_or(midrange),
        cards: dk.at("cards").arr().iter().map(|c| card_ix[c.str()]).collect(),
    }).collect();
    let deck_ix = decks.iter().enumerate().map(|(i, dk)| (dk.key.clone(), i)).collect();
    let pairs = |a: &Json| a.arr().iter().map(|m| (m.arr()[0].str().to_string(), m.arr()[1].str().to_string())).collect::<Vec<_>>();
    let strs = |a: &Json| a.arr().iter().map(|x| x.str().to_string()).collect::<Vec<_>>();
    let scopes = j.at("scopes").obj().iter().map(|(name, s)| Scope {
        name: name.clone(), ids: strs(s.at("ids")), rows: strs(s.at("rows")), matchups: pairs(s.at("matchups")),
    }).collect();
    let oh = c.at("OPENING_HAND").arr();
    assert!(c.at("BOARD_SLOTS").int() as usize == crate::engine::MAX_BOARD, "BOARD_SLOTS changed: update MAX_BOARD in engine.rs");
    assert!(c.at("MAX_HAND").int().max(c.at("RULE_HAND").int()) as usize <= crate::engine::HAND_CAP, "hand limit above HAND_CAP in engine.rs");

    Data {
        generated: j.at("generated").str().to_string(),
        start_hp: c.at("START_HP").int(), board_slots: c.at("BOARD_SLOTS").int() as usize, max_hand: c.at("MAX_HAND").int() as usize,
        max_bw: c.at("MAX_BANDWIDTH").int(), opening_hand: [oh[0].int() as usize, oh[1].int() as usize], turn_limit: c.at("TURN_LIMIT").int(),
        level_xp: c.at("LEVEL_UP_XP").int(), level_bonus: c.at("LEVEL_UP_BONUS").int(), rule_turns: c.at("RULE_TURNS").int(),
        limited_board: c.at("LIMITED_BOARD").int() as usize, pauper_max: c.at("PAUPER_MAX_COST").int(), rule_hand: c.at("RULE_HAND").int() as usize,
        citizen: card_ix["token_citizen"],
        keywords, on_play, k, cards, card_ix, objectives, styles, weights, kw_value, midrange, aggro, decks, deck_ix, scopes,
        starter_check: pairs(j.at("starterCheck")),
    }
}

fn fx(s: &str) -> Fx {
    use Fx::*;
    match s {
        "Draw" => Draw, "DealDamage" => DealDamage, "Buff" => Buff, "Equip" => Equip, "BuffAttackThisTurn" => BuffAttackThisTurn,
        "DebuffAttack" => DebuffAttack, "Heal" => Heal, "Destroy" => Destroy, "Silence" => Silence, "Suppress" => Suppress, "Bounce" => Bounce,
        "GrantKeyword" => GrantKeyword, "GrantKeywordThisTurn" => GrantKeywordThisTurn, "StartObjective" => StartObjective, "Advance" => Advance,
        "RemoveKeyword" => RemoveKeyword, "SummonToken" => SummonToken, "Revive" => Revive, "ReturnFromGraveyardToHand" => ReturnFromGraveyardToHand,
        "Respawn" => Respawn, "AddCard" => AddCard, "DiscardRandom" => DiscardRandom, "RevealHand" => RevealHand, "GainNitro" => GainNitro,
        "GainXP" => GainXP, "Generate" => Generate, "GainMaxBandwidth" => GainMaxBandwidth, "ShuffleGraveyardIntoDeck" => ShuffleGraveyardIntoDeck,
        "CopyBestHandCard" => CopyBestHandCard, "SwapStats" => SwapStats, "AltArt" => AltArt, "SetRule" => SetRule, "ExileGraveyards" => ExileGraveyards,
        "Typo" => Typo, "ReprintErrata" => ReprintErrata, "Objection" => Objection,
        other => panic!("Unknown effect type {other}: the Rust engine needs updating (tools/sim-rs/src/engine.rs)"),
    }
}

fn tg(s: &str) -> Tg {
    use Tg::*;
    match s {
        "None" => None, "Self" => SelfT, "FriendlyPlayer" => FriendlyPlayer, "EnemyPlayer" => EnemyPlayer, "RandomEnemyMonster" => RandomEnemyMonster,
        "RandomOtherFriendlyMonster" => RandomOtherFriendlyMonster, "AllFriendlyMonsters" => AllFriendlyMonsters,
        "AllOtherFriendlyMonsters" => AllOtherFriendlyMonsters, "AllEnemyMonsters" => AllEnemyMonsters, "AllMonsters" => AllMonsters,
        "AllDamagedMonsters" => AllDamagedMonsters, "SmallEnemyAttackers" => SmallEnemyAttackers, "LowCostNonDistricts" => LowCostNonDistricts,
        "HighAttackMonsters" => HighAttackMonsters, "EnemyMonster" => EnemyMonster, "FriendlyMonster" => FriendlyMonster,
        "OtherFriendlyMonster" => OtherFriendlyMonster, "AnyMonster" => AnyMonster, "EnemyCharacter" => EnemyCharacter,
        other => panic!("Unknown targeting {other}: the Rust engine needs updating"),
    }
}

fn trig(s: &str) -> Trig {
    match s {
        "play" => Trig::Play, "death" => Trig::Death, "turnStart" => Trig::TurnStart, "turnEnd" => Trig::TurnEnd, "draw" => Trig::Draw,
        "allyDeath" => Trig::AllyDeath, other => panic!("Unknown trigger {other}: the Rust engine needs updating"),
    }
}

fn cond(s: Option<&str>) -> Cond {
    match s {
        None | Some("None") => Cond::None, Some("TargetMustBeDamaged") => Cond::TargetMustBeDamaged, Some("CardsPlayed1") => Cond::CardsPlayed1,
        Some("CardsPlayed2") => Cond::CardsPlayed2, Some("Attacked3") => Cond::Attacked3, Some("FriendlyAttackedThisTurn") => Cond::FriendlyAttackedThisTurn,
        Some("ControlsDistrict") => Cond::ControlsDistrict, Some("ControlsStructure") => Cond::ControlsStructure, Some("ControlsDrone") => Cond::ControlsDrone,
        Some("FriendlyBoardAtLeast3") => Cond::FriendlyBoardAtLeast3, Some("HealthLessThanOpponent") => Cond::HealthLessThanOpponent,
        Some(other) => panic!("Unknown condition {other}: the Rust engine needs updating"),
    }
}
