// Visual effects: pointer tilt + glare, art slots with image fallback, turn banners,
// impact bursts, dissolves, card flights, confetti, button ripples.
// Everything here is DOM + CSS + the Web Animations API. No SVG.

import { h, rectOf, pt, viewW, viewH } from './dom.js';
import { uiIconKey } from './icon-keys.js';
import { assetUrl, assetMissing } from './assets.js';

export const motionOK = () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const rand = (a, b) => a + Math.random() * (b - a);

// ------------------------------------------------------------ card text fit
// The card frame's text box is a fixed window, so rules text that would spill out of it steps its font
// down (via --fit) to the largest size that fits. The box centres its text "safely" (styles.css), so any
// spill runs off the bottom where scrollHeight sees it. Every card body is watched for size changes: that
// catches cards added to the page, cards that were hidden when added, and hand cards resized with the window.
let fitInstalled = false;
const FIT_MIN = .5;
export function installCardFit() {
  if (fitInstalled) return;
  fitInstalled = true;
  const spills = body => body.scrollHeight > body.clientHeight || body.scrollWidth > body.clientWidth;
  const setFit = (body, scale) => body.style.setProperty('--fit', scale.toFixed(3));
  const fit = body => {
    if (!body.isConnected) { sizes.unobserve(body); return; }
    if (!body.clientHeight) return;
    body.dataset.fit = '';
    setFit(body, 1);
    if (!spills(body)) return;
    let lo = FIT_MIN, hi = 1;
    while (hi - lo > .01) {
      const mid = (lo + hi) / 2;
      setFit(body, mid);
      if (spills(body)) hi = mid; else lo = mid;
    }
    setFit(body, lo);
  };
  const sizes = new ResizeObserver(entries => entries.forEach(e => fit(e.target)));
  new MutationObserver(records => {
    for (const r of records) for (const n of r.addedNodes) {
      if (!(n instanceof Element)) continue;
      if (n.matches('.card-body')) sizes.observe(n);
      n.querySelectorAll('.card-body').forEach(b => sizes.observe(b));
    }
  }).observe(document.body, { childList: true, subtree: true });
  // Text measured in a fallback font fits differently once the card font arrives.
  document.fonts?.ready.then(() => document.querySelectorAll('.card-body[data-fit]').forEach(fit));
}

// ------------------------------------------------------------ pointer tilt
// Any element with data-tilt="<max degrees>" tilts toward the pointer and gets
// --mx/--my (pointer position in %) for glare and foil effects.
let tiltInstalled = false;
export function installTilt() {
  if (tiltInstalled) return;
  tiltInstalled = true;
  let current = null;
  let frame = 0;
  let last = null;
  const reset = el => {
    el.classList.remove('tilting');
    el.style.removeProperty('--rx');
    el.style.removeProperty('--ry');
    el.style.removeProperty('--px');
    el.style.removeProperty('--py');
  };
  const apply = () => {
    frame = 0;
    if (!current || !last) return;
    const r = rectOf(current);
    if (!r.width || !r.height) return;
    const px = Math.min(1, Math.max(0, (last.x - r.left) / r.width));
    const py = Math.min(1, Math.max(0, (last.y - r.top) / r.height));
    const max = Number(current.dataset.tilt) || 10;
    current.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
    current.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
    current.style.setProperty('--ry', `${((px - .5) * max).toFixed(2)}deg`);
    current.style.setProperty('--rx', `${((.5 - py) * max).toFixed(2)}deg`);
    // The same offset unitless, -0.5..0.5 from the centre, for parallax layers (hologram art).
    current.style.setProperty('--px', (px - .5).toFixed(3));
    current.style.setProperty('--py', (py - .5).toFixed(3));
  };
  document.addEventListener('pointermove', e => {
    if (!motionOK() || e.pointerType === 'touch') return;
    const el = e.target instanceof Element ? e.target.closest('[data-tilt]') : null;
    if (el !== current) {
      if (current) reset(current);
      current = el;
      if (el) el.classList.add('tilting');
    }
    if (!el) return;
    last = { x: pt(e.clientX), y: pt(e.clientY) };
    if (!frame) frame = requestAnimationFrame(apply);
  }, { passive: true });
  document.addEventListener('pointerleave', () => { if (current) { reset(current); current = null; } });
}

// ------------------------------------------------------------ entrance settle
// Entrance cascades (.rise) play once per screen. The first input on a screen marks the root
// `settled`, so re-renders after an action (picking, filtering, buying) show the new state at
// once instead of dealing everything in again. Swapping in a different screen un-settles it.
let settleInstalled = false;
export function installSettle(root) {
  if (settleInstalled) return;
  settleInstalled = true;
  let screen = null;
  new MutationObserver(() => {
    const kind = root.firstElementChild?.classList[0] ?? null;
    if (kind !== screen) { screen = kind; root.classList.remove('settled'); }
  }).observe(root, { childList: true });
  const settle = () => root.classList.add('settled');
  addEventListener('pointerdown', settle, true);
  addEventListener('keydown', settle, true);
}

// ------------------------------------------------------------ button ripples
let rippleInstalled = false;
export function installRipples() {
  if (rippleInstalled) return;
  rippleInstalled = true;
  document.addEventListener('pointerdown', e => {
    const btn = e.target instanceof Element ? e.target.closest('.btn') : null;
    if (!btn || btn.disabled || !motionOK()) return;
    const r = rectOf(btn);
    const size = Math.max(r.width, r.height) * 2.2;
    const ripple = h('span', { class: 'ripple' });
    ripple.style.cssText = `left:${pt(e.clientX) - r.left}px;top:${pt(e.clientY) - r.top}px;width:${size}px;height:${size}px`;
    btn.append(ripple);
    setTimeout(() => ripple.remove(), 700);
  }, { passive: true });
}

// ------------------------------------------------------------ number ticker
// Rolls `el`'s number from `from` up (or down) to `to`, easing out, with a pop when it lands.
export function countUp(el, to, { from = 0, duration = 900, delay = 0 } = {}) {
  const show = n => { el.textContent = Math.round(n).toLocaleString(); };
  if (!motionOK() || from === to) { show(to); return; }
  show(from);
  const t0 = performance.now() + delay;
  const step = now => {
    if (!el.isConnected && now > t0) return;
    const k = Math.min(1, Math.max(0, (now - t0) / duration));
    show(from + (to - from) * (1 - (1 - k) ** 4));
    if (k < 1) requestAnimationFrame(step);
    else el.animate([{ transform: 'scale(1.25)', filter: 'brightness(1.8)' }, { transform: 'none', filter: 'none' }], { duration: 380, easing: 'cubic-bezier(.34,1.56,.64,1)' });
  };
  requestAnimationFrame(step);
}

// ------------------------------------------------------------ film grain
// A tile of random noise drawn once on a canvas (a raster PNG, not SVG) and laid over the ambient
// background, so its big gradients don't band and the screens get a printed, painted texture.
let grainInstalled = false;
export function installGrain() {
  if (grainInstalled) return;
  grainInstalled = true;
  const size = 160;
  const canvas = h('canvas', { width: size, height: size });
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  canvas.toBlob(blob => {
    if (blob) document.documentElement.style.setProperty('--grain', `url(${URL.createObjectURL(blob)})`);
  });
}

// ------------------------------------------------------------ art slots
// An art slot shows the first image in `candidates` that loads; until then (or if none
// exists) it shows an animated placeholder with the deck emblem. Missing images are
// remembered so re-renders never re-request them, until the tab regains focus (art may
// have been added meanwhile).
const artStatus = new Map(); // url -> 'ok' | 'missing'
window.addEventListener('focus', () => {
  for (const [url, status] of artStatus) if (status === 'missing') artStatus.delete(url);
});

export function artSlot(className, candidates, emblem, { label = false, alt = '' } = {}) {
  const box = h('div', { class: `art ${className}` });
  const ph = h('div', { class: 'art-ph', 'aria-hidden': 'true' },
    h('span', { class: 'art-emblem' }, emblem),
    label ? h('span', { class: 'art-tag' }, 'ART') : null);
  loadArt(box, candidates, alt);
  box.append(ph, h('div', { class: 'art-shade' }));
  return box;
}

// A deck's emblem icon (ui/emblem-<deckId>), sized by the surrounding font size like text. The deck's
// monogram stays underneath until the image loads, and for decks without one.
export function deckEmblem(deck, className = '') {
  const box = h('span', { class: `emblem ${className}`.trim(), 'aria-hidden': 'true', style: deck?.color ? { '--deck': deck.color } : null },
    h('span', { class: 'emblem-glyph' }, deck ? monogram(deck.name) : '?'));
  if (deck?.id) loadArt(box, emblemUrls(deck.id));
  return box;
}

// A painted UI icon (assets/img/ui/<key>, made with tools/art.mjs), sized by the surrounding font size like
// text. Until its image exists it shows `glyph` (a monogram, by default) on a disc in `color`.
export function artIcon(key, name, color = '#ffc53d', glyph = monogram(name)) {
  const box = h('span', { class: 'emblem art-icon', 'aria-hidden': 'true', style: { '--deck': color } },
    h('span', { class: 'emblem-glyph' }, glyph));
  loadArt(box, imgUrls(`ui/${key}`));
  return box;
}

// One of the general UI icons (ui/icon-<name>, listed in icon-keys.js).
export const uiIcon = (name, label, color) => artIcon(uiIconKey(name), label, color);

// "First Strike" -> "FS", "Rush" -> "R": the stand-in letters for an icon or emblem without art.
export const monogram = name => String(name).split(/[\s-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');

// Appends an <img> that tries each candidate in turn and adds .has-img to `box` once one loads.
function loadArt(box, candidates, alt = '') {
  const urls = candidates.filter(u => u && artStatus.get(u) !== 'missing');
  if (!urls.length) return;
  let i = 0;
  // Art that has loaded before is decoded synchronously so a re-render never flashes an empty slot.
  const known = artStatus.get(urls[0]) === 'ok';
  const img = h('img', { alt, loading: known ? 'eager' : 'lazy', decoding: known ? 'sync' : 'async', draggable: 'false' });
  img.addEventListener('load', () => { artStatus.set(img.getAttribute('src'), 'ok'); box.classList.add('has-img'); });
  img.addEventListener('error', () => {
    artStatus.set(img.getAttribute('src'), 'missing');
    i += 1;
    if (i < urls.length) img.setAttribute('src', urls[i]);
    else img.remove();
  });
  img.setAttribute('src', urls[0]);
  if (known) box.classList.add('has-img');
  box.append(img);
}

// Each slot is tried as .webp (what tools/art.mjs saves), then .png, skipping files the server doesn't have.
const imgUrls = key => [`assets/img/${key}.webp`, `assets/img/${key}.png`].filter(u => !assetMissing(u)).map(assetUrl);
// A Leader card without its own art yet shows its hero's portrait.
export const cardArtUrls = (def, ownerDeckId) =>
  [...imgUrls(`cards/${def.cardId}`), ...(def.leader ? imgUrls(`heroes/${def.deckId}`) : []), ...imgUrls(`decks/${def.deckId ?? ownerDeckId ?? 'token'}`)];
export const deckArtUrls = deckId => imgUrls(`decks/${deckId}`);
export const heroArtUrls = deckId => [...imgUrls(`heroes/${deckId}`), ...imgUrls(`decks/${deckId}`)];
export const cardBackUrls = () => imgUrls('ui/card-back');
export const backSkinUrls = name => imgUrls(`ui/back-${name}`);
export const logoUrls = () => imgUrls('ui/logo');
export const emblemUrls = deckId => imgUrls(`ui/emblem-${deckId}`);
const fxSplatUrls = () => imgUrls('ui/fx-splat');

// A painted currency icon (ui/icon-gold, -gems, -dust) to sit inline before an amount.
export const currency = kind => h('i', { class: `cur ${kind}`, 'aria-hidden': 'true' });

// ------------------------------------------------------------ fx layer
let layer = null;
function fxLayer() {
  if (!layer || !layer.isConnected) {
    layer = h('div', { class: 'fx-layer', 'aria-hidden': 'true' });
    document.body.append(layer);
  }
  return layer;
}
const center = rect => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });

// One painted effect (ui/fx-<name>: spark, ring, arc) that bursts out from a point and fades.
export function sprite(x, y, name, { size = 160, spin = 0, duration = 560, delay = 0 } = {}) {
  if (!motionOK()) return;
  const s = h('i', { class: `fx-sprite fx-${name}` });
  s.style.cssText = `left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px`;
  fxLayer().append(s);
  s.animate([
    { transform: `scale(.25) rotate(${-spin}deg)`, opacity: 0 },
    { transform: 'scale(.8) rotate(0deg)', opacity: 1, offset: .25 },
    { transform: `scale(1.25) rotate(${spin}deg)`, opacity: 0 },
  ], { duration, delay, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'both' }).onfinish = () => s.remove();
}

// A shockwave ring plus a spray of sparks at a point.
export function impact(rect, color = '#ff4d6d', { sparks = 14, size = 1 } = {}) {
  if (!motionOK() || !rect) return;
  const L = fxLayer();
  const { x, y } = center(rect);
  sprite(x, y, 'ring', { size: 150 * size, duration: 520 });
  sprite(x, y, 'spark', { size: 130 * size, spin: rand(-25, 25), duration: 620 });
  const ring = h('i', { class: 'ring' });
  ring.style.cssText = `left:${x - 10}px;top:${y - 10}px;--c:${color}`;
  L.append(ring);
  ring.animate([
    { transform: 'scale(.3)', opacity: 1 },
    { transform: `scale(${5 * size})`, opacity: 0 },
  ], { duration: 520, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'forwards' }).onfinish = () => ring.remove();
  for (let i = 0; i < sparks; i++) {
    const s = h('i', { class: 'spark' });
    const a = rand(0, Math.PI * 2);
    const d = rand(30, 90) * size;
    const sz = rand(4, 9);
    s.style.cssText = `left:${x - sz / 2}px;top:${y - sz / 2}px;width:${sz}px;height:${sz}px;--c:${i % 3 ? color : '#fff'}`;
    L.append(s);
    s.animate([
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
      { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d + 20}px) scale(0)`, opacity: 0 },
    ], { duration: rand(400, 750), easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' }).onfinish = () => s.remove();
  }
}

// An irregular burst outline (a clip-path polygon in %), so no two splats are the same shape.
function burstShape(spikes = Math.round(rand(10, 13))) {
  const pts = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / (spikes * 2)) * Math.PI * 2 + rand(-.08, .08);
    const r = i % 2 ? rand(.31, .37) : rand(.43, .5);
    pts.push(`${(50 + Math.cos(a) * r * 100).toFixed(1)}% ${(50 + Math.sin(a) * r * 100).toFixed(1)}%`);
  }
  return `polygon(${pts.join(',')})`;
}

// A gold-rimmed burst with the number stamped on it that slams onto what was hit and holds there
// long enough to read. Red for damage, green for heals, gold for a headshot. Painted art
// (ui/fx-splat) replaces the CSS burst when it exists.
// `follow` returns the element that was hit (looked up fresh, as re-renders replace it): the splat
// rides along with it, so an attacker springing back from its lunge carries its splat home.
export function damageSplat(rect, text, { gold = false, heal = false, delay = 0, follow = null } = {}) {
  if (!rect) return;
  const size = Math.max(70, Math.min(124, Math.min(rect.width, rect.height) * .76));
  const wide = String(text).length > 3;
  // Kept on screen: heroes sit in the corners.
  const half = wide ? size * 1.05 : size / 2;
  const splat = h('div', { class: `dmg-splat${gold ? ' gold' : heal ? ' heal' : ''}${wide ? ' wide' : ''}` },
    h('i', { class: 'splat-rays' }), h('i', { class: 'splat-rim' }), h('i', { class: 'splat-core' }), h('b', null, text));
  splat.style.cssText = `--s:${size}px;--shape:${burstShape()};--delay:${delay}ms`;
  const place = r => {
    splat.style.left = `${Math.max(half + 6, Math.min(viewW() - half - 6, center(r).x))}px`;
    splat.style.top = `${Math.max(size / 2 + 6, Math.min(viewH() - size / 2 - 6, center(r).y))}px`;
  };
  place(rect);
  loadArt(splat, fxSplatUrls());
  fxLayer().append(splat);
  if (follow) {
    // Once the target is gone (it died), the splat stays where it last was.
    const track = () => {
      if (!splat.isConnected) return;
      const el = follow();
      if (el?.isConnected) place(rectOf(el));
      requestAnimationFrame(track);
    };
    requestAnimationFrame(track);
  }
  const life = 1300;
  if (!motionOK()) { setTimeout(() => splat.remove(), delay + life); return; }
  const tilt = rand(-12, 12);
  // Eased per step, not as a whole, so the hold really holds: slam in, settle, ~0.8 s still, lift away.
  splat.animate([
    { transform: `translate(-50%,-50%) scale(2.4) rotate(${tilt - 18}deg)`, opacity: 0, easing: 'cubic-bezier(.5,0,.9,.5)' },
    { transform: `translate(-50%,-50%) scale(.8) rotate(${tilt}deg)`, opacity: 1, offset: .08, easing: 'cubic-bezier(.2,1.8,.4,1)' },
    { transform: `translate(-50%,-50%) scale(1) rotate(${tilt}deg)`, offset: .2 },
    { transform: `translate(-50%,-50%) scale(1) rotate(${tilt}deg)`, opacity: 1, offset: .82, easing: 'cubic-bezier(.5,0,.8,.6)' },
    { transform: `translate(-50%,-85%) scale(.78) rotate(${tilt}deg)`, opacity: 0 },
  ], { duration: life, delay, fill: 'both' }).onfinish = () => splat.remove();
}

// Shake the whole arena; strength 1 is a light knock, 3 a heavy blow.
export function screenShake(el, strength = 1) {
  if (!motionOK() || !el) return;
  const a = 3 + strength * 4;
  const frames = [0, 1, -1, .8, -.6, .4, -.2, 0].map((k, i) => ({
    transform: `translate(${(k * a).toFixed(1)}px, ${(i % 2 ? -1 : 1) * k * a * .5}px)`,
  }));
  el.animate(frames, { duration: 360 + strength * 60, easing: 'ease-out' });
}

// Red pulse from the screen edges: the player's own hero just took damage.
export function hurtVignette() {
  const v = h('div', { class: 'hurt-vignette' });
  fxLayer().append(v);
  if (!motionOK()) { setTimeout(() => v.remove(), 500); return; }
  v.animate([{ opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: 0 }], { duration: 750, easing: 'ease-out' }).onfinish = () => v.remove();
}

// Soft rising motes for heals and buffs.
export function sparkle(rect, color = '#34f5a2', count = 10) {
  if (!motionOK() || !rect) return;
  const L = fxLayer();
  for (let i = 0; i < count; i++) {
    const s = h('i', { class: 'spark' });
    const x = rect.left + rand(0, rect.width);
    const y = rect.top + rand(rect.height * .3, rect.height);
    const sz = rand(3, 7);
    s.style.cssText = `left:${x}px;top:${y}px;width:${sz}px;height:${sz}px;--c:${color}`;
    L.append(s);
    s.animate([
      { transform: 'translateY(0) scale(.6)', opacity: 0 },
      { opacity: 1, offset: .25 },
      { transform: `translateY(${-rand(30, 70)}px) scale(1.1)`, opacity: 0 },
    ], { duration: rand(600, 1000), delay: rand(0, 200), easing: 'ease-out', fill: 'forwards' }).onfinish = () => s.remove();
  }
}

// A detached copy of an element, pinned where it was, that dissolves away.
export function dissolve(clone, rect, color = '#ff4d6d') {
  if (!rect) return;
  const g = h('div', { class: 'fx-ghost' }, clone);
  g.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
  document.body.append(g);
  if (!motionOK()) { g.remove(); return; }
  impact(rect, color, { sparks: 18, size: 1.2 });
  g.animate([
    { opacity: 1, filter: 'brightness(1) blur(0)', transform: 'scale(1) rotate(0)' },
    { opacity: 1, filter: 'brightness(2.6) blur(0)', transform: 'scale(1.08) rotate(0)', offset: .18 },
    { opacity: 0, filter: 'brightness(.3) blur(12px)', transform: 'scale(.6) rotate(8deg) translateY(30px)' },
  ], { duration: 700, easing: 'ease-in', fill: 'forwards' }).onfinish = () => g.remove();
}

// A card flies from its hand position to the middle of the table and bursts.
export function castFly(cardEl, fromRect, toRect, color = '#a78bfa') {
  if (!motionOK() || !fromRect || !toRect) return;
  const g = h('div', { class: 'fx-ghost' }, cardEl);
  g.style.cssText = `left:${fromRect.left}px;top:${fromRect.top}px;width:${fromRect.width}px;height:${fromRect.height}px;z-index:96`;
  document.body.append(g);
  const to = center(toRect);
  const from = center(fromRect);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  g.animate([
    { transform: 'translate(0,0) scale(1) rotate(0)', opacity: 1 },
    { transform: `translate(${dx * .6}px, ${dy * .6}px) scale(1.5) rotate(-4deg)`, opacity: 1, offset: .45 },
    { transform: `translate(${dx}px, ${dy}px) scale(1.6) rotate(0)`, opacity: 1, offset: .7 },
    { transform: `translate(${dx}px, ${dy}px) scale(2.2)`, opacity: 0, filter: 'brightness(3) blur(10px)' },
  ], { duration: 760, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' }).onfinish = () => {
    g.remove();
    sprite(to.x, to.y, 'arc', { size: 260, spin: rand(-40, 40), duration: 700 });
    impact({ left: to.x - 20, top: to.y - 20, width: 40, height: 40 }, color, { sparks: 22, size: 1.6 });
  };
}

// Returns a transform that moves `from` most of the way to `to` (for attack lunges).
export function lungeTransform(from, to, amount = .62) {
  const a = center(from);
  const b = center(to);
  return `translate(${((b.x - a.x) * amount).toFixed(1)}px, ${((b.y - a.y) * amount).toFixed(1)}px) scale(1.08)`;
}

// Dashed energy beam from attacker to target, drawn as a rotated div.
export function drawBeam(fromRect, toRect) {
  if (!fromRect || !toRect) return null;
  const a = center(fromRect);
  const b = center(toRect);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
  const beam = h('div', { class: 'beam', 'aria-hidden': 'true' });
  beam.style.cssText = `left:${a.x}px;top:${a.y - 3}px;width:${Math.max(0, len - 30)}px;transform:rotate(${angle}deg)`;
  document.body.append(beam);
  return beam;
}

// Full-width turn banner ("YOUR TURN").
export function showBanner(text, cls = '') {
  document.querySelectorAll('.turn-banner').forEach(b => b.remove());
  const el = h('div', { class: `turn-banner ${cls}`, 'aria-hidden': 'true' }, h('div', { class: 'turn-banner-inner' }, text));
  document.body.append(el);
  setTimeout(() => el.remove(), motionOK() ? 1500 : 900);
}

// Confetti rain for victories.
export function confetti(colors = ['#ffc53d', '#22d3ee', '#a78bfa', '#f472b6', '#34f5a2', '#ffffff'], count = 110) {
  if (!motionOK()) return;
  const L = fxLayer();
  for (let i = 0; i < count; i++) {
    const c = h('i', { class: 'confetti' });
    const x = rand(0, 100);
    c.style.cssText = `left:${x}vw;background:${colors[i % colors.length]};width:${rand(6, 12)}px;height:${rand(10, 18)}px`;
    L.append(c);
    c.animate([
      { transform: `translate(0, ${-0.05 * viewH()}px) rotate(0deg) rotateY(0)`, opacity: 1 },
      { transform: `translate(${rand(-120, 120)}px, ${1.1 * viewH()}px) rotate(${rand(360, 1080)}deg) rotateY(${rand(360, 1440)}deg)`, opacity: .9 },
    ], { duration: rand(2600, 4600), delay: rand(0, 900), easing: 'cubic-bezier(.2,.6,.3,1)', fill: 'forwards' }).onfinish = () => c.remove();
  }
}

export function removeFx() {
  document.querySelectorAll('.beam, .turn-banner, .fx-ghost, .fx-layer').forEach(el => el.remove());
  layer = null;
}

// ------------------------------------------------------------ targeting arrow
// A curved chain of glowing dots from a source element to the pointer, with a triangle head.
export function createArrow(color = '#ff4d6d', count = 16) {
  const L = fxLayer();
  // Size and opacity depend only on a dot's place in the chain, so they are set once;
  // moving the pointer then only changes transforms.
  const sizes = [];
  const dots = Array.from({ length: count }, (_, i) => {
    const t = (i + 1) / (count + 1);
    const size = 5 + 9 * t;
    sizes.push(size);
    const d = h('i', { class: 'arrow-dot' });
    d.style.setProperty('--c', color);
    d.style.width = `${size}px`;
    d.style.height = `${size}px`;
    d.style.opacity = `${.45 + .55 * t}`;
    L.append(d);
    return d;
  });
  const head = h('i', { class: 'arrow-head' });
  head.style.setProperty('--c', color);
  L.append(head);
  return {
    update(fromRect, x, y) {
      const a = center(fromRect);
      const dist = Math.hypot(x - a.x, y - a.y);
      const cx = (a.x + x) / 2;
      const cy = Math.min(a.y, y) - Math.min(160, dist * .3);
      dots.forEach((d, i) => {
        const t = (i + 1) / (count + 1);
        const px = (1 - t) ** 2 * a.x + 2 * (1 - t) * t * cx + t * t * x;
        const py = (1 - t) ** 2 * a.y + 2 * (1 - t) * t * cy + t * t * y;
        const size = sizes[i];
        d.style.transform = `translate(${(px - size / 2).toFixed(1)}px, ${(py - size / 2).toFixed(1)}px)`;
      });
      const angle = Math.atan2(y - cy, x - cx) * 180 / Math.PI + 90;
      head.style.transform = `translate(${(x - 17).toFixed(1)}px, ${(y - 17).toFixed(1)}px) rotate(${angle.toFixed(1)}deg)`;
    },
    remove() { dots.forEach(d => d.remove()); head.remove(); },
  };
}

// A card flies from one rect to another (hand → board slot, reveal → slot), then vanishes.
export function flyTo(cardEl, fromRect, toRect, { duration = 320, onDone } = {}) {
  if (!fromRect || !toRect) { onDone?.(); return; }
  const g = h('div', { class: 'fx-ghost' }, cardEl);
  g.style.cssText = `left:${fromRect.left}px;top:${fromRect.top}px;width:${fromRect.width}px;height:${fromRect.height}px;z-index:96`;
  document.body.append(g);
  if (!motionOK()) { g.remove(); onDone?.(); return; }
  const a = center(fromRect);
  const b = center(toRect);
  const scale = toRect.width / fromRect.width;
  g.animate([
    { transform: 'translate(0,0) scale(1)', opacity: 1 },
    { transform: `translate(${(b.x - a.x) * .5}px, ${(b.y - a.y) * .5 - 40}px) scale(${(1 + scale) / 2}) rotate(-3deg)`, opacity: 1, offset: .5 },
    { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px) scale(${scale})`, opacity: .9 },
  ], { duration, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'forwards' }).onfinish = () => { g.remove(); onDone?.(); };
}

// Deal a hand card in from a pile: animates from the pile's rect to where the card now sits.
export function dealFrom(cardEl, pileRect, delay = 0) {
  if (!motionOK() || !pileRect) return;
  const r = rectOf(cardEl);
  const dx = pileRect.left + pileRect.width / 2 - (r.left + r.width / 2);
  const dy = pileRect.top + pileRect.height / 2 - (r.top + r.height / 2);
  const cs = getComputedStyle(cardEl);
  const lift = cs.getPropertyValue('--lift').trim() || '0px';
  const fan = cs.getPropertyValue('--fan').trim() || '0deg';
  const mirror = cardEl.closest('.hand.theirs');
  const rest = mirror ? `translateY(calc(-1 * ${lift})) rotate(calc(-1 * ${fan}))` : `translateY(${lift}) rotate(${fan})`;
  cardEl.animate([
    { transform: `translate(${dx}px, ${dy}px) rotate(-18deg) scale(.45)`, opacity: .2, filter: 'brightness(1.8)' },
    { opacity: 1, offset: .35 },
    { transform: rest, opacity: 1, filter: 'brightness(1)' },
  ], { duration: 520, delay, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
}

// ------------------------------------------------------------ tooltips
// Any element with data-kw (a keyword or term id) or data-tip (free text, with data-tip-title)
// gets a styled tooltip on hover and keyboard focus. Delegated on the document, so re-rendered
// DOM needs no wiring. `describe(el)` turns an element into { icon, title, text, hint, color }.
let tipsInstalled = false;
let hideTip = () => {};
// Hide the tooltip now (call after re-rendering the DOM under a still pointer).
export const hideTooltip = () => hideTip();
export function installTooltips(describe) {
  if (tipsInstalled) return;
  tipsInstalled = true;
  let tip = null;
  let owner = null;
  let timer = 0;
  const hide = () => { clearTimeout(timer); timer = 0; tip?.remove(); tip = null; owner = null; };
  hideTip = hide;
  const show = el => {
    const info = describe(el);
    if (!info) return;
    hide();
    owner = el;
    // A card in the hand rises and grows on hover; wait for that and sit above the whole card.
    const handCard = el.closest('.hand.mine .card');
    const place = () => {
      if (owner !== el || !el.isConnected) return;
      tip = h('div', { class: 'tooltip', role: 'tooltip', style: { '--kw': info.color } },
        h('div', { class: 'tooltip-head' }, info.icon ? h('i', { 'aria-hidden': 'true' }, info.icon) : null, info.title),
        info.hint ? h('div', { class: 'tooltip-hint' }, info.hint) : null,
        h('div', { class: 'tooltip-text' }, info.text));
      document.body.append(tip);
      position(handCard ?? el);
    };
    if (handCard) timer = setTimeout(place, motionOK() ? 340 : 0); else place();
  };
  const position = anchor => {
    const r = rectOf(anchor);
    const w = tip.offsetWidth;
    const hgt = tip.offsetHeight;
    let left = r.left + r.width / 2 - w / 2;
    left = Math.max(8, Math.min(left, viewW() - w - 8));
    let top = r.top - hgt - 12;
    if (top < 8) { top = r.bottom + 12; tip.classList.add('below'); }
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
    tip.style.setProperty('--arrow-x', `${r.left + r.width / 2 - left}px`);
  };
  const target = e => (e.target instanceof Element ? e.target.closest('[data-kw],[data-tip]') : null);
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const el = target(e);
    if (el === owner) return;
    if (el) show(el); else hide();
  }, { passive: true });
  document.addEventListener('pointerout', e => {
    if (!owner) return;
    const to = e.relatedTarget instanceof Element ? e.relatedTarget.closest('[data-kw],[data-tip]') : null;
    if (to !== owner) hide();
  }, { passive: true });
  document.addEventListener('focusin', e => { const el = target(e); if (el) show(el); });
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', hide, { capture: true, passive: true });
  document.addEventListener('scroll', hide, { capture: true, passive: true });
  window.addEventListener('resize', hide);
}

// ------------------------------------------------------------ keyword callouts
// A punchy pill (icon, "FIRST STRIKE · Strikes first") that pops out above an element and floats
// away. `stack` offsets further callouts on the same element so they don't overlap.
export function keywordCallout(rect, { icon, name, text, color = '#ffc53d', delay = 0, stack = 0 } = {}) {
  if (!rect) return;
  const el = h('div', { class: 'callout', 'aria-hidden': 'true', style: { '--kw': color } },
    icon ? h('i', null, icon) : null,
    h('span', { class: 'callout-name' }, name),
    text ? h('small', null, text) : null);
  // Near the top edge (the enemy hero) the callout drops below the element instead.
  const below = rect.top - 60 - stack * 36 < 0;
  if (below) el.classList.add('below');
  el.style.left = `${rect.left + rect.width / 2}px`;
  el.style.top = below ? `${rect.bottom + 8 + stack * 36}px` : `${rect.top - 6 - stack * 36}px`;
  el.style.animationDelay = `${delay}ms`;
  document.body.append(el);
  // Keep the pill on screen: it is centred on the element, so clamp that centre.
  const half = el.offsetWidth / 2;
  const cx = Math.max(half + 8, Math.min(rect.left + rect.width / 2, viewW() - half - 8));
  el.style.left = `${cx}px`;
  setTimeout(() => el.remove(), (motionOK() ? 1700 : 1100) + delay);
}

// A coloured outline that flares out from an element, plus a short glow on the element itself.
export function flashRing(el, rect, color = '#ffc53d', delay = 0) {
  if (!rect) return;
  setTimeout(() => {
    if (motionOK()) {
      const f = h('div', { class: 'kw-flash', 'aria-hidden': 'true', style: { '--kw': color } });
      f.style.cssText += `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
      document.body.append(f);
      setTimeout(() => f.remove(), 900);
    }
    if (el && el.isConnected) {
      el.style.setProperty('--kw', color);
      el.classList.add('kw-lit');
      setTimeout(() => { el.classList.remove('kw-lit'); }, 900);
    }
  }, delay);
}
