// The match screen: a full-screen arena rendered from engine state. Cards are dragged from the
// hand onto the mat to play them; attacks and targeted spells use a targeting arrow.
// Offline the human is player 0 and player 1 is the AI (or both are AIs when spectating). Online the
// server runs the game: this screen sends the human's moves and animates the updates it gets back.

import { h, delay, rectOf, pt, viewW, viewH, uiZoom } from './dom.js';
import { renderCard, renderCardBack, renderMinion, glossaryFor, statusLines, backSkin, arenaFx } from './card-view.js';
import {
  motionOK, artSlot, heroArtUrls, cardArtUrls, impact, sparkle, dissolve, castFly, flyTo, dealFrom, lungeTransform,
  drawBeam, createArrow, showBanner, confetti, removeFx, keywordCallout, flashRing, hideTooltip,
  damageSplat, screenShake, hurtVignette, deckEmblem, cardBackUrls,
} from './fx.js';
import {
  createGame, applyAction, legalActions, decisionPlayer, playInfo, attackInfo, attackTargets,
  effectiveCost, findMonster, playerRef, defOf, hasKeyword, hasGuard, attackBonuses, canBoost, boostCost,
  printedCost, handAttack, canSummon, ruleTurnsLeft, isLeader,
} from '../engine/game.js';
import { chooseAction } from '../engine/ai.js';
import { getDeck, deckList, CARDS } from '../data/index.js';
import { BOARD_SLOTS, START_HP, KEYWORDS, RULES, TERMS, LIMITED_BOARD, OBJECTIVES } from '../engine/constants.js';
import { rulesLines } from '../engine/text.js';
import { kwName, kwIcon, ruleIcon, kwColor, kwKind, kwText, kwHint, richText, glossaryList } from './keywords.js';
import { sfx, music, playEvents } from './audio.js';
import { settingsButton } from './settings.js';
import { reportDialog } from './report.js';
import { founderBadge } from './founder.js';
import { trackerOn, mulliganAdvice, trackerDrawer, ageLabel } from './tracker.js';
import { objectivePlate, objectivePill, boardBadge, handRibbon } from './objective-view.js';

// The preset emotes for online matches (the server only relays these ids: server/lobby.mjs EMOTES).
const EMOTES = { hello: '👋 Hello!', wellplayed: '👏 Well played', thanks: '🙏 Thanks', oops: '😅 Oops', wow: '😮 Wow!', gg: '🤝 Good game' };
const EMOTE_MS = 2600;

const DRAG_THRESHOLD = 8;
const LONG_PRESS_MS = 380;

// Objective callouts and trackers are gold, like the goal they count toward.
const OBJECTIVE_GOLD = '#ffd35c';

// myCards / oppCards are deck lists (card ids); without one, that side plays its archetype's whole pool.
// online = { seat, state, clock, send(msg), subscribe(fn) } plays a server match instead: state is the
// server's view for our seat, and onRematch is unused (rematches go through the server).
// Returns { close } so the caller can tear the screen down (online, when the server restarts the match).
// cosmetics = { back, arena, frame, title, finishes: Map of card id -> 'premium' | 'holo' } dresses the human's side. onResult({ won, damage, moves })
// is called once when a match the human played ends; whatever it returns (the rewards) is shown on the
// game-over screen. `moves` is every action the human made, in order: with deal = { seed, firstPlayer }
// from the server (server/ai-match.mjs), the server replays them to check a vs-AI result.
// script (offline only) steers a scripted match such as the tutorial (src/ui/tutorial.js):
//   setup(state)            adjusts the new game before the first render
//   ai(state)               the AI's next action, or null to let the normal AI choose
//   allow(action, state)    null to allow one of the human's actions, or the reason it isn't allowed yet
//   after(state, view, api) runs after every render, to draw the coaching on top; api = { refresh }
//   difficulty              'easy' makes the AI take a weaker move now and then (src/engine/ai.js)
// shuffle: false keeps both decks in the order given (they're drawn from the end), for a stacked match.
// The match opens with the mulligan, except a server-dealt match whose deal doesn't ask for it (one dealt
// before it existed) and the tutorial (its deal leaves it out: the hands are stacked).
export function startMatch(root, { myDeck, oppDeck, myCards, oppCards, spectate = false, online = null, onExit, onRematch, cosmetics = null, onResult = null, deal = null, script = null, difficulty = 'normal', shuffle = true }) {
  const cos = { back: 'back:classic', arena: 'arena:standard', frame: 'frame:standard', title: null, finishes: new Map(), ...cosmetics };
  // Each side's card frame and title: ours from our cosmetics, an online opponent's from the server.
  const frameOf = pid => (pid === HUMAN ? cos.frame : online?.opponent?.frame) ?? 'frame:standard';
  const frameClass = pid => (frameOf(pid) === 'frame:standard' ? '' : `frame-${frameOf(pid).split(':')[1]}`);
  const titleOf = pid => (pid === HUMAN ? (spectate ? null : cos.title) : online?.opponent?.title ?? null);
  const HUMAN = online ? online.seat : 0;
  const OPP = 1 - HUMAN;
  const me = getDeck(online ? online.state.players[HUMAN].deckId : myDeck);
  const them = getDeck(online ? online.state.players[OPP].deckId : oppDeck);
  const state = online ? online.state : createGame({
    decks: [myCards ?? deckList(me.id), oppCards ?? deckList(them.id)],
    deckIds: [me.id, them.id],
    names: spectate ? [`${me.name} AI`, `${them.name} AI`] : ['You', `${them.name} AI`],
    firstPlayer: deal ? deal.firstPlayer : Math.random() < 0.5 ? 0 : 1,
    seed: deal?.seed,
    shuffle: shuffle ? null : () => {},
    mulligan: deal ? !!deal.mulligan : true,
  });
  if (!online) script?.setup?.(state);
  const moves = []; // the human's actions that the engine accepted, for the server's replay
  music('music-match');

  const ui = {
    mode: 'idle',          // idle | target | attack
    source: null,          // uid of the card being played / monster attacking
    asResponse: false,
    targets: [],
    busy: false,           // AI acting or animating
    toast: null,
    speed: spectate ? 750 : 600,
    seenBoard: new Set(),  // uids already on the board (new ones get a summon animation)
    seenHand: new Set(),   // uids already in a hand (new ones are dealt from the deck pile)
    handCount: [0, 0],     // for face-down hands, which have no uids
    history: [],           // last played cards, newest first
    logOpen: false,
    kwOpen: false,         // keyword reference drawer
    trackerOpen: false,    // deck tracker drawer (src/ui/tracker.js)
    oppPlayed: [],         // the opponent's cards played this match: [{ id, turn }]
    advice: null,          // mulligan advice per card id, once it has loaded
    lastTurnKey: null,
    celebrated: false,
    rewards: undefined,    // what onResult returned, once the match is over
    firstRender: true,
    drag: null,            // { kind: 'card' | 'minion', uid, el, x0, y0, moved }
    arrow: null,
    hoverTarget: null,
    inspect: null,
    zoom: null,            // long-press card zoom (touch)
    press: null,           // { x0, y0, timer } – a touch held on something zoomable
    reveal: null,          // { el, def } – opponent's card shown in the centre before it resolves
    pointer: { x: 0, y: 0 },
    quietUntil: 0,         // no hover popup until then (while callouts play)
    waiting: false,        // online: our move is sent and the server hasn't answered yet
    clock: null,           // online: { ends, total, response } for whoever has to move
    oppStatus: null,       // online: null | 'away' (disconnected, may come back) | 'left'
    awayUntil: null,       // online: when an 'away' opponent forfeits (local time)
    rematch: [],           // online: seats that asked for a rematch
    bubbles: [null, null], // online: { text, until } – an emote showing by each hero
    emoteOpen: false,      // online: the emote picker is open
    muted: false,          // online: the opponent's emotes are hidden
    armedLeave: false,     // online: the Leave button was clicked once and now asks to confirm
    // The opening-hand picker: stage choose -> sent (our swap is on its way, or the opponent is still
    // choosing) -> reveal (the replacements are dealt in) -> closed. picked: uids to swap.
    mull: {
      stage: spectate || !state.mulligan ? 'closed' : state.mulligan[HUMAN] ? 'choose' : 'sent',
      picked: new Set(), el: null, row: null, button: null, status: null, clock: null, oppCount: null,
    },
  };
  const aiControls = pid => !online && (spectate || pid === OPP);
  // Elements that can be inspected, mapped to what they show: el -> () => [def, inst]
  const zoomables = new WeakMap();
  const zoomable = (el, get) => { zoomables.set(el, get); return el; };

  root.replaceChildren();
  const view = h('div', { class: 'match' });
  root.append(view);

  let arrowFrame = 0;
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerup', onPointerUp);
  document.addEventListener('pointercancel', onPointerUp);
  view.addEventListener('pointerdown', onPressStart, true);
  view.addEventListener('pointerdown', onPointerDown);
  view.addEventListener('click', onClick);
  view.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('resize', onResize);
  const clockTicker = online ? setInterval(tickClock, 250) : null;
  // Online: server messages are handled one at a time, so the animations of consecutive moves queue up.
  let inbox = Promise.resolve();
  const unsubscribe = online ? online.subscribe(msg => {
    inbox = inbox.then(() => onServer(msg)).catch(err => console.error(err));
  }) : null;

  function onKey(e) {
    if (e.key === 'Escape') {
      if ((ui.logOpen || ui.kwOpen || ui.trackerOpen) && ui.mode === 'idle') { ui.logOpen = ui.kwOpen = ui.trackerOpen = false; render(); } else cancel();
    }
  }
  function onResize() {
    hideInspect(); // its position no longer matches (a rotated tablet or phone)
    fitHands();
    drawPendingBeam();
  }
  function teardown() {
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onPointerUp);
    window.removeEventListener('resize', onResize);
    unsubscribe?.();
    clearInterval(clockTicker);
    ui.exited = true;
    stopArrow();
    hideInspect();
    endPress();
    hideReveal();
    removeFx();
    ui.mull.el?.remove();
  }
  function exit() {
    teardown();
    onExit();
  }

  // ------------------------------------------------------------ actions

  function cancel() {
    stopArrow();
    if (ui.boostAsk) { ui.boostAsk = null; render(); return; }
    if (ui.mode === 'idle') return;
    ui.mode = 'idle';
    ui.source = null;
    ui.targets = [];
    ui.boost = false;
    render();
  }

  function toast(text, sound = 'error') {
    if (sound) sfx(sound);
    ui.toast = text;
    render();
    const mine = text;
    setTimeout(() => { if (ui.toast === mine && !ui.drag) { ui.toast = null; render(); } }, 2200);
  }

  const applyLocal = action => {
    const res = applyAction(state, action);
    return res.ok ? { ...res, events: state.events.splice(0) } : res;
  };

  // Resolve an action and animate it. `apply` changes the state: offline it runs the engine, online
  // it adopts the state the server sent.
  async function act(action, apply = applyLocal) {
    stopArrow();
    hideInspect();
    const before = snapshot();
    const actor = decisionPlayer(state);

    // What to animate, decided from the pre-action state.
    let lunge = null;
    if (action.type === 'attack') lunge = { src: action.uid, tgt: action.target };
    else if (action.type === 'pass' && state.pending && state.pending.attacker !== undefined) lunge = { src: state.pending.attacker, tgt: state.pending.target };
    let played = null;
    if (action.type === 'play' || action.type === 'respond') {
      const card = state.players[actor].hand.find(c => c.uid === action.uid);
      if (card) {
        const def = defOf(card);
        const from = before.rects.get(`u${card.uid}`) ?? (ui.reveal ? rectOf(ui.reveal.el) : null) ?? before.rects.get(actor === HUMAN ? 'handMine' : 'handTheirs');
        played = { def, uid: card.uid, deck: getDeck(state.players[actor].deckId), pid: actor, from, fontSize: before.fontSizes.get(`u${card.uid}`) ?? (ui.reveal ? '15px' : '9px'), target: action.target };
      }
    }
    hideReveal();

    const res = apply(action);
    ui.mode = 'idle';
    ui.source = null;
    ui.targets = [];
    if (!res.ok) { toast(res.reason); return false; }
    const events = res.events;
    playEvents(events, { humanPid: spectate ? null : HUMAN });
    if (events.some(e => e.type === 'keyword' || e.type === 'damage')) ui.quietUntil = Date.now() + 1400;
    for (const e of events) {
      if (e.type === 'mulligan' && e.pid === OPP) ui.mull.oppCount = e.count;
      if (e.type === 'play' && e.pid === OPP) ui.oppPlayed.push({ id: e.id, turn: state.turn });
      if (e.type === 'play' && CARDS[e.id]) {
        ui.history.unshift({ def: CARDS[e.id], pid: e.pid, key: `${state.turn}-${e.uid}` });
        ui.history.length = Math.min(ui.history.length, 7);
      }
    }

    // The attack resolved now (not parked as a pending attack awaiting a response): lunge first.
    const resolved = lunge && !(state.pending && state.pending.attacker === lunge.src);
    if (resolved && motionOK()) {
      const srcEl = elFor(lunge.src);
      const from = before.rects.get(keyFor(lunge.src));
      const to = before.rects.get(keyFor(lunge.tgt));
      if (srcEl && from && to) {
        srcEl.style.transition = 'transform .17s cubic-bezier(.5,0,1,1)';
        srcEl.style.transform = lungeTransform(from, to);
        srcEl.style.zIndex = '30';
        await delay(175);
      }
    }

    // A monster played from the hand flies to its slot; hide the slot until it lands.
    const summoned = played && played.def.type === 'Monster' ? events.find(e => e.type === 'summon') : null;
    render();

    if (resolved && motionOK()) {
      const from = before.rects.get(keyFor(lunge.src));
      const to = before.rects.get(keyFor(lunge.tgt));
      const el = elFor(lunge.src);
      if (el && from && to) {
        el.style.transition = 'none';
        el.style.transform = lungeTransform(from, to);
        el.style.zIndex = '30';
        void el.offsetWidth;
        el.style.transition = 'transform .5s cubic-bezier(.34,1.56,.64,1)';
        el.style.transform = '';
        setTimeout(() => { el.style.transition = ''; el.style.zIndex = ''; }, 520);
      }
    }
    if (played && motionOK() && played.from) {
      const ghost = renderCard(played.def, { classes: 'cast', ownerDeckId: played.deck.id, premium: isPremium(played.def, played.pid) });
      ghost.style.fontSize = played.fontSize;
      if (summoned) {
        const minionEl = elFor(summoned.uid);
        if (minionEl) {
          minionEl.style.animationDelay = '.3s';
          flyTo(ghost, played.from, rectOf(minionEl), { duration: 330, onDone: () => impact(rectOf(minionEl), played.deck.color, { sparks: 12, size: .9 }) });
        }
      } else if (played.def.type === 'Spell') {
        const targetRect = played.target !== undefined ? before.rects.get(keyFor(played.target)) : null;
        castFly(ghost, played.from, targetRect ?? before.rects.get('mat'), played.deck.color);
      }
    }
    animate(events, before);
    return true;
  }

  // Let the AI take every decision that is currently its to make.
  async function pump() {
    if (ui.busy) return;
    ui.busy = true;
    render();
    try {
      while (!state.over && !ui.exited && aiControls(decisionPlayer(state))) {
        await delay(state.mulligan ? 150 : ui.speed); // the AI's mulligan needs no show of thinking
        if (ui.exited) return;
        const action = script?.ai?.(state) ?? chooseAction(state, { difficulty });
        if (action.type === 'attack' || action.type === 'play' || action.type === 'respond') {
          highlightIntent(action);
          await delay(action.type === 'attack' ? ui.speed * 0.6 : ui.speed * 1.4);
          if (ui.exited) return;
        }
        await act(action);
      }
    } finally {
      ui.busy = false;
      render();
    }
  }

  function humanCanAct() {
    return !spectate && !state.over && !state.mulligan && !ui.busy && !ui.waiting && decisionPlayer(state) === HUMAN;
  }

  // A move by the human. Offline it resolves here and the AI answers; online it goes to the server,
  // whose 'update' comes back through onServer like the opponent's moves.
  function submit(action) {
    if (!online) {
      const refused = script?.allow?.(action, state);
      if (refused) {
        stopArrow();
        ui.mode = 'idle';
        ui.source = null;
        ui.targets = [];
        toast(refused);
        return Promise.resolve();
      }
      // Recorded as the engine takes it, not when its animation ends, so quick clicks keep their order.
      const record = a => { const res = applyLocal(a); if (res.ok) moves.push(a); return res; };
      if (action.type === 'mulligan') return act(action, record).then(revealMulligan).then(pump);
      return act(action, record).then(pump);
    }
    stopArrow();
    hideInspect();
    ui.mode = 'idle';
    ui.source = null;
    ui.targets = [];
    ui.waiting = true;
    online.send({ t: 'action', action });
    render();
  }

  // ------------------------------------------------------------ online

  async function onServer(msg) {
    if (ui.exited) return;
    switch (msg.t) {
      case 'update': {
        setClock(msg.clock);
        const mine = msg.actor === HUMAN;
        if (mine) ui.waiting = false;
        if (!msg.action) { // forfeit: nothing to animate
          Object.assign(state, msg.state);
          render();
          return;
        }
        if (!mine) {
          // The opponent's card is face-down in our view until the server names it.
          if (msg.card) revealCard(msg.actor, msg.action.uid, msg.card);
          ui.busy = true;
          render();
          const t = msg.action.type;
          if (t === 'attack' || t === 'play' || t === 'respond') {
            highlightIntent(msg.action);
            await delay(t === 'attack' ? ui.speed * 0.6 : ui.speed * 1.4);
            if (ui.exited) return;
          }
        }
        await act(msg.action, () => {
          Object.assign(state, msg.state);
          return { ok: true, events: msg.events };
        });
        if (mine && msg.action.type === 'mulligan') await revealMulligan();
        if (ui.exited) return;
        ui.busy = false;
        if (msg.timeout) toast(mine ? outOfTime(msg) : "The opponent's clock ran out.", null);
        else render();
        return;
      }
      case 'reject':
        ui.waiting = false;
        toast(msg.reason);
        return;
      case 'error': // e.g. the server throttling a flood of messages
        ui.waiting = false;
        toast(msg.message);
        return;
      case 'opponentAway':
        ui.oppStatus = 'away';
        ui.awayUntil = Date.now() + (msg.grace ?? 0);
        toast('Opponent disconnected. Waiting for them to come back…', null);
        return;
      case 'opponentBack':
        ui.oppStatus = null;
        ui.awayUntil = null;
        toast('Opponent reconnected.', null);
        return;
      case 'opponentLeft':
        ui.oppStatus = 'left';
        ui.awayUntil = null;
        render();
        return;
      case 'rematch':
        ui.rematch = msg.seats;
        render();
        return;
      case 'emote': {
        if (!EMOTES[msg.id] || (ui.muted && msg.seat !== HUMAN)) return;
        ui.bubbles[msg.seat] = { text: EMOTES[msg.id], until: Date.now() + EMOTE_MS };
        if (!ui.busy) render();
        setTimeout(() => { if (!ui.exited && !ui.busy) render(); }, EMOTE_MS + 50);
        return;
      }
    }
  }

  function revealCard(pid, uid, id) {
    const hand = state.players[pid].hand;
    if (hand.some(c => c.uid === uid)) return;
    const i = hand.findIndex(c => c.hidden);
    if (i >= 0) hand[i] = { uid, id, owner: pid };
  }

  const fmtClock = ms => {
    const secs = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  };

  // Running out the clock on whole turns in a row forfeits the match, so say how close that is.
  function outOfTime(msg) {
    const left = msg.idle && msg.action?.type === 'end' ? msg.idle.limit - msg.idle.missed : null;
    if (!left || left < 1) return 'Out of time.';
    return `Out of time. Miss ${left === 1 ? 'one more turn' : `${left} more turns`} in a row and you forfeit.`;
  }

  function setClock(clock) {
    ui.clock = clock ? { ends: Date.now() + clock.left, total: clock.total, response: clock.response, mulligan: clock.mulligan } : null;
  }

  // Update the clock pill in place (a full render four times a second would fight the animations).
  function tickClock() {
    const away = view.querySelector('.away-clock');
    if (away && ui.awayUntil) away.textContent = fmtClock(ui.awayUntil - Date.now());
    const pill = view.querySelector('.clock-pill');
    if (!pill || !ui.clock) return;
    const left = Math.max(0, ui.clock.ends - Date.now());
    const secs = Math.ceil(left / 1000);
    if (ui.mull.clock) {
      ui.mull.clock.textContent = fmtClock(left);
      ui.mull.clock.classList.toggle('urgent', secs <= 10);
    }
    const myClock = state.mulligan ? ui.mull.stage === 'choose' : decisionPlayer(state) === HUMAN;
    pill.querySelector('b').textContent = fmtClock(left);
    pill.style.setProperty('--pct', `${(left / ui.clock.total) * 100}%`);
    pill.classList.toggle('urgent', secs <= 15);
    if (secs <= 10 && secs > 0 && secs !== ui.lastTick && myClock && !state.over) { ui.lastTick = secs; sfx('tick'); }
  }

  // Play a card from the hand (after a click or a drop on the mat). A card you can afford to Boost
  // asks first whether to spend the Nitro; `boost` is that answer.
  function beginPlay(card, boost = null) {
    if (!humanCanAct()) return;
    const asResponse = !!state.pending;
    const info = playInfo(state, HUMAN, card, { asResponse });
    if (!info.ok) return toast(info.reason);
    if (boost === null && canBoost(state, HUMAN, card)) {
      ui.boostAsk = { uid: card.uid };
      render();
      return;
    }
    if (info.targets && info.targets.length) {
      ui.mode = 'target';
      ui.source = card.uid;
      ui.asResponse = asResponse;
      ui.targets = info.targets;
      ui.boost = !!boost;
      render();
      startArrow('#34f5a2');
      return;
    }
    submit({ type: asResponse ? 'respond' : 'play', uid: card.uid, ...(boost ? { boost: true } : {}) });
  }

  function answerBoost(boost) {
    const card = ui.boostAsk && state.players[HUMAN].hand.find(c => c.uid === ui.boostAsk.uid);
    ui.boostAsk = null;
    if (card) beginPlay(card, boost); else render();
  }

  function beginAttack(m) {
    if (!humanCanAct() || m.owner !== HUMAN) return false;
    if (state.pending) { toast('Respond with a Quick card, or let the attack through.'); return false; }
    const info = attackInfo(state, m);
    if (!info.ok) { toast(info.reason); return false; }
    const targets = attackTargets(state, m);
    if (!targets.length) { toast('No legal attack targets.'); return false; }
    ui.mode = 'attack';
    ui.source = m.uid;
    ui.targets = targets;
    render();
    startArrow('#ff4d6d');
    return true;
  }

  function clickTarget(ref) {
    if (!ui.targets.includes(ref)) {
      if (ui.mode !== 'idle' && ref === ui.source) return cancel();
      return toast(explainBadTarget(ref));
    }
    const action = ui.mode === 'attack'
      ? { type: 'attack', uid: ui.source, target: ref }
      : { type: ui.asResponse ? 'respond' : 'play', uid: ui.source, target: ref, ...(ui.boost ? { boost: true } : {}) };
    ui.boost = false;
    submit(action);
  }

  // Why a click during targeting did nothing, naming the keyword that is in the way.
  function explainBadTarget(ref) {
    const tgt = typeof ref === 'string' ? null : findMonster(state, ref);
    if (ui.mode !== 'attack') {
      if (tgt && hasKeyword(tgt, 'Stealth') && tgt.owner !== HUMAN) return `Stealth: enemy effects can't target it until it attacks.`;
      return 'Not a valid target for this card.';
    }
    const att = findMonster(state, ui.source);
    if (tgt && tgt.owner === HUMAN) return "That's your own monster.";
    if (tgt && hasKeyword(tgt, 'Stealth')) return `Stealth: it can't be attacked until it attacks.`;
    const guardUp = hasGuard(state, OPP);
    if (guardUp && att && !hasKeyword(att, 'DoubleJump') && !(tgt && hasKeyword(tgt, 'Guard'))) return `Guard: you must attack a Guard monster first.`;
    return "Can't attack that.";
  }

  function endTurn() {
    if (!humanCanAct() || state.pending) return;
    submit({ type: 'end' });
  }

  function passResponse() {
    if (!humanCanAct() || !state.pending) return;
    submit({ type: 'pass' });
  }

  // ------------------------------------------------------------ pointer: drag & drop, arrow

  function refAt(x, y) {
    const hit = document.elementFromPoint(x * uiZoom(), y * uiZoom());
    const el = hit instanceof Element ? hit.closest('[data-uid],[data-pid]') : null;
    const ref = !el || !view.contains(el) ? null
      : el.dataset.pid !== undefined ? playerRef(Number(el.dataset.pid)) : Number(el.dataset.uid);
    // Attacking: anything on the enemy side that isn't a monster is the enemy hero ("going face").
    if (ui.mode === 'attack' && (ref === null || (typeof ref === 'number' && !findMonster(state, ref))) && inFaceZone(x, y, hit)) return playerRef(OPP);
    return ref;
  }
  // Above the mat's centre line, away from buttons and drawers.
  function inFaceZone(x, y, hit) {
    if (hit instanceof Element && hit.closest('button, .hud, .log-drawer, .history, .action-dock, .board.mine')) return false;
    const div = view.querySelector('.divider');
    if (!div) return false;
    const r = rectOf(div);
    return y < r.top + r.height / 2;
  }
  function overMat(x, y) {
    const mat = view.querySelector('.mat');
    if (!mat) return false;
    const r = rectOf(mat);
    return x >= r.left && x <= r.right && y >= r.top - 20 && y <= r.bottom + 20;
  }

  function onPointerDown(e) {
    if (e.button !== 0 || !(e.target instanceof Element)) return;
    hideInspect();
    if (ui.mode !== 'idle') {
      // Clicking the card or monster that is choosing a target cancels.
      const src = elFor(ui.source);
      if (src && src.contains(e.target)) cancel();
      return;
    }
    if (!humanCanAct()) return;
    const cardEl = e.target.closest('.hand.mine .card');
    const minionEl = e.target.closest('.board.mine .minion');
    if (cardEl) {
      const uid = Number(cardEl.dataset.uid);
      const card = state.players[HUMAN].hand.find(c => c.uid === uid);
      if (!card) return;
      ui.drag = { kind: 'card', uid, card, el: cardEl, x0: pt(e.clientX), y0: pt(e.clientY), moved: false };
      sfx('pickup');
      e.preventDefault();
    } else if (minionEl) {
      const uid = Number(minionEl.dataset.uid);
      const m = findMonster(state, uid);
      if (!m) return;
      ui.drag = { kind: 'minion', uid, m, el: minionEl, x0: pt(e.clientX), y0: pt(e.clientY), moved: false };
      e.preventDefault();
    }
  }

  function onPointerMove(e) {
    ui.pointer = { x: pt(e.clientX), y: pt(e.clientY) };
    if (ui.press && !ui.zoom && Math.hypot(pt(e.clientX) - ui.press.x0, pt(e.clientY) - ui.press.y0) > DRAG_THRESHOLD) endPress();
    const d = ui.drag;
    if (d) {
      const dx = pt(e.clientX) - d.x0;
      const dy = pt(e.clientY) - d.y0;
      if (!d.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
        d.moved = true;
        if (d.kind === 'card') {
          hideInspect();
          d.el.classList.add('dragging');
          view.querySelector('.arena')?.classList.add('drag-card');
        } else if (!beginAttack(d.m)) {
          ui.drag = null;
          return;
        }
      }
      if (d.moved && d.kind === 'card' && d.el.isConnected) {
        d.el.style.transform = `translate(${dx}px, ${dy}px) rotate(0deg) scale(1.05)`;
      }
    }
    // At most one arrow update (hit test + layout reads) per frame, however fast the mouse reports.
    if (ui.arrow && !arrowFrame) {
      arrowFrame = requestAnimationFrame(() => {
        arrowFrame = 0;
        updateArrow(ui.pointer.x, ui.pointer.y);
      });
    }
  }

  function onPointerUp(e) {
    if (ui.zoom) suppressNextClick();
    endPress();
    const d = ui.drag;
    if (!d) return;
    ui.drag = null;
    if (!d.moved) {
      // A click. Cards play, monsters start an attack (with the arrow following the pointer).
      if (d.kind === 'card') beginPlay(d.card);
      else beginAttack(d.m);
      return;
    }
    if (d.kind === 'card') {
      d.el.classList.remove('dragging');
      view.querySelector('.arena')?.classList.remove('drag-card');
      d.el.style.transform = '';
      if (overMat(pt(e.clientX), pt(e.clientY))) beginPlay(d.card);
      else { sfx('drop'); render(); }
      return;
    }
    // Dragged a monster: release over a valid target to attack, anywhere else to cancel
    // (saying why when it was dropped on something it can't hit).
    const ref = refAt(pt(e.clientX), pt(e.clientY));
    if (ref !== null && ui.targets.includes(ref)) clickTarget(ref);
    else {
      const why = ref !== null && ref !== d.uid ? explainBadTarget(ref) : null;
      cancel();
      if (why) toast(why);
    }
  }

  // Click-to-attack: a click on the enemy side outside any monster hits the enemy hero.
  function onClick(e) {
    if (ui.mode !== 'attack' || !(e.target instanceof Element) || e.target.closest('[data-uid],[data-pid]')) return;
    const ref = refAt(pt(e.clientX), pt(e.clientY));
    if (ref === playerRef(OPP)) clickTarget(ref);
  }

  // Touch: press and hold a card or monster to zoom it; lifting the finger closes it and
  // cancels the tap or drag it began.
  function onPressStart(e) {
    endPress();
    if (e.pointerType !== 'touch' || !(e.target instanceof Element)) return;
    let el = e.target;
    while (el && el !== view && !zoomables.has(el)) el = el.parentElement;
    const get = el && zoomables.get(el);
    if (!get) return;
    ui.press = {
      x0: pt(e.clientX), y0: pt(e.clientY),
      timer: setTimeout(() => {
        const args = ui.press && el.isConnected ? get() : null;
        if (!args) return;
        ui.drag = null;
        navigator.vibrate?.(12);
        showZoom(...args);
      }, LONG_PRESS_MS),
    };
  }
  function endPress() {
    if (ui.press) clearTimeout(ui.press.timer);
    ui.press = null;
    ui.zoom?.remove();
    ui.zoom = null;
  }
  function onContextMenu(e) {
    if (ui.press || ui.zoom) e.preventDefault();
  }
  function suppressNextClick() {
    const stop = e => { e.stopPropagation(); e.preventDefault(); };
    document.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('click', stop, { capture: true }), 400);
  }
  function showZoom(def, inst) {
    ui.zoom?.remove();
    const owner = inst ? state.players[inst.owner].deckId : null;
    ui.zoom = h('div', { class: 'zoom', 'aria-hidden': 'true' },
      h('div', { class: 'zoom-inner' }, inspectParts(def, inst, { ownerDeckId: owner })));
    document.body.append(ui.zoom);
  }

  function startArrow(color) {
    stopArrow();
    ui.arrow = createArrow(color);
    updateArrow(ui.pointer.x, ui.pointer.y);
  }
  function updateArrow(x, y) {
    if (!ui.arrow) return;
    const src = elFor(ui.source);
    if (!src) return;
    ui.arrow.update(rectOf(src), x, y);
    const ref = refAt(x, y);
    const el = ref !== null && ui.targets.includes(ref) ? elFor(ref) : null;
    if (el !== ui.hoverTarget) {
      ui.hoverTarget?.classList.remove('hover-target');
      ui.hoverTarget = el;
      el?.classList.add('hover-target');
    }
    view.querySelector('.face-zone')?.classList.toggle('lit', ref === playerRef(OPP));
  }
  function stopArrow() {
    ui.arrow?.remove();
    ui.arrow = null;
    ui.hoverTarget?.classList.remove('hover-target');
    ui.hoverTarget = null;
  }

  // ------------------------------------------------------------ inspect popup & reveal

  function showInspect(def, inst, anchor, { tipsOnly = false } = {}) {
    hideInspect();
    // Right after an action, keep the hover popup closed so it does not cover the keyword callouts.
    if (ui.drag || ui.zoom || viewW() < 900 || Date.now() < ui.quietUntil) return;
    const ownerDeckId = inst ? state.players[inst.owner].deckId : null;
    const parts = inspectParts(def, inst, { tipsOnly, ownerDeckId });
    if (!parts.length) return;
    placeInspect(h('div', { class: `inspect${tipsOnly ? ' tips' : ''}`, role: 'tooltip' }, parts), anchor, tipsOnly);
  }
  // The large card (unless only keyword tips are wanted), live status of a monster, and a glossary.
  function inspectParts(def, inst, { tipsOnly = false, ownerDeckId = null } = {}) {
    const parts = [];
    if (!tipsOnly) parts.push(renderCard(def, { classes: 'large', ownerDeckId, large: true, premium: isPremium(def, inst?.owner) }));
    if (inst) {
      const status = statusLines(state, inst);
      if (status.length) parts.push(h('div', { class: 'preview-status' }, status.map(s => h('div', null, s))));
    }
    const gloss = glossaryFor(def, inst);
    if (gloss.length) parts.push(glossaryList(gloss));
    return parts;
  }
  function placeInspect(el, anchor, tipsOnly) {
    document.body.append(el);
    ui.inspect = el;
    const r = rectOf(anchor);
    const w = el.offsetWidth;
    const hgt = el.offsetHeight;
    const pad = tipsOnly ? r.width * .2 + 12 : 14;
    let left = r.right + pad;
    if (left + w > viewW() - 8) left = r.left - w - pad;
    if (left < 8) left = 8;
    const top = Math.max(8, Math.min(r.top + r.height / 2 - hgt / 2, viewH() - hgt - 8));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }
  function hideInspect() {
    ui.inspect?.remove();
    ui.inspect = null;
  }

  function showReveal(def, pid) {
    hideReveal();
    const mat = view.querySelector('.mat');
    if (!mat) return;
    const r = rectOf(mat);
    const wrap = h('div', { class: 'reveal', 'aria-hidden': 'true' }, renderCard(def, { classes: 'large', ownerDeckId: state.players[pid].deckId, premium: isPremium(def, pid) }));
    document.body.append(wrap);
    wrap.style.left = `${r.left + r.width / 2 - wrap.offsetWidth / 2}px`;
    wrap.style.top = `${r.top + r.height / 2 - wrap.offsetHeight / 2}px`;
    ui.reveal = { el: wrap.firstChild, wrap, def };
  }
  function hideReveal() {
    ui.reveal?.wrap.remove();
    ui.reveal = null;
  }

  // ------------------------------------------------------------ animation

  // Element keys: monsters/cards by uid ("u12"), heroes by player ("p0"), plus a few regions.
  const keyFor = ref => (typeof ref === 'string' ? ref : `u${ref}`);
  const elFor = ref => (typeof ref === 'string'
    ? view.querySelector(`[data-pid="${ref.slice(1)}"]`)
    : view.querySelector(`[data-uid="${ref}"]`));

  function snapshot() {
    const rects = new Map();
    const clones = new Map();
    const fontSizes = new Map();
    for (const el of view.querySelectorAll('[data-uid],[data-pid]')) {
      const key = el.dataset.uid ? `u${el.dataset.uid}` : `p${el.dataset.pid}`;
      rects.set(key, rectOf(el));
      if (el.classList.contains('minion')) {
        const c = el.cloneNode(true);
        c.classList.remove('can-attack', 'targetable', 'selected', 'tilting', 'enter', 'intent', 'attacking', 'defending', 'intent-target', 'hit', 'hover-target');
        c.style.transform = '';
        c.style.animationDelay = '';
        clones.set(key, c);
      } else if (el.classList.contains('card')) {
        fontSizes.set(key, getComputedStyle(el).fontSize);
      }
    }
    const region = (sel, key) => { const el = view.querySelector(sel); if (el) rects.set(key, rectOf(el)); };
    region('.hand.mine', 'handMine');
    region('.hand.theirs', 'handTheirs');
    region('.mat', 'mat');
    return { rects, clones, fontSizes };
  }

  function animate(events, before) {
    let delayMs = 0;
    let splatDelay = 0;
    let shake = 0;
    let calloutDelay = 0;
    const stacks = new Map(); // element key -> callouts already shown on it in this batch
    const elOf = key => view.querySelector(key[0] === 'u' ? `[data-uid="${key.slice(1)}"]` : `[data-pid="${key.slice(1)}"]`);
    // A keyword announcement above a monster or hero: icon + KEYWORD + what it just did.
    const callout = (key, { keyword, icon, name, text, color }) => {
      const el = elOf(key);
      const rect = el ? rectOf(el) : before.rects.get(key);
      if (!rect) return;
      const n = stacks.get(key) ?? 0;
      stacks.set(key, n + 1);
      const c = color ?? kwColor(keyword);
      keywordCallout(rect, { icon: icon ?? kwIcon(keyword), name: name ?? kwName(keyword), text, color: c, delay: calloutDelay, stack: n });
      if (n === 0) flashRing(el, rect, c, calloutDelay);
      calloutDelay = Math.min(calloutDelay + 160, 900);
    };
    for (const e of events) {
      const key = e.uid !== undefined && e.type !== 'play' && e.type !== 'draw' ? `u${e.uid}` : e.pid !== undefined ? `p${e.pid}` : null;
      if (!key) continue;
      if (e.type === 'keyword') { callout(key, { keyword: e.keyword, text: e.text }); continue; }
      if (e.type === 'suppress') { callout(key, { keyword: 'Suppression', name: 'Suppressed', text: "Can't attack next turn" }); continue; }
      if (e.type === 'silence') { callout(key, { keyword: 'Silence', name: 'Silenced', text: 'Loses keywords and text' }); continue; }
      if (e.type === 'rule' && e.id) { callout(key, { keyword: 'House Rule', icon: ruleIcon(e.id), name: RULES[e.id].name, text: e.keyword ? `${kwName(e.keyword)} switched off` : 'New House Rule' }); continue; }
      if (e.type === 'objective') {
        const o = OBJECTIVES[e.id];
        const who = e.pid === HUMAN && !spectate ? 'You' : state.players[e.pid].name;
        if (e.start) showBanner(`${o.name}`, `objective${e.pid === HUMAN ? '' : ' theirs'}`);
        else if (!e.done && e.progress === o.goal - 1) showBanner(`${who === 'You' ? 'One step from' : `${who}: one step from`} ${o.name}!`, `objective near${e.pid === HUMAN ? '' : ' theirs'}`);
        callout(key, { keyword: o.name, icon: kwIcon(o.name), name: o.name, color: OBJECTIVE_GOLD,
          text: e.done ? 'Complete!' : e.start ? `Objective: ${o.goal} ${o.unit[o.goal === 1 ? 0 : 1]}` : `${e.progress}/${o.goal}` });
        continue;
      }
      if (e.type === 'altart') { callout(key, { keyword: 'Alt Art', text: `${e.count} card${e.count === 1 ? '' : 's'} rewritten` }); continue; }
      if (e.type === 'fizzle' && !e.keyword) callout(key, { keyword: 'Quick', name: 'Fizzle', text: e.why, color: '#9aa3c2' });
      let text = null, cls = '';
      switch (e.type) {
        case 'damage': text = e.amount === 'HEADSHOT' ? 'HEADSHOT' : e.amount ? `-${e.amount}` : '0'; cls = e.amount === 'HEADSHOT' ? 'dmg big' : 'dmg'; break;
        case 'heal': text = `+${e.amount}`; cls = 'heal'; break;
        case 'shield': case 'checkpoint': case 'levelup': case 'death': text = null; break; // announced by their keyword callouts
        case 'buff': text = e.text ?? '▲'; cls = e.temp ? 'heal small' : 'heal'; break;
        case 'debuff': text = e.text; cls = 'dmg small'; break;
        case 'fizzle': text = 'Fizzled'; cls = 'info'; break;
        case 'nitro': text = e.boost ? `Boost −${-e.amount}` : `Nitro ${e.amount > 0 ? '+' : ''}${e.amount}`; cls = 'nitro'; break;
        case 'bandwidth': text = `+${e.amount} Bandwidth`; cls = 'info'; break;
        case 'burn': text = 'Burned'; cls = 'info'; break;
        default: continue;
      }
      const el = elOf(key);
      const rect = el ? rectOf(el) : before.rects.get(key);
      if (!rect) continue;

      if (e.type === 'death') {
        const clone = before.clones.get(key);
        if (clone) dissolve(clone, rect, getComputedStyle(clone).getPropertyValue('--deck') || '#ff4d6d');
        continue;
      }
      if (e.type === 'damage' && e.amount !== 0) {
        // Something was hurt: a splat that sits on it, a knock to the whole table, and for heroes
        // a draining health bar (and a red edge flash when it's you).
        const headshot = e.amount === 'HEADSHOT';
        const hero = key[0] === 'p';
        if (el) {
          el.classList.remove('hit');
          void el.offsetWidth;
          el.classList.add('hit');
        }
        impact(rect, headshot ? '#ffd166' : '#ff4d6d', { size: headshot ? 1.6 : hero ? 1.4 : 1, sparks: hero ? 22 : 14 });
        damageSplat(rect, headshot ? 'HEADSHOT' : `-${e.amount}`, { gold: headshot, delay: splatDelay, follow: () => elOf(key) });
        splatDelay = Math.min(splatDelay + 90, 360);
        shake = Math.max(shake, headshot || hero || e.amount >= 5 ? (hero && e.amount >= 5 ? 3 : 2) : 1);
        if (hero) {
          drainHpBar(el, e.pid, e.amount);
          if (Number(key.slice(1)) === HUMAN && !spectate) hurtVignette();
        }
        continue;
      }
      if (el && e.type === 'damage') {
        el.classList.remove('hit');
        void el.offsetWidth;
        el.classList.add('hit');
      }
      if (el && (e.type === 'heal' || e.type === 'buff' || e.type === 'levelup')) {
        el.classList.remove('healed');
        void el.offsetWidth;
        el.classList.add('healed');
        sparkle(rect, e.type === 'levelup' ? '#a78bfa' : '#34f5a2');
      }
      if (e.type === 'heal') {
        // Heals get the same stamped burst as damage, in green.
        damageSplat(rect, text, { heal: true, delay: splatDelay, follow: () => elOf(key) });
        splatDelay = Math.min(splatDelay + 90, 360);
        continue;
      }
      if (e.type === 'shield') sparkle(rect, '#38bdf8', 14);
      if (text) {
        const float = h('div', { class: `floater ${cls}` }, text);
        float.style.left = `${rect.left + rect.width / 2}px`;
        float.style.top = `${rect.top + rect.height / 2}px`;
        float.style.animationDelay = `${delayMs}ms`;
        document.body.append(float);
        setTimeout(() => float.remove(), 1150 + delayMs);
        delayMs = Math.min(delayMs + 60, 300);
      }
    }
    if (shake) screenShake(view.querySelector('.arena'), shake);
  }

  // A hero's health bar: the lost part flashes white, then drains away behind the new value.
  function drainHpBar(heroEl, pid, amount) {
    const bar = heroEl?.closest('.hero-panel')?.querySelector('.hp-bar');
    if (!bar || typeof amount !== 'number') return;
    const pct = hp => `${Math.max(0, Math.min(100, (hp / START_HP) * 100))}%`;
    const hp = state.players[pid].hp;
    const chip = h('b', { class: 'hp-chip' });
    chip.style.width = pct(hp + amount);
    bar.prepend(chip);
    if (!motionOK()) { chip.remove(); return; }
    chip.animate([{ width: pct(hp + amount) }, { width: pct(hp + amount), offset: .4 }, { width: pct(hp) }],
      { duration: 900, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' }).onfinish = () => chip.remove();
  }

  function highlightIntent(action) {
    const pid = decisionPlayer(state);
    if (action.type === 'attack') {
      const src = view.querySelector(`[data-uid="${action.uid}"]`);
      if (src) src.classList.add('intent');
      if (action.target !== undefined) {
        const tgt = elFor(action.target);
        if (tgt) tgt.classList.add('intent-target');
      }
      return;
    }
    // Playing a card: reveal it in the centre of the mat (and point at its target).
    const card = state.players[pid].hand.find(c => c.uid === action.uid);
    if (!card) return;
    const handCard = view.querySelector(`[data-uid="${action.uid}"]`);
    if (handCard) handCard.classList.add('intent');
    showReveal(defOf(card), pid);
    if (action.target !== undefined) {
      const tgt = elFor(action.target);
      if (tgt) tgt.classList.add('intent-target');
    }
  }

  function drawPendingBeam() {
    document.querySelectorAll('.beam').forEach(b => b.remove());
    if (ui.exited || !state.pending || state.pending.attacker === undefined) return;
    const a = elFor(state.pending.attacker);
    const t = elFor(state.pending.target);
    if (a && t) drawBeam(rectOf(a), rectOf(t));
  }

  function announceTurn() {
    if (ui.mull.stage !== 'closed') return; // after the opening hands are chosen
    const key = `${state.turn}:${state.active}`;
    if (key === ui.lastTurnKey || state.over) return;
    ui.lastTurnKey = key;
    if (!spectate) sfx(state.active === HUMAN ? 'your-turn' : 'enemy-turn', { delay: ui.firstRender ? 500 : 0 });
    const p = state.players[state.active];
    const text = spectate ? `${p.name}` : state.active === HUMAN ? 'YOUR TURN' : 'ENEMY TURN';
    const cls = state.active === HUMAN ? 'good' : 'enemy';
    if (ui.firstRender) setTimeout(() => { if (!ui.exited) showBanner(text, cls); }, 500);
    else showBanner(text, cls);
  }

  // Deal newly drawn cards in from the owner's deck pile.
  function animateDeals() {
    let i = 0;
    for (const pid of [HUMAN, OPP]) {
      const hand = view.querySelector(pid === HUMAN ? '.hand.mine' : '.hand.theirs');
      const pile = view.querySelector(`.piles.${pid === HUMAN ? 'mine' : 'theirs'} .pile.deck`);
      if (!hand || !pile) continue;
      const pileRect = rectOf(pile);
      const cards = [...hand.children];
      let fresh = cards.filter(c => c.classList.contains('enter-hand'));
      if (!fresh.length && cards.length && !cards[0].dataset.uid) {
        // Face-down hand: the last N backs are new.
        const n = state.players[pid].hand.length - ui.handCount[pid];
        if (n > 0) fresh = cards.slice(-n);
      }
      for (const c of fresh) dealFrom(c, pileRect, ui.firstRender ? i++ * 90 : i++ * 60);
    }
  }

  // ------------------------------------------------------------ render

  function render() {
    if (ui.exited) return;
    hideInspect();
    hideTooltip();
    const responding = !spectate && state.pending && state.pending.responder === HUMAN && !ui.busy;
    if (state.over && ui.rewards === undefined) {
      ui.rewards = !spectate && onResult
        ? onResult({ won: state.winner === HUMAN, damage: Math.max(0, START_HP - Math.max(0, state.players[OPP].hp)), moves }) ?? null
        : null;
    }
    view.replaceChildren(...[
      h('div', { class: `arena${ui.mode === 'attack' ? ' targeting' : ''}`, 'data-arena': cos.arena.split(':')[1], style: { '--my-deck': me.color, '--their-deck': them.color } },
        arenaFx(cos.arena.split(':')[1]),
        h('div', { class: 'zone top' },
          renderHud(),
          renderHand(OPP),
          h('div', { class: 'corner theirs' }, renderPiles(OPP), renderHeroPanel(OPP))),
        h('div', { class: 'mat' },
          ui.mode === 'attack' ? renderFaceZone() : null,
          renderBoard(OPP),
          renderDivider(),
          renderBoard(HUMAN)),
        h('div', { class: 'zone bottom' },
          h('div', { class: 'corner mine' }, renderHeroPanel(HUMAN), renderPiles(HUMAN)),
          renderHand(HUMAN),
          h('div', { class: 'corner right' }, renderBandwidth(HUMAN, true))),
        renderHistory(),
        objectivePlate(state, OPP, { mine: false, side: 'theirs' }),
        objectivePlate(state, HUMAN, { mine: !spectate, side: 'mine' }),
        renderDock(responding),
        ui.logOpen ? renderLogDrawer() : null,
        ui.kwOpen ? renderKeywordDrawer() : null,
        ui.trackerOpen ? trackerDrawer({
          state, me: HUMAN, opp: OPP, oppPlayed: ui.oppPlayed, oppSwaps: ui.mull.oppCount,
          inspect: (def, el) => showInspect(def, null, el), hideInspect,
        }) : null,
      ),
      state.over ? renderGameOver() : null,
      !state.over && ui.boostAsk ? renderBoostAsk() : null,
      ui.toast ? h('div', { class: 'toast', role: 'status' }, ui.toast) : null,
    ].filter(Boolean));
    fitHands();
    drawPendingBeam();
    animateDeals();
    announceTurn();
    if (online) tickClock();
    for (const p of state.players) {
      for (const m of p.board) if (m) ui.seenBoard.add(m.uid);
      for (const c of p.hand) ui.seenHand.add(c.uid);
      ui.handCount[p.id] = p.hand.length;
    }
    if (responding && !ui.alerted) sfx('alert');
    ui.alerted = responding;
    if (state.over && !ui.celebrated) {
      ui.celebrated = true;
      stopArrow();
      if (state.winner === 'draw') sfx('tie', { delay: 150 });
      else if (!spectate) sfx(state.winner === HUMAN ? 'victory' : 'defeat', { delay: 150 });
      if (state.winner === HUMAN || (spectate && state.winner !== 'draw')) {
        const deck = state.players[state.winner].deckId === me.id ? me : them;
        setTimeout(() => confetti(['#ffc53d', '#ffffff', deck.color, '#22d3ee', '#f472b6']), 200);
      }
    }
    ui.firstRender = false;
    // Emote bubbles by each hero.
    for (const pid of [0, 1]) {
      const b = ui.bubbles[pid];
      if (!b || b.until < Date.now()) { ui.bubbles[pid] = null; continue; }
      view.querySelector(`.hero-panel.${pid === HUMAN ? 'mine' : 'theirs'}`)?.append(h('div', { class: 'emote-bubble', role: 'status' }, b.text));
    }
    syncMulligan();
    script?.after?.(state, view, { refresh: render });
  }

  // Fan the hand into an arc and overlap cards just enough to fit the row.
  function fitHands() {
    for (const hand of view.querySelectorAll('.hand')) {
      const cards = [...hand.children];
      const n = cards.length;
      if (!n) continue;
      cards.forEach(c => { c.style.marginLeft = ''; });
      const spread = Math.min(16, n * 2);
      const drop = Math.min(cards[0].offsetHeight * 0.16, n * 4);
      hand.style.setProperty('--drop', `${drop.toFixed(1)}px`);
      cards.forEach((c, i) => {
        const t = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
        c.style.setProperty('--fan', `${(t * spread).toFixed(2)}deg`);
        c.style.setProperty('--lift', `${(t * t * drop).toFixed(1)}px`);
        c.style.setProperty('--i', i);
      });
      if (n < 2) continue;
      const w = cards[0].offsetWidth;
      const avail = hand.clientWidth - 24;
      const overlap = Math.min(-10, (avail - w * n) / (n - 1));
      cards.forEach((c, i) => { c.style.marginLeft = i ? `${overlap}px` : '0'; });
    }
  }

  function renderHud() {
    return h('div', { class: 'hud' },
      settingsButton({ screen: 'match' }),
      online && !state.over
        ? h('button', { class: `btn small ${ui.armedLeave ? 'danger' : 'ghost'}`, onclick: armLeave }, ui.armedLeave ? 'Forfeit & leave?' : '← Leave')
        : h('button', { class: 'btn ghost small', onclick: exit }, online ? '← Lobby' : '← Menu'),
      h('button', { class: `btn ghost small${ui.logOpen ? ' active' : ''}`, onclick: () => { ui.logOpen = !ui.logOpen; ui.kwOpen = ui.trackerOpen = false; render(); }, 'aria-pressed': ui.logOpen ? 'true' : 'false' }, 'Log'),
      h('button', { class: `btn ghost small${ui.kwOpen ? ' active' : ''}`, onclick: () => { ui.kwOpen = !ui.kwOpen; ui.logOpen = ui.trackerOpen = false; render(); }, 'aria-pressed': ui.kwOpen ? 'true' : 'false' }, '? Keywords'),
      spectate ? null : h('button', { class: `btn ghost small hud-tracker${ui.trackerOpen ? ' active' : ''}`, onclick: toggleTracker, 'aria-pressed': ui.trackerOpen ? 'true' : 'false' }, 'Tracker'),
      h('span', { class: 'turn-pill' }, 'Turn', h('b', null, state.turn)),
      online ? h('span', { class: 'emote-wrap' },
        h('button', { class: `btn ghost small${ui.emoteOpen ? ' active' : ''}`, 'aria-label': 'Emotes', 'aria-expanded': String(ui.emoteOpen), onclick: () => { ui.emoteOpen = !ui.emoteOpen; render(); } }, '😀'),
        ui.emoteOpen ? h('div', { class: 'emote-picker', role: 'menu' },
          Object.entries(EMOTES).map(([id, text]) => h('button', { class: 'emote-choice', role: 'menuitem', onclick: () => { online.send({ t: 'emote', id }); ui.emoteOpen = false; render(); } }, text)),
          h('button', { class: 'emote-choice mute', role: 'menuitemcheckbox', 'aria-checked': String(ui.muted), onclick: () => { ui.muted = !ui.muted; ui.bubbles[OPP] = null; ui.emoteOpen = false; render(); } },
            ui.muted ? 'Unmute opponent' : 'Mute opponent')) : null) : null,
      online && ui.clock && !state.over ? h('span', {
        class: `turn-pill clock-pill${ui.clock.mulligan || decisionPlayer(state) === HUMAN ? ' mine' : ''}`,
        title: ui.clock.mulligan ? 'Time left to choose your opening hand' : ui.clock.response ? 'Time left to respond' : 'Time left this turn',
      }, ui.clock.mulligan ? 'Mulligan' : ui.clock.response ? 'Respond' : decisionPlayer(state) === HUMAN ? 'Your clock' : 'Their clock', h('b', null, '')) : null);
  }

  // The deck tracker opens from the HUD, or from your own deck pile (the only way in on a phone).
  function toggleTracker() {
    ui.trackerOpen = !ui.trackerOpen;
    ui.logOpen = ui.kwOpen = false;
    render();
  }

  // Leaving a running online match forfeits it, so the first click only asks.
  function armLeave() {
    if (ui.armedLeave) return exit();
    ui.armedLeave = true;
    render();
    setTimeout(() => { if (ui.armedLeave) { ui.armedLeave = false; render(); } }, 3000);
  }

  function renderLogDrawer() {
    const drawer = h('div', { class: 'log-drawer' },
      h('h3', null, 'Match log'),
      h('div', { class: 'log', 'aria-live': 'polite' }, state.log.slice(-80).map(l => h('div', { class: 'log-line' }, l.text))));
    requestAnimationFrame(() => { const log = drawer.querySelector('.log'); if (log) log.scrollTop = log.scrollHeight; });
    return drawer;
  }

  // Reference drawer: every keyword on the board or in your hand first (with where it is), then the rest.
  function renderKeywordDrawer() {
    const where = new Map();
    const add = (k, w) => { if (!KEYWORDS[k]) return; if (!where.has(k)) where.set(k, new Set()); where.get(k).add(w); };
    for (const p of state.players) {
      for (const m of p.board) if (m) for (const k of [...m.kw, ...m.tempKw]) add(k, p.id === HUMAN && !spectate ? 'your board' : `${p.name}'s board`);
    }
    if (!spectate) {
      for (const c of state.players[HUMAN].hand) {
        const d = defOf(c);
        d.keywords.forEach(k => add(k, 'your hand'));
        d.effects.forEach(e => e.keyword && add(e.keyword, 'your hand'));
      }
    }
    const byName = (a, b) => kwName(a).localeCompare(kwName(b));
    const inPlay = [...where.keys()].sort(byName);
    const rest = Object.keys(KEYWORDS).filter(k => !where.has(k)).sort(byName);
    const row = (k, place) => h('div', { class: `kw-row kind-${kwKind(k)}`, style: { '--kw': kwColor(k) } },
      h('i', { class: 'kw-ico', 'aria-hidden': 'true' }, kwIcon(k)),
      h('div', { class: 'kw-row-body' },
        h('b', null, kwName(k), place ? h('span', { class: 'kw-where' }, place) : null),
        h('div', { class: 'kw-row-hint' }, kwHint(k)),
        h('div', { class: 'kw-row-text' }, kwText(k))));
    return h('div', { class: 'log-drawer kw-drawer' },
      h('h3', null, 'Keywords'),
      h('div', { class: 'log kw-list' },
        h('h4', null, 'In play'),
        inPlay.length ? inPlay.map(k => row(k, [...where.get(k)].join(' · '))) : h('p', { class: 'muted kw-empty' }, 'Nothing with a keyword is on the board or in your hand yet.'),
        h('h4', null, 'All keywords'),
        rest.map(k => row(k))));
  }

  function renderHistory() {
    if (!ui.history.length) return null;
    return h('div', { class: 'history', 'aria-label': 'Recently played cards' },
      h('div', { class: 'history-label' }, 'Played'),
      ui.history.map(({ def, pid, key }) => zoomable(h('div', {
        class: `history-tile ${pid === HUMAN ? 'mine' : 'theirs'}`,
        style: { '--deck': (getDeck(def.deckId) ?? getDeck(state.players[pid].deckId)).color },
        'data-key': key,
        onmouseenter: e => showInspect(def, null, e.currentTarget),
        onmouseleave: hideInspect,
      },
        artSlot('', cardArtUrls(def, state.players[pid].deckId), deckEmblem(getDeck(def.deckId) ?? getDeck(state.players[pid].deckId))),
        h('span', { class: 'cost' }, def.cost)), () => [def])));
  }

  function renderHeroPanel(pid) {
    const p = state.players[pid];
    const deck = getDeck(p.deckId);
    const isTarget = ui.mode !== 'idle' && ui.targets.includes(playerRef(pid));
    const active = state.active === pid && !state.over;
    const pct = Math.max(0, Math.min(100, (p.hp / START_HP) * 100));
    return h('div', { class: `hero-panel ${pid === HUMAN ? 'mine' : 'theirs'}`, 'data-deck': deck.id, style: { '--deck': deck.color } },
      h('div', {
        class: `hero${isTarget ? ' targetable' : ''}${active ? ' active' : ''}${p.hp <= 10 ? ' low' : ''}`,
        'data-pid': pid,
        onclick: () => ui.mode !== 'idle' && clickTarget(playerRef(pid)),
        role: isTarget ? 'button' : null,
        'aria-label': `${p.name}: ${p.hp} HP`,
      },
        artSlot('hero-art', heroArtUrls(deck.id), deckEmblem(deck)),
        h('span', { class: 'hero-frame', 'aria-hidden': 'true' }),
        h('div', { class: 'hero-hp', title: 'Health' }, p.hp),
      ),
      objectivePill(state, pid, { mine: pid === HUMAN && !spectate }),
      h('div', { class: 'hero-info' },
        h('div', { class: 'hero-name' }, p.name),
        titleOf(pid) ? h('div', { class: 'hero-title' }, founderBadge(titleOf(pid))) : null,
        h('div', { class: 'hero-deckname' }, deck.name),
        h('div', { class: 'hp-bar', 'aria-hidden': 'true' }, h('i', { class: pct > 34 ? 'good' : '', style: { '--hp-pct': `${pct}%` } })),
        pid === HUMAN ? null : renderBandwidth(pid, false),
        h('div', { class: 'hero-meta' },
          p.nitro || p.deckId === 'Racing' ? h('span', { class: 'nitro', title: 'Nitro' }, 'Nitro', h('b', null, p.nitro)) : null,
          p.fatigue ? h('span', { title: 'Fatigue' }, 'Fatigue', h('b', null, p.fatigue)) : null,
          p.objection ? h('span', { class: 'objection', 'data-tip': `Rules Lawyer: ${TERMS.Objection}`, 'data-tip-title': 'Objection' }, kwIcon('Objection'), ' Next spell blocked') : null,
          p.hand.length && pid !== HUMAN ? h('span', { title: 'Cards in hand' }, 'Hand', h('b', null, p.hand.length)) : null),
      ),
    );
  }

  function renderBandwidth(pid, big) {
    const p = state.players[pid];
    return h('div', { class: `bandwidth${big ? ' big' : ''}`, title: 'Bandwidth (current / max)' },
      big ? h('span', { class: 'bw-label' }, 'Bandwidth') : null,
      Array.from({ length: Math.max(p.maxBw, p.bw) }, (_, i) => h('span', { class: `pip${i < p.bw ? ' full' : ''}${i >= p.maxBw ? ' temp' : ''}`, style: big ? { 'animation-delay': `${i * 40}ms` } : null })),
      h('span', { class: 'bw-num' }, `${p.bw}/${p.maxBw}`));
  }

  function renderPiles(pid) {
    const p = state.players[pid];
    const deck = getDeck(p.deckId);
    const topGrave = p.grave.length ? defOf(p.grave[p.grave.length - 1]) : null;
    const stack = Math.max(1, Math.min(4, Math.ceil(p.deck.length / 8)));
    const tracks = pid === HUMAN && !spectate;
    return h('div', { class: `piles ${pid === HUMAN ? 'mine' : 'theirs'}` },
      h(tracks ? 'button' : 'div', {
        class: `pile deck${p.deck.length ? '' : ' empty'}${tracks ? ' opens-tracker' : ''}`,
        title: tracks ? `${p.deck.length} cards in deck · open the deck tracker` : `${p.deck.length} cards in deck`,
        ...(tracks ? { type: 'button', onclick: toggleTracker, 'aria-pressed': ui.trackerOpen ? 'true' : 'false', 'aria-label': `Deck tracker: ${p.deck.length} cards left in your deck` } : {}),
      },
        h('span', { class: 'pile-label' }, 'Deck'),
        Array.from({ length: stack }, () => pid === HUMAN && cos.back !== 'back:classic'
          ? h('div', { class: 'pile-card skinned', 'data-back': cos.back.split(':')[1] }, backSkin(cos.back.split(':')[1]))
          : h('div', { class: 'pile-card' }, artSlot('', cardBackUrls(), 'M'))),
        h('span', { class: 'pile-count' }, p.deck.length)),
      zoomable(h('div', {
        class: `pile grave${p.grave.length ? '' : ' empty'}`, title: `${p.grave.length} cards in graveyard`, style: { '--deck': deck.color },
        onmouseenter: topGrave ? e => showInspect(topGrave, null, e.currentTarget) : null, onmouseleave: hideInspect,
      },
        h('span', { class: 'pile-label' }, 'Grave'),
        h('div', { class: 'pile-card' }, topGrave ? artSlot('', cardArtUrls(topGrave, p.deckId), deckEmblem(deck)) : '✖'),
        h('span', { class: 'pile-count' }, p.grave.length)), () => topGrave && [topGrave]));
  }

  function renderHand(pid) {
    const p = state.players[pid];
    const revealed = spectate || pid === HUMAN || p.revealedTurn === state.turn;
    if (!revealed) {
      const ages = trackerOn();
      return h('div', { class: 'hand theirs', 'aria-label': `${p.hand.length} cards in hand` },
        p.hand.map(c => {
          const back = renderCardBack('small');
          const age = ages ? ageLabel(c) : null;
          if (age) back.append(h('span', { class: `card-age age-${c.via}`, title: age.title, 'aria-label': age.title }, age.text));
          return back;
        }));
    }
    const responding = !!state.pending && state.pending.responder === pid;
    const mine = pid === HUMAN;
    return h('div', { class: `hand ${mine ? 'mine' : 'theirs'}` },
      p.hand.map(card => {
        const def = defOf(card);
        const info = mine && humanCanAct() ? playInfo(state, pid, card, { asResponse: responding }) : { ok: false };
        const classes = [
          mine ? frameClass(pid) : 'small',
          info.ok ? 'playable' : '',
          ui.source === card.uid && ui.mode === 'target' ? 'selected' : '',
          !ui.seenHand.has(card.uid) ? 'enter-hand' : '',
        ].join(' ');
        const el = zoomable(renderCard(def, {
          cost: effectiveCost(state, card),
          printed: printedCost(card),
          atk: handAttack(card),
          classes,
          ownerDeckId: p.deckId,
          premium: isPremium(def, pid),
          attrs: {
            'data-uid': card.uid,
            onmouseenter: e => showInspect(def, null, e.currentTarget, { tipsOnly: mine }),
            onmouseleave: hideInspect,
            onkeydown: mine ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ui.mode === 'idle' ? beginPlay(card) : clickTarget(card.uid); } } : null,
            role: mine ? 'button' : null,
            tabindex: mine ? '0' : null,
            'aria-label': `${def.displayName}${info.ok ? ', playable' : ''}`,
          },
        }), () => [def]);
        const ribbon = mine && !spectate ? handRibbon(state, pid, card) : null;
        if (ribbon) { el.append(ribbon); el.classList.add('obj-card'); }
        return el;
      }));
  }

  function renderBoard(pid) {
    const p = state.players[pid];
    const slots = [];
    // Under Limited Format a side at the cap shows its free slots sealed off.
    const sealed = !canSummon(state, pid) && p.board.includes(null);
    for (let i = 0; i < BOARD_SLOTS; i++) {
      const m = p.board[i];
      if (!m) {
        slots.push(sealed
          ? h('div', { class: 'slot empty sealed', 'data-tip': `Limited Format: boards hold ${LIMITED_BOARD} monsters while the House Rule lasts.`, 'data-tip-title': 'Limited Format' })
          : h('div', { class: 'slot empty' }));
        continue;
      }
      const canAttack = pid === HUMAN && humanCanAct() && !state.pending && attackInfo(state, m).ok;
      const classes = [
        canAttack && ui.mode === 'idle' ? 'can-attack' : '',
        ui.mode !== 'idle' && ui.targets.includes(m.uid) ? 'targetable' : '',
        ui.source === m.uid && ui.mode === 'attack' ? 'selected' : '',
        state.pending && state.pending.attacker === m.uid ? 'attacking' : '',
        state.pending && state.pending.target === m.uid ? 'defending' : '',
        !ui.seenBoard.has(m.uid) ? 'enter' : '',
        frameClass(m.owner),
      ].join(' ');
      slots.push(h('div', { class: 'slot' }, zoomable(renderMinion(state, m, {
        classes,
        premium: isPremium(defOf(m), m.owner),
        // My own monsters are driven by pointer events (click or drag). Click handlers exist only
        // for picking a target: the browser fires 'click' after 'pointerup', on whatever was
        // re-rendered under the pointer, so the source must never carry one.
        onclick: ui.mode !== 'idle' && (pid !== HUMAN || ui.targets.includes(m.uid)) ? () => clickTarget(m.uid) : null,
        onmouseenter: e => showInspect(defOf(m), m, e.currentTarget),
        onmouseleave: hideInspect,
      }), () => [defOf(m), m]), boardBadge(state, m)));
    }
    return h('div', { class: `board ${pid === HUMAN ? 'mine' : 'theirs'}` }, slots);
  }

  // While attacking, the enemy half of the mat lights up as one big target for their hero.
  function renderFaceZone() {
    const open = ui.targets.includes(playerRef(OPP));
    const name = state.players[OPP].name;
    return [
      h('div', { class: `face-zone${open ? '' : ' blocked'}`, 'aria-hidden': 'true' }),
      h('div', { class: `face-label${open ? '' : ' blocked'}`, 'aria-hidden': 'true' },
        open ? ['⚔ Attack ', h('b', null, name), h('span', null, 'aim anywhere on their side')]
          : [kwIcon('Guard'), ' ', h('b', null, name), h('span', null, 'is protected by Guard')]),
    ];
  }

  function renderDivider() {
    let message;
    let thinking = false;
    let cls = '';
    if (state.over) message = 'Game over';
    else if (state.mulligan) { message = 'Choosing opening hands'; thinking = true; }
    else if (spectate) { message = `${state.players[state.active].name} is playing`; thinking = true; }
    else if (state.pending && state.pending.responder === HUMAN) {
      const att = findMonster(state, state.pending.attacker);
      const tgt = typeof state.pending.target === 'string' ? 'you' : defOf(findMonster(state, state.pending.target) ?? { id: 'token_citizen' }).displayName;
      message = `${att ? defOf(att).displayName : 'An enemy'} attacks ${tgt}! Respond with a Quick card?`;
      cls = 'alert';
    } else if (ui.mode === 'target') {
      const card = state.players[HUMAN].hand.find(c => c.uid === ui.source);
      message = [h('b', null, 'Choose a target'), card ? h('span', { class: 'mid-sub' }, richText(rulesLines(defOf(card)).join(' '))) : null];
      cls = 'mine';
    }
    else if (ui.mode === 'attack') {
      const att = findMonster(state, ui.source);
      const guardUp = hasGuard(state, OPP);
      const notes = [];
      if (att && guardUp && !hasKeyword(att, 'DoubleJump')) notes.push(`Guard is up: only Guard monsters can be attacked`);
      if (att && guardUp && hasKeyword(att, 'DoubleJump')) notes.push(`Double Jump: ignores Guard`);
      if (att) for (const b of attackBonuses(state, att)) notes.push(`${kwName(b.keyword)}: +${b.amount} ATK`);
      if (att && hasKeyword(att, 'Headshot')) notes.push(`Headshot: destroys a damaged monster outright`);
      if (att && hasKeyword(att, 'FirstStrike')) notes.push(`First Strike: hits first`);
      message = [h('b', null, 'Choose what to attack'), notes.length ? h('span', { class: 'mid-sub' }, notes.join(' · ')) : null];
      cls = 'mine';
    }
    else if (online && ui.oppStatus === 'away') {
      message = ['Opponent disconnected · they forfeit if not back in ', h('b', { class: 'away-clock' }, ui.awayUntil ? fmtClock(ui.awayUntil - Date.now()) : '')];
      thinking = true;
    }
    else if (decisionPlayer(state) === OPP) { message = state.pending ? 'Opponent is deciding on a response' : 'Opponent is thinking'; thinking = true; }
    else { message = 'Your turn · drag cards onto the mat · drag monsters to attack'; cls = 'mine'; }
    return h('div', { class: 'divider' }, renderRule(), h('div', { class: `mid-msg ${cls}${thinking ? ' thinking' : ''}` }, message));
  }

  // The House Rule in play, pinned to the left of the divider: what it does and how long it has left.
  function renderRule() {
    const r = state.rule;
    if (!r) return null;
    const def = RULES[r.id];
    const left = ruleTurnsLeft(state);
    const keyword = r.keyword ? [kwIcon(r.keyword), ` ${kwName(r.keyword)}`] : null;
    const fresh = ui.ruleSeen !== `${r.id}:${r.until}`;
    ui.ruleSeen = `${r.id}:${r.until}`;
    return h('div', {
      class: `rule-banner${fresh ? ' enter' : ''}${left === 0 ? ' last' : ''}`,
      'data-tip': `${def.text}${keyword ? ` Switched off: ${kwName(r.keyword)}.` : ''} ${TERMS['House Rule']}`,
      'data-tip-title': `House Rule · played by ${state.players[r.owner].name}`,
    },
      h('i', { 'aria-hidden': 'true' }, ruleIcon(r.id)),
      h('span', { class: 'rule-text' },
        h('b', null, def.name),
        h('small', null, keyword ? [h('s', null, keyword), ' · '] : null, left === 0 ? 'last turn' : `${left} more turn${left === 1 ? '' : 's'}`)));
  }

  function renderDock(responding) {
    if (spectate) return null;
    let button;
    if (responding) button = h('button', { class: 'btn big danger', onclick: passResponse }, 'Let it through');
    else if (ui.mode !== 'idle') button = h('button', { class: 'btn big ghost', onclick: cancel }, 'Cancel');
    else {
      const nothingLeft = humanCanAct() && !state.pending && !legalActions(state).some(a => a.type !== 'end');
      button = h('button', {
        class: `btn primary big end-turn${nothingLeft ? ' pulse' : ''}`,
        onclick: endTurn,
        disabled: humanCanAct() && !state.pending ? null : true,
      }, 'End turn');
    }
    return h('div', { class: 'action-dock' }, button,
      ui.mode !== 'idle' ? h('span', { class: 'wait' }, 'Esc to cancel') : !humanCanAct() && !state.over ? h('span', { class: 'wait' }, 'Waiting') : null);
  }

  // ------------------------------------------------------------ mulligan

  // The opening mulligan, Hearthstone style: both players see their opening hand at once, pick any cards
  // to swap, and swap once. The picker sits beside `view` rather than in it, so the re-renders that other
  // moves cause don't restart its animations; render() keeps it in step through syncMulligan.
  function syncMulligan() {
    const m = ui.mull;
    if (m.stage === 'sent' && !state.mulligan) closeMulligan();
    if (m.stage === 'closed') return;
    if (!m.el) { m.el = buildMulligan(); root.append(m.el); }
    updateMulligan();
  }

  function buildMulligan() {
    const m = ui.mull;
    const first = state.active === HUMAN;
    m.row = h('div', { class: 'mull-cards' }, state.players[HUMAN].hand.map((card, i) => mullSlot(card, i)));
    m.button = h('button', { class: 'btn primary big mull-go', onclick: confirmMulligan });
    m.status = h('p', { class: 'mull-status', role: 'status', 'aria-live': 'polite' });
    m.clock = online ? h('b', { class: 'mull-clock', title: 'Time left to choose' }) : null;
    return h('div', { class: 'overlay mulligan', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mull-title', style: { '--my-deck': me.color } },
      h('div', { class: 'mull-head' },
        h('p', { class: `mull-order${first ? ' first' : ''}` }, first ? 'You go first' : 'You go second · one card more'),
        h('h2', { id: 'mull-title' }, 'Starting hand'),
        h('p', { class: 'mull-hint' }, "Choose any cards to swap for new ones. You get one swap, and the cards you swap away can't come straight back."),
        m.hint = h('p', { class: 'mull-advice-note', hidden: !(ui.advice && Object.keys(ui.advice).length) }, 'Keep and Swap come from how often games are won with the card kept or swapped.')),
      m.row,
      h('div', { class: 'mull-foot' }, m.button, m.clock),
      m.status);
  }

  function mullSlot(card, i, fresh = false) {
    const def = defOf(card);
    // A Leader can't be swapped away: clicking it only says so.
    const stays = isLeader(card);
    return h('button', {
      class: `mull-slot${fresh ? ' fresh' : ''}${stays ? ' stays' : ''}`, type: 'button', style: { '--i': i }, 'data-uid': card.uid,
      'aria-label': stays ? `${def.displayName} (your Leader, always kept)` : def.displayName, 'aria-pressed': 'false',
      onclick: () => (stays ? (ui.mull.status.textContent = `${def.displayName} is your Leader: always in your opening hand.`) : toggleMulligan(card.uid)),
      onmouseenter: e => showInspect(def, null, e.currentTarget, { tipsOnly: true }),
      onmouseleave: hideInspect,
    },
      renderCard(def, { cost: effectiveCost(state, card), ownerDeckId: state.players[HUMAN].deckId, premium: isPremium(def, HUMAN), classes: frameClass(HUMAN), attrs: { 'data-tilt': '10' } }),
      h('span', { class: 'mull-mark', 'aria-hidden': 'true' }, 'Swap'),
      adviceBadge(card.id));
  }

  // Keep / Swap / Either from card stats, under the card (tracker.js mulliganAdvice).
  function adviceBadge(id) {
    const a = ui.advice?.[id];
    return a ? h('span', { class: `mull-advice advice-${a.kind}`, title: a.why }, a.label) : null;
  }
  // The advice arrived after the picker was built: add it to the cards already showing.
  function paintAdvice() {
    for (const slot of ui.mull.row?.children ?? []) {
      if (slot.querySelector('.mull-advice')) continue;
      const card = state.players[HUMAN].hand.find(c => c.uid === Number(slot.dataset.uid));
      const badge = card && adviceBadge(card.id);
      if (badge) slot.append(badge);
    }
    if (ui.mull.hint && ui.advice && Object.keys(ui.advice).length) ui.mull.hint.hidden = false;
  }

  // Classes and labels only: a slot is rebuilt only when its card is swapped for another.
  function updateMulligan() {
    const m = ui.mull;
    const choosing = m.stage === 'choose';
    for (const slot of m.row.children) {
      const out = m.picked.has(Number(slot.dataset.uid)) && m.stage !== 'reveal';
      slot.classList.toggle('out', out);
      slot.classList.toggle('locked', !choosing);
      slot.setAttribute('aria-pressed', String(out));
      slot.setAttribute('aria-disabled', String(!choosing));
    }
    const n = m.picked.size;
    m.button.disabled = !choosing;
    m.button.textContent = !choosing ? 'Ready' : n ? `Swap ${n} card${n === 1 ? '' : 's'}` : 'Keep hand';
    m.status.classList.toggle('thinking', m.stage === 'sent' && !ui.waiting);
    if (m.stage === 'reveal') return; // revealMulligan writes its own line
    m.status.textContent = m.stage === 'sent'
      ? (ui.waiting ? 'Swapping…' : 'Waiting for your opponent to choose')
      : n ? 'Swapped cards go back into your deck.' : '';
  }

  function toggleMulligan(uid) {
    const m = ui.mull;
    if (m.stage !== 'choose') return;
    if (m.picked.has(uid)) m.picked.delete(uid); else m.picked.add(uid);
    sfx(m.picked.has(uid) ? 'pickup' : 'drop');
    updateMulligan();
  }

  function confirmMulligan() {
    const m = ui.mull;
    if (m.stage !== 'choose') return;
    const uids = state.players[HUMAN].hand.filter(c => m.picked.has(c.uid)).map(c => c.uid);
    m.stage = 'sent';
    sfx('click');
    submit({ type: 'mulligan', uids });
  }

  // Our swap went through: the swapped cards drop away and their replacements flip in, in the same
  // places. Then the picker waits for the opponent, or closes and the first turn begins.
  async function revealMulligan() {
    const m = ui.mull;
    if (!m.el) return;
    m.stage = 'reveal';
    m.status.textContent = '';
    updateMulligan();
    const hand = state.players[HUMAN].hand;
    const slots = [...m.row.children];
    const swapped = hand.map((card, i) => ({ card, slot: slots[i] })).filter(x => x.slot && Number(x.slot.dataset.uid) !== x.card.uid);
    if (swapped.length) {
      for (const { slot } of swapped) slot.classList.add('leaving');
      await delay(motionOK() ? 340 : 0);
      if (ui.exited || !m.el) return;
      swapped.forEach(({ card, slot }, k) => {
        slot.replaceWith(mullSlot(card, k, true));
        sfx('flip', { delay: k * 120 });
      });
      updateMulligan();
      m.status.textContent = `${swapped.length} new card${swapped.length === 1 ? '' : 's'}`;
    }
    await delay(!motionOK() ? 500 : swapped.length ? 1000 + swapped.length * 120 : 450);
    if (ui.exited || !m.el) return;
    m.stage = 'sent';
    render(); // closes the picker if the opponent has chosen too
  }

  function closeMulligan() {
    const m = ui.mull;
    m.stage = 'closed';
    const el = m.el;
    Object.assign(m, { el: null, row: null, button: null, status: null, clock: null, hint: null });
    hideInspect();
    if (el) {
      el.classList.add('out');
      setTimeout(() => el.remove(), motionOK() ? 320 : 0);
    }
    if (m.oppCount !== null) {
      const n = m.oppCount;
      setTimeout(() => { if (!ui.exited && !ui.toast) toast(`${state.players[OPP].name} ${n ? `swapped ${n} card${n === 1 ? '' : 's'}` : 'kept their hand'}.`, null); }, 1500);
    }
  }

  // Boost is optional: the card, what the Boost adds, and a choice to spend the Nitro or keep it.
  function renderBoostAsk() {
    const card = state.players[HUMAN].hand.find(c => c.uid === ui.boostAsk.uid);
    if (!card) { ui.boostAsk = null; return null; }
    const def = defOf(card);
    const cost = boostCost(def);
    const extra = rulesLines(def).join(' ').match(/Boost \d+: ([^.]*\.)/)?.[1] ?? '';
    const nitro = state.players[HUMAN].nitro;
    return h('div', { class: 'overlay boost-ask', onclick: e => { if (e.target === e.currentTarget) cancel(); } },
      h('div', { class: 'dialog boost', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Boost ${def.displayName}?` },
        h('div', { class: 'boost-card' }, renderCard(def, { cost: effectiveCost(state, card), ownerDeckId: state.players[HUMAN].deckId, premium: isPremium(def, HUMAN) })),
        h('div', { class: 'boost-body' },
          h('h2', null, 'Boost?'),
          h('p', { class: 'boost-what' }, richText(`Spend ${cost} Nitro to also ${extra.charAt(0).toLowerCase()}${extra.slice(1)}`)),
          h('p', { class: 'muted' }, `You have ${nitro} Nitro · ${nitro - cost} left after`),
          h('div', { class: 'dialog-actions' },
            h('button', { class: 'btn primary', onclick: () => answerBoost(true) }, kwIcon('Boost'), ` Boost (−${cost} Nitro)`),
            h('button', { class: 'btn ghost', onclick: () => answerBoost(false) }, 'Play without Boost')))));
  }

  function renderGameOver() {
    const won = state.winner === HUMAN;
    const draw = state.winner === 'draw';
    const title = draw ? 'Draw' : spectate ? `${state.players[state.winner].name} wins` : won ? 'Victory!' : 'Defeat';
    const cls = draw ? 'draw' : (won || spectate) ? 'won' : '';
    const forfeitLine = state.log.length && /forfeits\.$/.test(state.log[state.log.length - 1].text) ? state.log[state.log.length - 1].text : null;
    // The body scrolls, not the dialog, so the dialog's spinning rays (.dialog::before, far bigger than
    // the dialog) stay clipped instead of counting as content to scroll to.
    return h('div', { class: 'overlay' },
      h('div', { class: `dialog match-result ${cls}`, role: 'dialog', 'aria-modal': 'true' }, h('div', { class: 'match-result-body' },
        h('h2', null, title),
        h('p', { class: 'muted' }, online
          ? `${state.players[HUMAN].name} (${me.name}) vs ${state.players[OPP].name} (${them.name}) · ${state.turn} turns`
          : `${me.name} vs ${them.name} · ${state.turn} turns`),
        online && forfeitLine ? h('p', { class: 'muted' }, forfeitLine) : null,
        OBJECTIVES[state.ending] && !draw ? h('p', { class: 'objective-win' }, kwIcon(OBJECTIVES[state.ending].name),
          ` ${state.players[state.winner].name === 'You' ? 'You' : state.players[state.winner].name} completed ${OBJECTIVES[state.ending].name}`) : null,
        ui.rewards?.render ? ui.rewards.render() : null,
        h('div', { class: 'dialog-actions' },
          online ? renderOnlineRematch() : h('button', { class: 'btn primary', onclick: () => { teardown(); onRematch(); } }, 'Rematch'),
          h('button', { class: 'btn ghost', onclick: exit }, online ? 'Back to lobby' : 'Main menu')),
        online ? h('button', { class: 'linkish report-link', onclick: () => reportDialog(state.players[OPP].name) }, `Report ${state.players[OPP].name}`) : null)));
  }

  // Online rematch: both players have to ask; the server then starts a new match in the same room.
  function renderOnlineRematch() {
    if (ui.oppStatus === 'left') return h('button', { class: 'btn primary', disabled: true }, 'Opponent left');
    if (ui.rematch.includes(HUMAN)) return h('button', { class: 'btn primary', disabled: true }, 'Waiting for opponent…');
    const asked = ui.rematch.includes(OPP);
    return h('button', { class: `btn primary${asked ? ' pulse' : ''}`, onclick: () => online.send({ t: 'rematch' }) }, asked ? 'Accept rematch' : 'Rematch');
  }

  // The human's own cards show the best finish the player owns of them (a cosmetic only).
  function isPremium(def, owner) {
    return !spectate && owner === HUMAN && (cos.finishes.get(def.cardId) ?? false);
  }

  setClock(online?.clock);
  if (!spectate && ui.mull.stage !== 'closed' && trackerOn()) {
    mulliganAdvice(me.id).then(a => { ui.advice = a; if (!ui.exited) paintAdvice(); });
  }
  render();
  if (!online) pump();
  return { close: teardown };
}
