/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * AMS-81: a receiver's fold-down to stereo, as four pair modules (1/2 … 7/8): a pan, a fader with its
 * channel's meter beside it, CH ON (the preset keys A–D and Lo/Ro, and the pair keys, sit on the receiver's
 * module). The router keeps each one's state (GET / POST /api/ams81) and calls these.
 */

import { INPUTS, RECEIVERS, SPEAKERS, CH_COLS } from './kit';
import { setDotName } from '../../src/views/xtm/lib/dot-name';
import type { ApiTarget } from '../../src/app/api-hover';
import { PG_CAP, installPgDefs } from '../../src/modules/pg-fader';
import { knobFaceSvg, installKnobDefs } from '../../src/modules/insert-rack';

/** A receiver's AMS-81 fold-down, as GET /api/ams81 reports it. */
export interface AmsMix { L: (number | null)[]; R: (number | null)[] }
/** live: the selected preset as it plays (the faders move it; holding the preset key stores it) */
export interface Ams81 { select: string; presets: Record<string, AmsMix>; live?: AmsMix; flow_id: string; streams?: Record<string, string> }
/** What the mixer shows for selection `sel`: a preset's live mix, a pair's own mix. */
export const amsMix = (a: Ams81 | undefined, sel: string): AmsMix | undefined =>
  a ? (AMS_PRESETS.includes(sel) && a.live && amsSel(a.select) === sel ? a.live : a.presets[sel]) : undefined;
export const AMS_PAIRS = ['1/2', '3/4', '5/6', '7/8'];
export const AMS_PRESETS = ['A', 'B', 'C', 'D'];
export const amsSel = (v: string) => (v === 'Lo/Ro' ? 'LoRo' : v);

/** AMS-81 per-side gains are -15…+15 dB or off; the mixer shows them as a level and a pan. */
export const AMS_MIN = -15, AMS_MAX = 15, FADER_OFF = -16;
/** Level (dB, null = off) and pan (-1 L … +1 R, constant power: centre is -3 dB a side) → L / R dB. */
export function panToLR(level: number | null, pan: number): [number | null, number | null] {
  if (level === null) return [null, null];
  const t = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
  const side = (g: number) => {
    const db = level + 20 * Math.log10(Math.max(g, 1e-9));
    return db < AMS_MIN ? null : Math.round(Math.min(AMS_MAX, db) * 10) / 10;
  };
  return [side(Math.cos(t)), side(Math.sin(t))];
}
/** L / R dB → level and pan (the inverse of panToLR). */
export function lrToPan(l: number | null, r: number | null): { level: number | null; pan: number } {
  if (l === null && r === null) return { level: null, pan: 0 };
  const lin = (d: number | null) => (d === null ? 0 : Math.pow(10, d / 20));
  const a = lin(l), b = lin(r);
  return { level: Math.round(20 * Math.log10(Math.hypot(a, b)) * 2) / 2, pan: Math.round(((Math.atan2(b, a) * 4) / Math.PI - 1) * 20) / 20 };
}

/**
 * Penny & Giles fader escutcheon, after WBS drawing B 12001 (P&G fader layout, 1979): a 1.59 × 7.50 in
 * matte black plate, silver lettering both sides of the slot, a countersunk screw top and bottom.
 * Drawn 159 × 750 (hundredths of an inch) at 1.2 px/mm (48 × 228 px), the scale the Elma knobs share. The scale follows this
 * fader: +15 at the top, 0, then attenuation 5, 10 and ∞ (off) at the bottom, as P&G print it.
 */
const PG_TOP = 120, PG_BOT = 630, PG_THUMB = 30;   // slot ends; half the cap's travel inset (9 px at 228 px tall)
const pgY = (db: number) =>
  PG_TOP + PG_THUMB + (1 - (db - FADER_OFF) / (AMS_MAX - FADER_OFF)) * (PG_BOT - PG_TOP - 2 * PG_THUMB);
export const PG_PLATE = (() => {
  const marks: [number, string][] = [[15, '+15'], [10, '+10'], [5, '+5'], [0, '0'], [-5, '5'], [-10, '10'], [FADER_OFF, '∞']];
  const text = marks.map(([db, t]) => {
    const y = pgY(db) + 10;
    return `<text x="34" y="${y}">${t}</text>`; // one scale, not the same twice (user: "less repeating")
  }).join('');
  return `<svg class="wr-pg-plate" viewBox="0 0 159 750" preserveAspectRatio="none" aria-hidden="true">`
    // no escutcheon plate or its screws (user, 2026-12-03): the fader sits straight on the module face
    + `<rect x="74" y="${PG_TOP}" width="11" height="${PG_BOT - PG_TOP}" rx="5.5" fill="#000"/>`
    + `<g fill="#d6d6d6" font-family="Helvetica, Arial, sans-serif" font-size="27" font-weight="600" letter-spacing="1" text-anchor="middle">${text}</g>`
    + `</svg>`;
})();
/**
 * Elma ø21 mm collet knob (020-4415, black) with its grey cap (040-4615, with line), seen from above at
 * 1.2 px/mm: 15 flutes round the skirt, the cap's line is the pointer. Drawn without ids (many on a page).
 */
export const ELMA_KNOB = (() => {
  const n = 15, R = 10.5, r = 9.6;
  let d = '';
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * 2 * Math.PI, a1 = ((i + 0.62) / n) * 2 * Math.PI, a2 = ((i + 1) / n) * 2 * Math.PI;
    const pt = (rad: number, a: number) => `${(rad * Math.sin(a)).toFixed(2)} ${(-rad * Math.cos(a)).toFixed(2)}`;
    d += `${i ? 'L' : 'M'}${pt(R, a0)} A${R} ${R} 0 0 1 ${pt(R, a1)} Q${pt(r - 0.4, (a1 + a2) / 2)} ${pt(R, a2)} `;
  }
  return `<svg class="wr-elma" viewBox="-11.5 -11.5 23 23" aria-hidden="true">`
    + `<circle r="11.2" fill="rgba(0,0,0,0.35)" cy="0.6"/>`
    + `<g class="wr-elma-rot"><path d="${d}Z" fill="#141414" stroke="#2c2c2c" stroke-width="0.4"/>`
    + `<circle r="8.75" fill="#0b0b0b"/><circle r="7.85" fill="#8e8e8e" stroke="#5a5a5a" stroke-width="0.4"/>`
    + `<path d="M0 -7.6 V-3.2" stroke="#1a1a1a" stroke-width="1.1" stroke-linecap="round"/></g>`
    + `<path d="M-6.6 -4.2 A7.85 7.85 0 0 1 4.6 -6.4" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="0.7" stroke-linecap="round"/>`
    + `<path d="M-9.6 -3.4 A10.2 10.2 0 0 1 -3.4 -9.6" fill="none" stroke="rgba(255,255,255,0.25)" stroke-width="0.6" stroke-linecap="round"/>`
    + `</svg>`;
})();
/** Pan -1 … +1 turns the knob -135° … +135°. */
const elmaSet = (t: HTMLInputElement) => t.closest<HTMLElement>('.wr-pan')?.style.setProperty('--rot', `${+t.value * 135}deg`);

/** Where the cap sits (0 bottom … 1 top) for a fader value. */
export const pgPos = (v: number) => (v - FADER_OFF) / (AMS_MAX - FADER_OFF);
const pgSet = (t: HTMLInputElement) => t.closest<HTMLElement>('.wr-pg')?.style.setProperty('--pos', String(pgPos(+t.value)));

/** One AMS-81 channel strip, built once (renderAms sets its values): the fader with the channel's meter
 *  right beside it (the host's micro POD-22 fills `data-meter-ch`), the pan, CH ON and the number. */
/* the M470F's P&G fader and the M462's knob (user, 2026-12-08: "should be the same faders and knobs as the eq M462 and
   the fader of the M470F"): src/modules/pg-fader.ts, insert-rack.ts knobFaceSvg; the scale is the AMS-81's own */
const AMS_SCALE = `<span class="pgf-scale" aria-hidden="true">${([[15, '+15'], [10, '+10'], [5, '+5'], [0, '0'], [-5, '5'], [-10, '10'], [FADER_OFF, '∞']] as [number, string][])
  .map(([db, t]) => `<b style="--at:${pgPos(db).toFixed(3)}"${t === '∞' ? ' class="pgf-inf"' : ''}>${t}</b>`).join('')}</span>`;
export const mixStrip = (c: number, meter: boolean) => `<div class="wr-mix-ch wr-mix-none" data-mix-ch="${c + 1}" data-on="">
  <span class="wr-mix-db"></span>
  <div class="wr-mix-fm"><div class="wr-pg pgf" style="--pos:${pgPos(FADER_OFF)}">${AMS_SCALE}<i class="pgf-slot" aria-hidden="true"></i>${PG_CAP}
    <input type="range" class="pgf-range wr-mix-fader" data-mix="lvl" min="${FADER_OFF}" max="${AMS_MAX}" step="0.5" value="${FADER_OFF}" aria-label="Channel ${c + 1} level" title="Channel ${c + 1} level (bottom = off; double-click: 0 dB)" disabled></div>${meter ? `<div class="wr-mix-meter" data-meter-ch="${c}" aria-hidden="true"></div>` : ''}</div>
  <div class="wr-pan wr-pan-ir" style="--rot:0deg">${knobFaceSvg('black')}
    <input type="range" class="wr-mix-pan" data-mix="pan" min="-1" max="1" step="0.05" value="0" aria-label="Channel ${c + 1} pan" title="Channel ${c + 1}: where it leaves, left … right (double-click: centre)" disabled></div>
  <button type="button" class="wr-chon" data-mix-on aria-pressed="false" aria-label="Channel ${c + 1} on" title="Channel ${c + 1} on / off" disabled><span>CH ON</span></button>
  <span class="wr-mix-n">${c + 1}</span>
</div>`;

/** A receiver's four AMS-81 pair modules (`meters`: the host fills each channel's meter). */
export function ams81Modules(idx: number, meters: boolean): string {
  const c = INPUTS[idx];
  return `<div class="wr-ams-grid wr-ams-split" data-ams-grid="${idx}">
        <div class="wr-mix"${meters ? ` data-rx-meters="${RECEIVERS[idx].rx}"` : ''} aria-label="${c.name} mix">${AMS_PAIRS.map((v, p) => `
          <section class="wbs-mod wr-ams-mod" aria-label="${c.name} AMS-81 ${v}">
            <!-- no white lettering at the foot (user, 2026-12-05: "this should not have the white silk screen") -->
            <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>AMS-81</span></div>
            <!-- pan on top, the fader with its channel's VU bar beside it, CH ON at the foot (user, 2026-12-03) -->
            <div class="wr-ams-strips">${[2 * p, 2 * p + 1].map((ch) => mixStrip(ch, !!meters)).join('')}</div>
          </section>`).join('')}</div>
        </div>`;
}

/** What the AMS-81s' keys, faders, pans and CH ONs reach in the router: its state and its calls. */
export interface Ams81Host {
  ams81(): Record<string, Ams81>;
  amsMem(): Record<string, { level: number; pan: number }>;
  rxChoice(): Record<number, string>;
  postAms(body: Record<string, unknown>): void;
  renderAms(): void;
  setReceiver(idx: number, streamId: string): void;
}

/** The AMS-81s' hands in the receivers tab `el`: presets (tap, hold), pairs, faders, pans, CH ON. */
export function wireAms81(el: HTMLElement, host: Ams81Host): void {
  installKnobDefs(); installPgDefs(); // the knobs' and the fader caps' gradients
  // AMS-81 presets A-D: a tap recalls the preset (its stored faders, CH ONs and pans); holding the
  // key stores what is playing now into it (the key flashes when it has taken it).
  const HOLD_MS = 700;
  let holdT = 0, held: HTMLElement | null = null;
  el.addEventListener('pointerdown', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.wr-ams-preset[data-ams-sel]');
    const row = b?.closest<HTMLElement>('[data-ams]');
    if (!b || !row || b.disabled) return;
    window.clearTimeout(holdT);
    held = null;
    holdT = window.setTimeout(() => {
      held = b;
      const idx = +row.dataset.ams!;
      b.classList.add('wr-ams-stored');
      window.setTimeout(() => b.classList.remove('wr-ams-stored'), 900);
      host.postAms({ slot: RECEIVERS[idx].slot, store: b.dataset.amsSel, stream: host.rxChoice()[idx] ?? '' }); // the stream goes with it
    }, HOLD_MS);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(ev, () => window.clearTimeout(holdT));
  el.addEventListener('contextmenu', (e) => { if ((e.target as HTMLElement).closest('.wr-ams-preset')) e.preventDefault(); });
  // AMS-81: a pair, a preset or Lo/Ro; a pair or preset opens its mixer (a fader and pan a channel)
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ams-sel]');
    const row = b?.closest<HTMLElement>('[data-ams]');
    if (!b || !row || b.disabled) return;
    if (held === b) { held = null; return; } // the hold stored it; the release is not a recall
    const idx = +row.dataset.ams!;
    const a = host.ams81()[RECEIVERS[idx].slot];
    if (a) a.select = b.dataset.amsSel!;
    host.renderAms();
    host.postAms({ slot: RECEIVERS[idx].slot, select: b.dataset.amsSel });
    // a preset brings back the stream it was stored on
    const stream = a?.streams?.[b.dataset.amsSel!];
    if (stream && stream !== host.rxChoice()[idx]) host.setReceiver(idx, stream);
  });
  // Mixer: a fader or pan moved → that channel's L / R gains (sent as the hand moves, ~15 a second)
  const sendMix = (t: HTMLInputElement) => {
    const strip = t.closest<HTMLElement>('[data-mix-ch]');
    const grid = t.closest<HTMLElement>('[data-ams-grid]');
    if (!strip || !grid) return;
    const idx = +grid.dataset.amsGrid!, ch = +strip.dataset.mixCh!;
    const a = host.ams81()[RECEIVERS[idx].slot];
    const preset = amsSel(a?.select ?? '');
    const mix = amsMix(a, preset);
    if (!mix) return;
    const lvl = +strip.querySelector<HTMLInputElement>('[data-mix="lvl"]')!.value;
    const pan = +strip.querySelector<HTMLInputElement>('[data-mix="pan"]')!.value;
    const val = strip.querySelector('.wr-mix-db');
    if (val) val.textContent = lvl <= FADER_OFF ? '' : `${lvl > 0 ? '+' : ''}${lvl}`;
    const memKey = `${RECEIVERS[idx].slot}|${preset}|${ch}`;
    if (strip.dataset.on !== '1') { host.amsMem()[memKey] = { level: lvl, pan }; return; }
    const [l, r] = panToLR(lvl <= FADER_OFF ? null : lvl, pan);
    for (const [side, db] of [['L', l], ['R', r]] as const) {
      if (mix[side][ch - 1] === db) continue;
      mix[side][ch - 1] = db;
      host.postAms({ slot: RECEIVERS[idx].slot, preset: a!.select === 'Lo/Ro' ? 'LoRo' : a!.select, side, ch, db });
    }
  };
  let mixTimer = 0;
  el.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (!t.dataset?.mix) return;
    if (t.dataset.mix === 'lvl') pgSet(t); else elmaSet(t);
    window.clearTimeout(mixTimer);
    mixTimer = window.setTimeout(() => sendMix(t), 60);
  });
  // Double-click a pan to centre it, a fader to 0 dB
  el.addEventListener('dblclick', (e) => {
    const t = e.target as HTMLInputElement;
    if (!t.dataset?.mix) return;
    t.value = '0';
    if (t.dataset.mix === 'lvl') pgSet(t); else elmaSet(t);
    sendMix(t);
  });
  // CH ON: the lit lamp passes the channel; dark mutes it and keeps the fader and pan for its return
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-mix-on]');
    const strip = b?.closest<HTMLElement>('[data-mix-ch]');
    const grid = b?.closest<HTMLElement>('[data-ams-grid]');
    if (!b || !strip || !grid || b.disabled) return;
    const idx = +grid.dataset.amsGrid!, ch = +strip.dataset.mixCh!;
    const a = host.ams81()[RECEIVERS[idx].slot];
    const preset = amsSel(a?.select ?? '');
    const mix = amsMix(a, preset);
    if (!mix) return;
    const memKey = `${RECEIVERS[idx].slot}|${preset}|${ch}`;
    const fader = strip.querySelector<HTMLInputElement>('[data-mix="lvl"]')!;
    const panEl = strip.querySelector<HTMLInputElement>('[data-mix="pan"]')!;
    let l: number | null = null, r: number | null = null;
    if (strip.dataset.on === '1') {
      host.amsMem()[memKey] = { level: +fader.value, pan: +panEl.value };
    } else {
      // Back where it was; a fader left at the bottom comes back at 0 dB
      const lvl = +fader.value <= FADER_OFF ? 0 : +fader.value;
      fader.value = String(lvl);
      pgSet(fader);
      [l, r] = panToLR(lvl, +panEl.value);
      delete host.amsMem()[memKey];
    }
    const on = l !== null || r !== null;
    strip.dataset.on = on ? '1' : '';
    b.classList.toggle('lit', on);
    b.setAttribute('aria-pressed', String(on));
    for (const [side, db] of [['L', l], ['R', r]] as const) {
      if (mix[side][ch - 1] === db) continue;
      mix[side][ch - 1] = db;
      host.postAms({ slot: RECEIVERS[idx].slot, preset: a!.select === 'Lo/Ro' ? 'LoRo' : a!.select, side, ch, db });
    }
  });
}

/** AMS-81 rows: the lit selection, pairs past the stream's channels dark, the preset's mix grid. */
export function renderAms81(
  rxEl: HTMLElement | null,
  ams81: Record<string, Ams81>,
  rxStatus: Record<number, { active: boolean; channels?: number; labels?: string[] }>,
  amsMem: Record<string, { level: number; pan: number }>,
): void {
  for (const k of Object.keys(RECEIVERS)) {
    const idx = +k;
    const row = rxEl?.querySelector<HTMLElement>(`[data-ams="${idx}"]`);
    const grid = rxEl?.querySelector<HTMLElement>(`[data-ams-grid="${idx}"]`);
    if (!row || !grid) continue;
    const a = ams81[RECEIVERS[idx].slot];
    const sel = amsSel(a?.select ?? '');
    const st = rxStatus[idx];
    const chs = st?.active && st.channels ? st.channels : 8;
    // each channel's name on its screen (user, 2026-12-04: "red dot matrix channel name … changes as needed"): the
    // stream's own labels when the TAP has them, else the speakers of a 5.1 / 7.1, else CH n
    grid.querySelectorAll<HTMLElement>('[data-mix-ch]').forEach((strip) => {
      const c = +strip.dataset.mixCh! - 1;
      // the second of a pair against the right of its screen (user, 2026-12-05: "the ch two should be right justified")
      setDotName(strip.querySelector('.wr-mix-n'), (c < chs && (st?.labels?.[c] || SPEAKERS[chs]?.[c])) || `CH ${c + 1}`, CH_COLS, 'yellow', 1, c % 2 ? 'right' : 'left');
    });
    row.querySelectorAll<HTMLButtonElement>('[data-ams-sel]').forEach((b) => {
      const v = b.dataset.amsSel!;
      const pair = AMS_PAIRS.indexOf(v);
      b.disabled = !a || (pair >= 0 && 2 * pair + 1 > chs);
      b.classList.toggle('active', v === sel);
      b.setAttribute('aria-pressed', String(v === sel));
    });
    // The eight strips stay (their meters run); a pair's two channels or a preset's eight take the
    // hand, the rest are dark. Lo/Ro is a fixed fold: every fader dark.
    const mix = amsMix(a, sel);
    const mixEl = grid.querySelector<HTMLElement>('.wr-mix');
    if (!mixEl || mixEl.contains(document.activeElement)) continue;
    const pair = AMS_PAIRS.indexOf(sel);
    const chans = !mix ? [] : pair >= 0 ? [2 * pair, 2 * pair + 1] : Array.from({ length: 8 }, (_, c) => c);
    const slot = RECEIVERS[idx].slot;
    const key = JSON.stringify([sel, mix ?? null, chs, chans.map((c) => amsMem[`${slot}|${sel}|${c + 1}`] ?? null)]);
    if (grid.dataset.key === key) continue;
    grid.dataset.key = key;
    mixEl.setAttribute('aria-label', `${sel} mix`);
    mixEl.querySelectorAll<HTMLElement>('[data-mix-ch]').forEach((strip) => {
      const c = +strip.dataset.mixCh! - 1;
      const live = chans.includes(c) && c < chs;
      const got = mix ? lrToPan(mix.L[c], mix.R[c]) : { level: null, pan: 0 };
      const on = got.level !== null;
      // A dark channel shows where its fader was left (CH ON brings it back there)
      const mem = on ? null : amsMem[`${slot}|${sel}|${c + 1}`];
      const level = on ? got.level : mem && mem.level > FADER_OFF ? mem.level : null;
      const pan = on ? got.pan : mem ? mem.pan : got.pan;
      const lvl = level === null ? FADER_OFF : Math.max(AMS_MIN, Math.min(AMS_MAX, level));
      strip.classList.toggle('wr-mix-none', !live);
      strip.dataset.on = on ? '1' : '';
      strip.querySelector('.wr-mix-db')!.textContent = level === null || !live ? '' : `${lvl > 0 ? '+' : ''}${lvl}`;
      const fader = strip.querySelector<HTMLInputElement>('[data-mix="lvl"]')!;
      const panEl = strip.querySelector<HTMLInputElement>('[data-mix="pan"]')!;
      const chon = strip.querySelector<HTMLButtonElement>('[data-mix-on]')!;
      fader.value = String(lvl);
      panEl.value = String(pan);
      pgSet(fader);
      elmaSet(panEl);
      fader.disabled = panEl.disabled = chon.disabled = !live;
      chon.classList.toggle('lit', on && live);
      chon.setAttribute('aria-pressed', String(on && live));
    });
  }
}

/** The API card for an AMS-81 key, fader, pan or CH ON of receiver row `idx` (`a`: its fold-down). */
export function amsApiOf(h: HTMLElement, idx: number, a: Ams81 | undefined): ApiTarget | null {
  const slot = RECEIVERS[idx].slot;
  const module = 'AMS-81 Fold-down';
  const does = `${INPUTS[idx].tag} ${INPUTS[idx].name}: the received channels folded to stereo (MXL flow ${RECEIVERS[idx].flow})`;
  if (h.matches('button[data-ams-sel]')) {
    const v = h.dataset.amsSel!;
    return {
      module, does, control: v === 'LoRo' ? 'Lo/Ro' : AMS_PRESETS.includes(v) ? `PRESET ${v}` : `PAIR ${v}`, value: a ? (amsSel(a.select) === v ? 'selected' : 'off') : '—',
      range: AMS_PRESETS.includes(v) ? `tap: select; hold: {slot, store: "${v}", stream} stores what plays` : '1/2 | 3/4 | 5/6 | 7/8 | A–D | LoRo',
      method: 'POST', path: '/api/ams81', body: { slot, select: v }, read: `/api/ams81 → ${slot}.select`,
    };
  }
  const kind = h.matches('input[data-mix="lvl"]') ? 'lvl' : h.matches('input[data-mix="pan"]') ? 'pan' : h.matches('button[data-mix-on]') ? 'on' : '';
  const strip = h.closest<HTMLElement>('[data-mix-ch]');
  if (!kind || !strip || !a) return null;
  const ch = +strip.dataset.mixCh!;
  const sel = amsSel(a.select);
  const preset = a.select === 'Lo/Ro' ? 'LoRo' : a.select;
  const lvl = +strip.querySelector<HTMLInputElement>('[data-mix="lvl"]')!.value;
  const pan = +strip.querySelector<HTMLInputElement>('[data-mix="pan"]')!.value;
  const on = strip.dataset.on === '1';
  // what the hand sends: the fader and pan as they stand; CH ON the other way round
  const [l, r] = kind === 'on'
    ? (on ? [null, null] : panToLR(lvl <= FADER_OFF ? 0 : lvl, pan))
    : panToLR(lvl <= FADER_OFF ? null : lvl, pan);
  const fmt = (v: number | null) => (v === null ? 'off' : `${v > 0 ? '+' : ''}${v} dB`);
  const value = kind === 'lvl' ? (lvl <= FADER_OFF ? 'off' : fmt(lvl)) : kind === 'pan' ? (pan === 0 ? 'centre' : `${pan < 0 ? 'L' : 'R'} ${Math.abs(pan)}`) : on ? 'on' : 'off';
  const field = AMS_PRESETS.includes(sel) ? 'live' : `presets["${sel}"]`;
  return {
    module, does, control: `CH ${ch} ${kind === 'lvl' ? 'LEVEL' : kind === 'pan' ? 'PAN' : 'ON'}`, value,
    range: `db −15 … +15 or null (off), one POST a side: L ${fmt(l)}, R ${fmt(r)}${!on && kind !== 'on' ? '; CH off: kept in the page until CH ON' : ''}`,
    method: 'POST', path: '/api/ams81', body: { slot, preset, side: 'L', ch, db: l },
    read: `/api/ams81 → ${slot}.${field}.L[${ch - 1}]`,
  };
}
