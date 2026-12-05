/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * Web Router — Ward-Beck Systems browser routing console.
 *
 *   One grid: each input row starts with its strip (name · level · VU ·
 *   always listening, click to play) followed by its crosspoints; the bottom row holds each
 *   output's name · VU · level · -20 dB. A crosspoint is the mute: there
 *   are no separate mute or "to speakers" buttons.
 *
 * The router owns the POD-33 and ABB-1 generator state (CH 3 / CH 4 engage
 * them), but not their control panels: a host can build those against
 * setPod33 / setPod33Config / setBitBuddy / setBitBuddyConfig / onChange.
 *
 * 9 inputs × 10 outputs. CH 8 / CH 9 are dedicated receivers: the TAP joins the
 * chosen network (AES67 / RAVENNA / SAP) or MoIP stream into its own MXL ring.
 */

import {
  type BrowserTabInfo,
  DEFAULT_BITBUDDY_CONFIG,
  DEFAULT_POD33_CONFIG,
  type BitBuddyConfig,
  type Pod33Config,
  type RouterChannel,
  type WebRouterAudio,
  type WebRouterLevels,
  type WebRouterOptions,
} from './types';
import { PIVOT_L, PIVOT_R, PIVOT_Y, clampDb, renderArtMeterPair, renderMeterPair, vuDbToAngle, artTemplate, type MeterArt } from './vu-meter';
import { HwOutputs } from './hw-outputs';
import { setDotName, setDotAlarm, clearDotAlarm } from '../../src/views/xtm/lib/dot-name';
import { registerApiHover, type ApiTarget } from '../../src/app/api-hover';
import { shownFrames, shownEvery, isShown } from '../../src/modules/visible-loop';
import type { RouterLink } from './types';

export const INPUTS: RouterChannel[] = [
  { tag: 'CH 1', name: 'Soundcard In', sub: 'Mic / Line In', pill: 'mic' },
  { tag: 'CH 2', name: 'Browser Tab', sub: 'Shared tab audio (getDisplayMedia)', pill: 'sys' },
  // POD-33: one unit, its four rear AES outputs (one ENGAGE powers all four)
  { tag: 'CH 3', name: 'POD-33 REF 1', sub: 'POD-33 reference tone 1 (align to a loudness standard)', pill: 'pod' },
  { tag: 'CH 4', name: 'POD-33 REF 2', sub: 'POD-33 reference tone 2 (align to a loudness standard)', pill: 'pod' },
  { tag: 'CH 5', name: 'POD-33 REF 3', sub: 'POD-33 reference tone 3 (align to a loudness standard)', pill: 'pod' },
  { tag: 'CH 6', name: 'POD-33 REF 4', sub: 'POD-33 reference tone 4 (align to a loudness standard)', pill: 'pod' },
  { tag: 'CH 7', name: 'Bit Buddy', sub: 'ABS-1 Bit Spitter', pill: 'abb' },
  // Dedicated receivers: the TAP joins the stream (RTP from its SAP SDP) into its own MXL ring
  { tag: 'CH 8', name: 'Network', sub: 'AES67 / RAVENNA / SAP stream received by the TAP, folded to stereo by its AMS-81 (MXL flow wbs-network-ams81)', pill: 'net' },
  { tag: 'CH 9', name: 'MoIP', sub: 'MoIP stream received by the TAP, folded to stereo by its AMS-81 (MXL flow wbs-moip-ams81)', pill: 'moip' },
];

/** Receiver rows: TAP receiver slot, the flow played and metered (its AMS-81 stereo fold-down)
 *  and the full multichannel flow it receives (the Receivers tab's ring eye). */
export const RECEIVERS: Record<number, { slot: 'network' | 'moip'; flow: string; rx: string }> = {
  7: { slot: 'network', flow: 'wbs-network-ams81', rx: 'wbs-network-rx' },
  8: { slot: 'moip', flow: 'wbs-moip-ams81', rx: 'wbs-moip-rx' },
};

/** A receiver's AMS-81 fold-down, as GET /api/ams81 reports it. */
interface AmsMix { L: (number | null)[]; R: (number | null)[] }
/** live: the selected preset as it plays (the faders move it; holding the preset key stores it) */
interface Ams81 { select: string; presets: Record<string, AmsMix>; live?: AmsMix; flow_id: string; streams?: Record<string, string> }
/** What the mixer shows for selection `sel`: a preset's live mix, a pair's own mix. */
const amsMix = (a: Ams81 | undefined, sel: string): AmsMix | undefined =>
  a ? (AMS_PRESETS.includes(sel) && a.live && amsSel(a.select) === sel ? a.live : a.presets[sel]) : undefined;
const AMS_PAIRS = ['1/2', '3/4', '5/6', '7/8'];
const AMS_PRESETS = ['A', 'B', 'C', 'D'];
const amsSel = (v: string) => (v === 'Lo/Ro' ? 'LoRo' : v);
const isRxRow = (i: number) => RECEIVERS[i] !== undefined;

/** AMS-81 per-side gains are -15…+15 dB or off; the mixer shows them as a level and a pan. */
const AMS_MIN = -15, AMS_MAX = 15, FADER_OFF = -16;
/** Level (dB, null = off) and pan (-1 L … +1 R, constant power: centre is -3 dB a side) → L / R dB. */
function panToLR(level: number | null, pan: number): [number | null, number | null] {
  if (level === null) return [null, null];
  const t = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
  const side = (g: number) => {
    const db = level + 20 * Math.log10(Math.max(g, 1e-9));
    return db < AMS_MIN ? null : Math.round(Math.min(AMS_MAX, db) * 10) / 10;
  };
  return [side(Math.cos(t)), side(Math.sin(t))];
}
/** L / R dB → level and pan (the inverse of panToLR). */
function lrToPan(l: number | null, r: number | null): { level: number | null; pan: number } {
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
const PG_PLATE = (() => {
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
const ELMA_KNOB = (() => {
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
const pgPos = (v: number) => (v - FADER_OFF) / (AMS_MAX - FADER_OFF);
const pgSet = (t: HTMLInputElement) => t.closest<HTMLElement>('.wr-pg')?.style.setProperty('--pos', String(pgPos(+t.value)));

/** One AMS-81 channel strip, built once (renderAms sets its values): the fader with the channel's meter
 *  right beside it (the host's micro POD-22 fills `data-meter-ch`), the pan, CH ON and the number. */
const mixStrip = (c: number, meter: boolean) => `<div class="wr-mix-ch wr-mix-none" data-mix-ch="${c + 1}" data-on="">
  <span class="wr-mix-db"></span>
  <div class="wr-mix-fm"><div class="wr-pg" style="--pos:${pgPos(FADER_OFF)}">${PG_PLATE}<span class="wr-pg-cap" aria-hidden="true"></span>
    <input type="range" class="wr-mix-fader" data-mix="lvl" min="${FADER_OFF}" max="${AMS_MAX}" step="0.5" value="${FADER_OFF}" aria-label="Channel ${c + 1} level" title="Channel ${c + 1} level (bottom = off; double-click: 0 dB)" disabled></div>${meter ? `<div class="wr-mix-meter" data-meter-ch="${c}" aria-hidden="true"></div>` : ''}</div>
  <div class="wr-pan" style="--rot:0deg">${ELMA_KNOB}
    <input type="range" class="wr-mix-pan" data-mix="pan" min="-1" max="1" step="0.05" value="0" aria-label="Channel ${c + 1} pan" title="Channel ${c + 1}: where it leaves, left … right (double-click: centre)" disabled></div>
  <button type="button" class="wr-chon" data-mix-on aria-pressed="false" aria-label="Channel ${c + 1} on" title="Channel ${c + 1} on / off" disabled><span>CH ON</span></button>
  <span class="wr-mix-n">${c + 1}</span>
</div>`;

/** A stream the TAP heard announced (SAP), as offered in a receiver's picker. */
/** A stream a receiver can listen to: an announced AES67 session (id = session name, addr = multicast)
 *  or an MXL audio flow from any domain (id = `mxl:<flow_id>`, addr = the domain, age / active from the TAP). */
export interface RxStream { id: string; name: string; addr: string; mxl?: boolean; age?: string; idle?: boolean }

/** A writer's age, compactly: 45s · 29m · 12h · 3d. */
const shortAge = (sec: number): string =>
  sec < 60 ? `${Math.floor(sec)}s` : sec < 3600 ? `${Math.floor(sec / 60)}m` : sec < 86400 ? `${Math.floor(sec / 3600)}h` : `${Math.floor(sec / 86400)}d`;

/**
 * Destinations, by what they really are: the meter's four INPUT buttons (MTR), the sound card
 * outputs (HW), and MXL flows written to /dev/shm (MXL: to disk, not an output).
 */
export const OUTPUTS: RouterChannel[] = [
  // The meter's four INPUT buttons: one source each
  { tag: 'MTR 1', name: 'Meter Input 1', sub: 'XTM-4 INPUT 1 button', pill: 'mtr' },
  { tag: 'MTR 2', name: 'Meter Input 2', sub: 'XTM-4 INPUT 2 button', pill: 'mtr' },
  { tag: 'MTR 3', name: 'Meter Input 3', sub: 'XTM-4 INPUT 3 button', pill: 'mtr' },
  { tag: 'MTR 4', name: 'Meter Input 4', sub: 'XTM-4 INPUT 4 button', pill: 'mtr' },
  { tag: 'HW 1', name: 'Monitor 1 / Speakers', sub: 'Sound card out (ALSA)', pill: 'hw' },
  { tag: 'HW 2', name: 'Studio Cue / HP', sub: 'Sound card out (control room listen)', pill: 'hw' },
  // The four Transmitters
  { tag: 'MXL67-1', name: 'Repeater', sub: 'MXL flow wbs-flow-master-stereo, 5.1 (the routed mix, L R C LFE Ls Rs) → /dev/shm/mxl', pill: 'mxl' },
  { tag: 'MXL67-2', name: 'POD-33 1 kHz', sub: 'MXL flow POD-33-1kHz-Reference, 5.1 (the line-up on all six) → /dev/shm/mxl', pill: 'mxl' },
  { tag: 'MXL67-3', name: 'POD-33 400 / 100 Hz', sub: 'MXL flow wbs-flow-ref-tone-low, 5.1, 400 or 100 Hz on all six (click the name to switch) → /dev/shm/mxl', pill: 'mxl' },
  { tag: 'MXL67-4', name: 'Bit Spitter', sub: 'MXL flow wbs-flow-bit-spitter, 5.1 (all six) → /dev/shm/mxl', pill: 'mxl' },
  // Loop outs: the receivers' stereo fold-downs sent on again
  { tag: 'MXL67-5', name: 'Network loop out', sub: 'MXL flow wbs-network-ams81 (CH 8 Network, its AMS-81: the mix on L / R, Lo/Ro passes 5.1) → AES67', pill: 'mxl' },
  { tag: 'MXL67-6', name: 'MoIP loop out', sub: 'MXL flow wbs-moip-ams81 (CH 9 MoIP, its AMS-81: the mix on L / R, Lo/Ro passes 5.1) → AES67', pill: 'mxl' },
];

const SHORT_OUT = ['Input 1', 'Input 2', 'Input 3', 'Input 4', 'Speakers', 'Cue/HP', 'Repeater', '1 kHz', '400 Hz', 'Bit Spitter', 'Network out', 'MoIP out'];

/** The MXL flow each transmitter column writes (MXL 3 follows its 400 / 100 Hz switch). */
/** Each transmitter column's MXL flow (exported: other racks offer the router's outputs by these names). */
export const MXL_FLOW: Record<number, string> = {
  6: 'wbs-flow-master-stereo',
  7: 'wbs-flow-ref-tone',
  8: 'wbs-flow-ref-tone-low', // 400 or 100 Hz (its switch)
  9: 'wbs-flow-bit-spitter',
  10: 'wbs-network-ams81',
  11: 'wbs-moip-ams81',
};

/** Column indices with special meaning. */
const METERS = 4; // columns 0-3: Meter Input 1-4
/** A name's screen: 16 characters (a longer one scrolls when its strip is selected); a channel's, 6. */
const NAME_COLS = 16;
/** the M498's screens: fewer, bigger characters (user, 2026-12-05: "I want the text larger and easier to read"); longer scrolls */
const FAN_COLS = 12;
/** a channel's label: 8 characters, yellow (user, 2026-12-05: "this is a label it should be larger 8 chars and yellow") */
const CH_COLS = 8;
const OUT_SPEAKERS = 4;
const OUT_CUE = 5;
/** The grid's columns: the Speakers (HW 1) and Cue/HP (HW 2) are chosen on their M475As now (user,
 *  2026-12-01: "it should go via the knobs in the M475A"); their matrix columns stay underneath. */
const GRID_COLS = OUTPUTS.map((_, i) => i).filter((i) => i !== OUT_SPEAKERS && i !== OUT_CUE);
/**
 * Two outputs to a module (user, 2026-12-03): the first's VU at the top, the second's at the bottom, their
 * crosspoints side by side; a wire runs up to the first and down to the second. Half as many modules.
 */
const GRID_PAIRS: [number, number][] = GRID_COLS.reduce<[number, number][]>((a, c, i) => (i % 2 ? a : [...a, [c, GRID_COLS[i + 1] ?? -1]]), []);
/** Which half of its module an output's column is: 'a' (top meter, left keys) or 'b' (bottom meter, right keys). */
const PAIR_SIDE = (col: number): 'a' | 'b' => (GRID_COLS.indexOf(col) % 2 ? 'b' : 'a');
const OUT_REPEATER = 6;
const OUT_POD33 = 7;
const OUT_POD33_LOW = 8; // 400 / 100 Hz, switchable
const OUT_BITS = 9;
const OUT_NET_LOOP = 10;
const OUT_MOIP_LOOP = 11;
const IN_POD33 = 2; // POD-33 REF 1; REF 2-4 are the next three rows
const POD33_OUTS = 4;
const IN_BITBUDDY = IN_POD33 + POD33_OUTS;
const IN_TAB = 1;
const IN_SOUNDCARD = 0;
/** Channel names by layout: 5.1, 7.1, 7.1.4 (Atmos bed); other counts by number. */
const SPEAKERS: Record<number, string[]> = {
  6: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'],
  8: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs', 'Lrs', 'Rrs'],
  12: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs', 'Lrs', 'Rrs', 'Ltf', 'Rtf', 'Ltr', 'Rtr'],
};
const isPod33Row = (i: number) => i >= IN_POD33 && i < IN_POD33 + POD33_OUTS;

const FLOW_MASTER = 'wbs-flow-master-stereo';
const FLOW_TONE = 'wbs-flow-ref-tone';
const FLOW_BITS = 'wbs-flow-bit-spitter';

const PRESETS_4ROW: Record<string, { matrix: boolean[][]; select?: number }> = {
  broadcast: {
    select: 1,
    matrix: [
      [false, false, false, false, false, false, false, false, false, false],
      [false, false, false, false, true, false, false, false, false, false],
      [false, false, false, false, true, false, false, true, false, false],
      [false, false, false, false, true, false, false, false, false, true],
    ],
  },
  pod33: {
    select: 2,
    matrix: [
      [false, false, false, false, false, false, false, false, false, false],
      [false, false, false, false, true, false, false, false, false, false],
      [false, false, false, false, true, true, true, true, false, false],
      [false, false, false, false, true, false, false, false, false, true],
    ],
  },
  bitbuddy: {
    select: 3,
    matrix: [
      [false, false, false, false, false, false, false, false, false, false],
      [false, false, false, false, true, false, false, false, false, false],
      [false, false, false, false, true, false, false, true, false, false],
      [false, false, false, false, true, true, true, false, false, true],
    ],
  },
  all: {
    matrix: Array.from({ length: 4 }, () => [false, false, false, false, true, false, false, true, false, true]),
  },
};

/** Presets are written with one POD-33 row; AES1 takes its routes, AES2-4 start unrouted. */
const expandPod33 = (m: boolean[][]): boolean[][] => [
  ...m.slice(0, IN_POD33 + 1),
  ...Array.from({ length: POD33_OUTS - 1 }, () => new Array(m[0].length).fill(false)),
  ...m.slice(IN_POD33 + 1),
];
const toRow = (r: number | undefined) => (r === undefined || r <= IN_POD33 ? r : r + POD33_OUTS - 1);
/** …and the receiver rows start unrouted. */
const withRx = (m: boolean[][]): boolean[][] => [...m, ...Object.keys(RECEIVERS).map(() => new Array(m[0].length).fill(false))];
const PRESETS: Record<string, { matrix: boolean[][]; select?: number }> = Object.fromEntries(
  Object.entries(PRESETS_4ROW).map(([k, p]) => [k, { matrix: withRx(expandPod33(p.matrix)), select: toRow(p.select) }]),
);

const cloneMatrix = (m: boolean[][]) => m.map((row) => [...row, ...new Array(Math.max(0, OUTPUTS.length - row.length)).fill(false)]);

export class WebRouter {
  readonly container: HTMLElement;
  private audio: WebRouterAudio | null;
  private daemonUrl: string;
  private hw: HwOutputs | null = null;
  private onFlowHint?: (flowId: string) => void;
  private onOpenFlow?: (flowId: string) => void;
  private onOpenReceivers?: () => void;
  private onMeterInput?: (meter: number, input: number) => void;
  private onPlayFlow?: (flowId: string) => void;
  /** Streams the TAP has heard announced, offered on CH 8 / CH 9. */
  rxStreams: RxStream[] = [];
  /** Every MXL audio flow in every domain (nested ones too), offered as well. */
  rxMxl: RxStream[] = [];
  /** The point on the meters (GET /api/testpoint), as `kind|ref`. */
  private meterPoint = '';
  private rxAll(): RxStream[] { return [...this.rxStreams, ...this.rxMxl]; }
  /** What each receiver row is set to (stream id) and the TAP's word on it. */
  rxChoice: Record<number, string> = {};
  rxStatus: Record<number, { active: boolean; kind?: string; status?: string; error?: string | null; hint?: string | null; source?: string; ref?: string; channels?: number; labels?: string[] }> = {};
  /** AMS-81 fold-down per receiver slot, and which rows show their preset's mix grid */
  private ams81: Record<string, Ams81> = {};
  /** Where a switched-off channel's fader and pan were (slot|preset|ch), so CH ON brings it back as it was */
  private amsMem: Record<string, { level: number; pan: number }> = {};
  private rxKey = '';

  /** Rows = inputs, columns = outputs. Soundcard is kept off the speakers to avoid feedback. */
  matrix: boolean[][] = cloneMatrix(PRESETS.broadcast.matrix);
  /** Speakers and Cue/HP start muted so nothing the page hears loops back out of it. */
  outMutes: boolean[] = OUTPUTS.map((_, i) => i === OUT_SPEAKERS || i === OUT_CUE);
  outDims: boolean[] = new Array(OUTPUTS.length).fill(false);
  /** Speaker (HW 1) level 0…1: the strip's fader, shared with Settings → Monitor Volume. */
  speakerLevel = 0.7;
  activeInput = 1; // Browser Tab
  /** Router input on each meter INPUT button (1-4), or null when it plays something else. */
  meterInputs: (number | null)[] = [0, 1, 2, 3];

  pod33Config: Pod33Config = { ...DEFAULT_POD33_CONFIG };
  /**
   * The POD-33's four rear AES outputs (CH 3-6), each with its own frequency, level and
   * channel / phase; the reference lock is the unit's, shared. pod33Config is the output
   * being played (pod33Out).
   */
  pod33Outputs: Pick<Pod33Config, 'freq' | 'freqR' | 'levelDb' | 'channelMode' | 'beep' | 'beepLeft' | 'pps'>[] = Array.from({ length: POD33_OUTS }, () => ({
    freq: DEFAULT_POD33_CONFIG.freq, levelDb: DEFAULT_POD33_CONFIG.levelDb, channelMode: DEFAULT_POD33_CONFIG.channelMode,
  }));
  pod33Out = 0;
  bitBuddyConfig: BitBuddyConfig = { ...DEFAULT_BITBUDDY_CONFIG };
  pod33Engaged = false;
  /** MXL 3 transmits POD-33 400 Hz or 100 Hz. */
  pod33LowHz: 400 | 100 = 400;
  bitBuddyEngaged = false;
  /**
   * ABB-1 Bit Buddy has one home: the TAP daemon. While it answers, the daemon is the only
   * generator and its state is the shared control every page reflects; the browser generator
   * only plays when no daemon is reachable.
   */
  private daemonOnline = false;
  private daemonTimer: number | null = null;
  /** Last local Bit Buddy change: polls just after it may predate the daemon applying it. */
  private bbLocalAt = 0;

  private needles: { inL: Element[]; inR: Element[]; inP: Element[]; outL: Element[]; outR: Element[]; outP: Element[] } = { inL: [], inR: [], inP: [], outL: [], outR: [], outP: [] };
  private built = false;
  private rxIdle = 0;
  private kickTimers: number[] = [];
  /** Each output's last meter reading [L, R] in VU dB (the hardware tab shows HW 1 / HW 2). */
  private outDb: [number, number][] = [];
  /** Own tabs, mounted by the host: the receivers (Network, MoIP) and the hardware grid. */
  private rxEl: HTMLElement | null = null;
  private hwEl: HTMLElement | null = null;
  private tabKey = '';
  private wasExternal = false;
  /** the tab's origin, rate and level as a line under its name: gone (user, 2026-12-04: "a mouse over detail", keep the screen clean); the strip's title carries it */
  private tabInfoEl: Element | null = null;
  private tabPeak = -120;
  private listeners = new Set<(router: WebRouter) => void>();
  private wireObserver: ResizeObserver | null = null;
  private cueOn = false;
  private rxStartedAt: Record<number, number> = {};
  /** Each input's own level (VU dB L, R), heard all the time: TAP flows and the sound card. */
  private srcDb: Record<number, [number, number]> = {};
  /** Every channel a row's stream carries (dBFS RMS → VU), when it has more than two: the Network and MoIP
   *  receivers' streams before the AMS-81 folds them (think 5.1 / N channels, user 2026-12-03) */
  private srcCh: Record<number, number[]> = {};
  private srcAt = 0;
  private srcBusy = false;
  private scProbe: { ctx: AudioContext; an: AnalyserNode[]; stream: MediaStream; id: string } | null = null;
  private scBuf = new Float32Array(2048);
  private scOpening = false;
  private scDenied = false;
  /** CH 1: the sound card input it plays ('' = the default input), remembered per browser. */
  scDevice = '';
  private scInputs: { id: string; label: string }[] = [];
  private meterArt?: () => MeterArt | null;
  /** The host's meter, once it exists: every strip shows it in miniature. */
  private art: MeterArt | null = null;
  private artTries = 0;
  /** The host meter element the strip copies were made from (a rebuild replaces it). */
  private artSrc: Element | null = null;
  private wireFrame = 0;
  /** The API card's resolver is registered once, however often the router is mounted again. */
  private apiHover = false;

  constructor(container: HTMLElement, opts: WebRouterOptions = {}) {
    this.container = container;
    this.audio = opts.audio ?? null;
    this.daemonUrl = (opts.daemonUrl ?? 'http://localhost:8467').replace(/\/$/, '');
    this.onFlowHint = opts.onFlowHint;
    this.onOpenFlow = opts.onOpenFlow;
    this.onOpenReceivers = opts.onOpenReceivers;
    this.onMeterInput = opts.onMeterInput;
    this.onPlayFlow = opts.onPlayFlow;
    this.meterArt = opts.meterArt;
    try { this.rxChoice = JSON.parse(localStorage.getItem('wr.rxChoice') || '{}') || {}; } catch { /* private window */ }
    try { this.scDevice = localStorage.getItem('wr.scDevice') || ''; } catch { /* private window */ }
    this.setMeterInputs(this.meterInputs);
    this.exclusive(PRESETS.broadcast.select); // one input per output from the start
  }

  /** Render the router into its container and wire events. */
  mount(): this {
    this.container.innerHTML = this.renderHtml();
    this.dotNames(this.container);
    const q = (sel: string) => this.container.querySelector(sel) as Element;
    this.needles = {
      inL: INPUTS.map((_, i) => q(`#wrInNeedleL${i}`)),
      inR: INPUTS.map((_, i) => q(`#wrInNeedleR${i}`)),
      outL: OUTPUTS.map((_, i) => q(`#wrOutNeedleL${i}`)),
      outR: OUTPUTS.map((_, i) => q(`#wrOutNeedleR${i}`)),
      inP: INPUTS.map((_, i) => q(`#wrInNeedleP${i}`)),
      outP: OUTPUTS.map((_, i) => q(`#wrOutNeedleP${i}`)),
    };
    this.tabInfoEl = q('#wrTabInfo');
    this.tabKey = '';
    this.rxKey = '';
    this.fillArt();
    this.attachEvents();
    this.refresh();
    this.built = true;
    this.watchDaemon();
    this.renderRx();
    void this.loadSoundCards();
    if (!this.scWatch && navigator.mediaDevices?.addEventListener) {
      this.scWatch = true;
      navigator.mediaDevices.addEventListener('devicechange', () => void this.loadSoundCards());
    }
    // Wires follow the layout: fonts loading, the tab being shown, the window resizing.
    this.wireObserver?.disconnect();
    this.wireObserver = new ResizeObserver(() => this.queueWires());
    const tbl = this.container.querySelector('.wr-grid');
    if (tbl) this.wireObserver.observe(tbl);
    // The hardware grid lives at the end of the routing bay (hidden: the M475As are in the Monitoring rack)
    this.hwEl = this.container.querySelector<HTMLElement>('.wr-hw-mod');
    this.hw = null;
    this.mountHw();
    if (!this.apiHover) { this.apiHover = true; registerApiHover((el) => this.apiOf(el)); }
    return this;
  }

  /**
   * The Speakers' and the Cue/HP's side of their M475As (the Monitoring rack, Monitor.WBSps.ca): their
   * grid columns are hidden, the M475A's INPUT keys choose the input.
   */
  monitorLinks(): { speakers: RouterLink; cue: RouterLink } {
    return { speakers: this.outLink(OUT_SPEAKERS), cue: this.outLink(OUT_CUE) };
  }

  /** The hardware grid (TAP outputs → sound cards) in its own tab. */
  mountHardware(el: HTMLElement): this {
    this.hwEl = el;
    el.innerHTML = `<div class="wr-rack"><div class="wr-grid-card wr-hw-card"></div></div>`;
    this.mountHw();
    return this;
  }

  private mountHw(): void {
    const card = this.hwEl?.querySelector<HTMLElement>('.wr-hw-card');
    if (!card || this.hw) return;
    this.hw = new HwOutputs(card, this.daemonUrl, (tag) =>
      tag === 'HW 1' ? this.outDb[OUT_SPEAKERS] ?? null : tag === 'HW 2' ? this.outDb[OUT_CUE] ?? null : null).mount();
  }

  /** The receivers (CH 9 Network, CH 10 MoIP) in their own tab: which flow each one listens to,
   *  an eye on its ring (drawEye from the host), and a stream entered by hand (address : port,
   *  or a pasted SDP). */
  mountReceivers(el: HTMLElement, drawEye?: (canvas: HTMLCanvasElement, flowId: string) => void,
    meters?: (host: HTMLElement, flowId: string) => (() => void)): this {
    this.rxEl = el;
    const rows = Object.keys(RECEIVERS).map((k) => {
      const idx = +k;
      const c = INPUTS[idx];
      // Left: presets, the stream, the eye; right: the AMS-81, a strip per channel (its meter right
      // beside its fader), the pairs under the CH ONs. data-ams on the card: both key rows are one AMS-81.
      return `<section class="wr-grid-card wr-rx-card" data-ams="${idx}" aria-label="${c.name} receiver">
        <div class="wr-rx-top"><div class="wr-rx-left wbs-mod">
        <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span></span></div>
        <div class="wr-ams-btns wr-ams-top" role="group" aria-label="${c.name} AMS-81 presets">${[...AMS_PRESETS, 'LoRo'].map((v) => `<button type="button" class="wr-ams-btn${v === 'LoRo' ? '' : ' wr-ams-preset'}" data-ams-sel="${v}" aria-pressed="false"${v === 'LoRo' ? '' : ` title="Preset ${v}: tap to recall, hold to store the stream, faders, CH ONs and pans"`}><span>${v === 'LoRo' ? 'Lo/Ro' : v}</span></button>`).join('')}</div>
        <div class="wr-rx-body">
          <div class="wr-rx-name"><span class="wr-strip-tag wr-pill-${c.pill}">${c.tag}</span> ${c.name}</div>
          <select class="wr-rx-pick" data-rx-pick="${idx}" aria-label="${c.name} flow"><option value="">Choose a stream…</option></select>
          <div class="wr-rx-custom" data-rx-custom="${idx}" hidden>
            <span data-rx-ip-row><input type="text" class="wr-rx-in" data-rx-ip="${idx}" placeholder="239.1.2.3:5004" aria-label="${c.name} multicast address and port" spellcheck="false">
              <select class="wr-rx-in" data-rx-ch="${idx}" aria-label="channels">${[1, 2, 4, 8, 16].map((n) => `<option value="${n}"${n === 2 ? ' selected' : ''}>${n} ch</option>`).join('')}</select>
              <select class="wr-rx-in" data-rx-enc="${idx}" aria-label="encoding"><option>L24</option><option>L16</option></select></span>
            <textarea class="wr-rx-in wr-rx-sdp" data-rx-sdp="${idx}" rows="6" placeholder="v=0&#10;o=- 1 1 IN IP4 192.168.1.10&#10;s=My stream&#10;c=IN IP4 239.1.2.3/32&#10;t=0 0&#10;m=audio 5004 RTP/AVP 96&#10;a=rtpmap:96 L24/48000/8&#10;a=ptime:1" aria-label="${c.name} SDP" spellcheck="false"></textarea>
            <button type="button" class="wr-rx-go" data-rx-go="${idx}">Listen</button>
          </div>
          <div class="wr-rx-addr" data-rx-addr="${idx}"></div>
          <div class="wr-strip-info wr-rx-info" data-rx-info="${idx}"></div>
        </div>
        ${drawEye ? `<span class="wr-rx-screen"><canvas class="wr-rx-eye wbs-radar" width="180" height="180" data-rx-eye="${RECEIVERS[idx].rx}" aria-label="${c.name} ring"></canvas></span>` : ''}
        <!-- the AMS-81 pair keys, one row under the eye (user, 2026-12-03), not at the foot of each pair -->
        <div class="wr-ams-btns wr-ams-top wr-ams-pairkeys" role="group" aria-label="${c.name} AMS-81 pairs">${AMS_PAIRS.map((v) => `<button type="button" class="wr-ams-btn" data-ams-sel="${v}" aria-pressed="false"><span>${v}</span></button>`).join('')}</div>
        </div></div>
        <div class="wr-ams-grid wr-ams-split" data-ams-grid="${idx}">
        <div class="wr-mix"${meters ? ` data-rx-meters="${RECEIVERS[idx].rx}"` : ''} aria-label="${c.name} mix">${AMS_PAIRS.map((v, p) => `
          <section class="wbs-mod wr-ams-mod" aria-label="${c.name} AMS-81 ${v}">
            <!-- no white lettering at the foot (user, 2026-12-05: "this should not have the white silk screen") -->
            <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>AMS-81</span></div>
            <!-- pan on top, the fader with its channel's VU bar beside it, CH ON at the foot (user, 2026-12-03) -->
            <div class="wr-ams-strips">${[2 * p, 2 * p + 1].map((ch) => mixStrip(ch, !!meters)).join('')}</div>
          </section>`).join('')}</div>
        </div>
      </section>`;
    }).join('<i class="wbs-spacer" aria-hidden="true"></i>');
    // Only modules (docs/MODULE-CONTRACT.md): each receiver its stream module, its AMS-81 meters, its mixer
    el.innerHTML = `<div class="wr-rx-pair wbs-bay" aria-label="Receivers: the flow each one listens to">${rows}</div>`;
    el.addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement;
      if (t.dataset?.rxPick === undefined) return;
      const idx = +t.dataset.rxPick;
      const box = el.querySelector<HTMLElement>(`[data-rx-custom="${idx}"]`);
      // "Address : port…" / "Paste an SDP…" open the entry under the picker
      if (t.value === '__ip' || t.value === '__sdp') {
        if (box) {
          box.hidden = false;
          box.querySelector<HTMLElement>('[data-rx-ip-row]')!.hidden = t.value !== '__ip';
          box.querySelector<HTMLElement>('[data-rx-sdp]')!.hidden = t.value !== '__sdp';
          box.querySelector<HTMLElement>(t.value === '__ip' ? '[data-rx-ip]' : '[data-rx-sdp]')?.focus();
        }
        return;
      }
      if (box) box.hidden = true;
      this.setReceiver(idx, t.value);
    });
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rx-go]');
      if (!b) return;
      const idx = +b.dataset.rxGo!;
      const box = el.querySelector<HTMLElement>(`[data-rx-custom="${idx}"]`)!;
      const sdpBox = box.querySelector<HTMLTextAreaElement>('[data-rx-sdp]')!;
      let ref = '';
      if (!sdpBox.hidden) ref = sdpBox.value.trim();
      else {
        const ip = box.querySelector<HTMLInputElement>('[data-rx-ip]')!.value.trim();
        const ch = box.querySelector<HTMLSelectElement>('[data-rx-ch]')!.value;
        const enc = box.querySelector<HTMLSelectElement>('[data-rx-enc]')!.value;
        if (!/^\d{1,3}(\.\d{1,3}){3}:\d{1,5}$/.test(ip)) { box.querySelector<HTMLInputElement>('[data-rx-ip]')!.setCustomValidity('address:port, e.g. 239.1.2.3:5004'); box.querySelector<HTMLInputElement>('[data-rx-ip]')!.reportValidity(); return; }
        ref = `${ip}/${ch}ch/${enc}`;
      }
      if (!ref) return;
      box.hidden = true;
      this.rxKey = '';
      this.setReceiver(idx, ref);
    });
    el.addEventListener('input', (e) => (e.target as HTMLInputElement).setCustomValidity?.(''));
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
        this.postAms({ slot: RECEIVERS[idx].slot, store: b.dataset.amsSel, stream: this.rxChoice[idx] ?? '' }); // the stream goes with it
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
      const a = this.ams81[RECEIVERS[idx].slot];
      if (a) a.select = b.dataset.amsSel!;
      this.renderAms();
      this.postAms({ slot: RECEIVERS[idx].slot, select: b.dataset.amsSel });
      // a preset brings back the stream it was stored on
      const stream = a?.streams?.[b.dataset.amsSel!];
      if (stream && stream !== this.rxChoice[idx]) this.setReceiver(idx, stream);
    });
    // Mixer: a fader or pan moved → that channel's L / R gains (sent as the hand moves, ~15 a second)
    const sendMix = (t: HTMLInputElement) => {
      const strip = t.closest<HTMLElement>('[data-mix-ch]');
      const grid = t.closest<HTMLElement>('[data-ams-grid]');
      if (!strip || !grid) return;
      const idx = +grid.dataset.amsGrid!, ch = +strip.dataset.mixCh!;
      const a = this.ams81[RECEIVERS[idx].slot];
      const preset = amsSel(a?.select ?? '');
      const mix = amsMix(a, preset);
      if (!mix) return;
      const lvl = +strip.querySelector<HTMLInputElement>('[data-mix="lvl"]')!.value;
      const pan = +strip.querySelector<HTMLInputElement>('[data-mix="pan"]')!.value;
      const val = strip.querySelector('.wr-mix-db');
      if (val) val.textContent = lvl <= FADER_OFF ? '' : `${lvl > 0 ? '+' : ''}${lvl}`;
      const memKey = `${RECEIVERS[idx].slot}|${preset}|${ch}`;
      if (strip.dataset.on !== '1') { this.amsMem[memKey] = { level: lvl, pan }; return; }
      const [l, r] = panToLR(lvl <= FADER_OFF ? null : lvl, pan);
      for (const [side, db] of [['L', l], ['R', r]] as const) {
        if (mix[side][ch - 1] === db) continue;
        mix[side][ch - 1] = db;
        this.postAms({ slot: RECEIVERS[idx].slot, preset: a!.select === 'Lo/Ro' ? 'LoRo' : a!.select, side, ch, db });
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
      const a = this.ams81[RECEIVERS[idx].slot];
      const preset = amsSel(a?.select ?? '');
      const mix = amsMix(a, preset);
      if (!mix) return;
      const memKey = `${RECEIVERS[idx].slot}|${preset}|${ch}`;
      const fader = strip.querySelector<HTMLInputElement>('[data-mix="lvl"]')!;
      const panEl = strip.querySelector<HTMLInputElement>('[data-mix="pan"]')!;
      let l: number | null = null, r: number | null = null;
      if (strip.dataset.on === '1') {
        this.amsMem[memKey] = { level: +fader.value, pan: +panEl.value };
      } else {
        // Back where it was; a fader left at the bottom comes back at 0 dB
        const lvl = +fader.value <= FADER_OFF ? 0 : +fader.value;
        fader.value = String(lvl);
        pgSet(fader);
        [l, r] = panToLR(lvl, +panEl.value);
        delete this.amsMem[memKey];
      }
      const on = l !== null || r !== null;
      strip.dataset.on = on ? '1' : '';
      b.classList.toggle('lit', on);
      b.setAttribute('aria-pressed', String(on));
      for (const [side, db] of [['L', l], ['R', r]] as const) {
        if (mix[side][ch - 1] === db) continue;
        mix[side][ch - 1] = db;
        this.postAms({ slot: RECEIVERS[idx].slot, preset: a!.select === 'Lo/Ro' ? 'LoRo' : a!.select, side, ch, db });
      }
    });
    // The channel meters beside the eye: the host builds them and hands back a per-frame update
    if (meters) {
      const ticks = [...el.querySelectorAll<HTMLElement>('[data-rx-meters]')].map((h) => meters(h, h.dataset.rxMeters!));
      // lazy: a frame loop only while the receivers are on screen
      shownFrames(el, () => ticks.forEach((t) => t()));
    }
    if (drawEye) {
      shownEvery(el, 100, () => el.querySelectorAll<HTMLCanvasElement>('[data-rx-eye]').forEach((cv) => drawEye(cv, cv.dataset.rxEye!)));
    }
    this.rxKey = '';
    this.renderRx();
    return this;
  }

  setAudio(audio: WebRouterAudio | null): void {
    this.audio = audio;
  }

  destroy(): void {
    this.closeProbe();
    this.wireObserver?.disconnect();
    this.wireObserver = null;
    if (this.daemonTimer !== null) window.clearInterval(this.daemonTimer);
    this.daemonTimer = null;
    this.container.innerHTML = '';
    this.built = false;
  }

  /**
   * Can `row` reach output `col`? Without the TAP the router is only the tab and the sound
   * card to the meters and speakers: no generators, receivers, cue bus or transmitters, and
   * nothing passes through the router. With it, the transmitters take only their own source.
   */
  canRoute(row: number, col: number): boolean {
    if (!this.daemonOnline && (row >= IN_POD33 || col >= OUT_CUE)) return false;
    if (this.feedback(row, col)) return false;
    if (col === OUT_POD33 || col === OUT_POD33_LOW) return isPod33Row(row);
    if (col === OUT_BITS) return row === IN_BITBUDDY;
    if (col === OUT_NET_LOOP || col === OUT_MOIP_LOOP) return row === (col === OUT_NET_LOOP ? 7 : 8); // each loop out takes its own receiver
    return true;
  }

  /**
   * A source may go to any number of outputs, but never back into itself: a sound card
   * input that is a monitor / loopback of the outputs cannot feed HW 1 / HW 2, and a receiver
   * listening to the TAP's own stream cannot go out again on the Repeater (any other received
   * stream can).
   */
  private feedback(row: number, col: number): boolean {
    if (row === IN_SOUNDCARD && (col === OUT_SPEAKERS || col === OUT_CUE)) {
      const label = this.scInputs.find((d) => d.id === this.scDevice)?.label ?? '';
      if (/monitor of|loopback|ward-beck tap/i.test(label)) return true;
    }
    if (isRxRow(row) && (col === OUT_REPEATER || col === OUT_NET_LOOP || col === OUT_MOIP_LOOP)) {
      const ref = this.rxChoice[row] ?? '';
      const s = this.rxAll().find((x) => x.id === ref);
      const own = new Set(Object.values(this.tapTx).map((t) => t.addr));
      if ((s && own.has(s.addr)) || /ward-beck|wbs-flow|master bus/i.test(s?.name ?? ref)) return true;
    }
    return false;
  }

  /** The TAP's AES67 transmitters by flow: the name it announces (null: an older TAP that takes no
   *  names) and the multicast address it sends to. */
  private tapTx: Record<string, { name: string | null; addr: string }> = {};

  /** What feeds router input `row`, by name: the shared tab's title, the tone and level, the stream. */
  private sourceName(row: number): string {
    const hz = (f: number) => (f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`);
    if (row === IN_SOUNDCARD) {
      const l = this.scInputs.find((d) => d.id === this.scDevice)?.label;
      return l ? l.replace(/^monitor of /i, '') : INPUTS[row].name;
    }
    if (row === IN_TAB) return this.tabInfo?.title || INPUTS[row].name;
    if (isPod33Row(row)) {
      const o = this.pod33Outputs[row - IN_POD33];
      const f = !o.freq ? 'silence' : o.freqR && o.freqR !== o.freq ? `${hz(o.freq)}/${hz(o.freqR)}` : hz(o.freq);
      return `${INPUTS[row].name} ${f}${o.freq && o.levelDb > -100 ? ` ${o.levelDb} dBFS` : ''}`;
    }
    if (row === IN_BITBUDDY) {
      const b = this.bitBuddyConfig;
      const what = b.pattern === 'tone' ? hz(b.tone) : b.pattern === 'file' ? (b.fileName || 'file') : b.pattern;
      return `Bit Spitter ${what}`;
    }
    if (isRxRow(row)) {
      const ref = this.rxChoice[row] ?? '';
      return this.rxAll().find((s) => s.id === ref)?.name || INPUTS[row].name;
    }
    return INPUTS[row].name;
  }

  /** Each transmitter's name, inherited from what is routed into it (else what it carries). */
  transmitterNames(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [c, flow] of Object.entries(MXL_FLOW)) {
      const col = +c;
      const rows = INPUTS.map((_, r) => r).filter((r) => this.matrix[r][col] && this.canRoute(r, col));
      const fallback = col === OUT_POD33_LOW ? `POD-33 ${this.pod33LowHz} Hz` : col === OUT_BITS ? this.sourceName(IN_BITBUDDY) : OUTPUTS[col].name;
      let name = rows.length ? rows.map((r) => this.sourceName(r)).join(' + ') : fallback;
      if (col === OUT_POD33_LOW && rows.length) name = `${INPUTS[rows[0]].name} ${this.pod33LowHz} Hz`;
      out[flow] = name.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 64);
    }
    return out;
  }

  /** What is routed into each transmitter's flow, input by input ("Browser Tab: <tab title>"), for its SDP i=. */
  routedFrom(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const [c, flow] of Object.entries(MXL_FLOW)) {
      const col = +c;
      out[flow] = INPUTS.map((_, r) => r).filter((r) => this.matrix[r][col] && this.canRoute(r, col)).map((r) => this.routedName(r));
    }
    return out;
  }

  /** An input as a transmitter's routed_from lists it ("Browser Tab: <tab title>"). */
  private routedName(r: number): string {
    const what = this.sourceName(r);
    return what && what !== INPUTS[r].name ? `${INPUTS[r].name}: ${what}` : INPUTS[r].name;
  }
  private sentRoutedFrom = '';

  /** Tell the TAP any transmitter name that changed (its SDP, SAP and Bonjour follow). */
  private syncTxNames(): void {
    if (!this.daemonOnline) return;
    // what feeds each flow: the TAP writes it into the SDP (i=) and re-announces on a change
    const from = this.routedFrom();
    const key = JSON.stringify(from);
    if (key !== this.sentRoutedFrom) {
      this.sentRoutedFrom = key;
      this.post('/api/aes67', { routed_from: from });
    }
    for (const [flow, name] of Object.entries(this.transmitterNames())) {
      const tx = this.tapTx[flow];
      if (!tx || tx.name === null || tx.name === name) continue; // an older TAP takes no names
      tx.name = name;
      this.post('/api/aes67', { flow_id: flow, name });
    }
  }

  /** The TAP went away: stop every generator, drop the routes it carried, back to tab / sound card. */
  private goOffline(): void {
    this.daemonOnline = false;
    if (this.pod33Engaged) { this.pod33Engaged = false; this.audio?.stopPod33Generator(); }
    if (this.bitBuddyEngaged) { this.bitBuddyEngaged = false; this.audio?.stopBitBuddyGenerator(); }
    this.matrix.forEach((r, i) => r.forEach((on, c) => { if (on && !this.canRoute(i, c)) r[c] = false; }));
    if (this.activeInput >= IN_POD33) this.selectInput(IN_SOUNDCARD);
    this.syncMonitor();
    this.refresh();
  }

  /** Poll the daemon's Bit Buddy so every page shows (and controls) the one shared generator. */
  private watchDaemon(): void {
    if (this.daemonTimer !== null) return;
    const poll = () => {
      fetch(`${this.daemonUrl}/api/bitbuddy`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((st: { active?: boolean; config?: { pattern?: string }; test_tone?: { active?: boolean } }) => {
          const wasOnline = this.daemonOnline;
          this.daemonOnline = true;
          if (!wasOnline) { this.syncMonitor(); this.refresh(); } // the full router (and the speakers through HW 1) come back
          // The daemon took over: silence the browser copy so it is only heard once.
          if (!wasOnline) this.audio?.stopBitBuddyGenerator();
          const pat = st.config?.pattern as BitBuddyConfig['pattern'] | undefined;
          const patChanged = !!pat && pat !== this.bitBuddyConfig.pattern;
          if (patChanged) this.bitBuddyConfig.pattern = pat!;
          if (Date.now() - this.bbLocalAt < 2000) return;
          // The daemon's tone outlives a reload: show it as engaged so it can be switched off.
          const tone = st.test_tone?.active;
          if (tone !== undefined && tone !== this.pod33Engaged) this.applyPod33(tone);
          if (!!st.active !== this.bitBuddyEngaged) this.applyBitBuddy(!!st.active);
          else if (patChanged) this.refresh();
        })
        .catch(() => {
          if (!this.daemonOnline) return;
          this.goOffline();
        });
    };
    const pollRx = () => {
      // The TAP's AES67 transmitters: their names follow what is routed into them
      fetch(`${this.daemonUrl}/api/aes67`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => {
          const txs: any[] = Array.isArray(d?.transmitters) ? d.transmitters : [];
          this.tapTx = Object.fromEntries(txs.map((t) => [String(t.flow_id), { name: typeof t.name === 'string' ? t.name : null, addr: `${t.multicast_ip}:${t.port}` }]));
          this.syncTxNames();
        })
        .catch(() => {});
      fetch(`${this.daemonUrl}/api/aoip/multicast`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => {
          const sessions: any[] = d?.sap?.sessions ?? [];
          this.rxStreams = sessions
            .filter((x) => x.multicast_ip && !x.deleted && !x.own) // never offer this TAP's own transmitters (a loop)
            .map((x) => ({ id: String(x.session_name || x.id), name: String(x.session_name || x.id), addr: `${x.multicast_ip}:${x.port}` }))
            .sort((a, b) => a.name.localeCompare(b.name));
          this.renderRx();
        })
        .catch(() => {});
      // Every audio flow in every MXL domain, nested ones too (a CBC file player's clip-player-audio)
      fetch(`${this.daemonUrl}/api/status`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => {
          const own = new Set(Object.values(RECEIVERS).flatMap((r) => [r.flow, r.rx]));
          const seen = new Set<string>();
          const out: RxStream[] = [];
          for (const [label, dom] of Object.entries<any>(d?.all_domains ?? {})) {
            for (const f of dom?.flows ?? []) {
              const id = String(f?.flow_id ?? f?.id ?? '');
              const audio = /audio/.test(String(f?.format ?? f?.media_type ?? ''));
              if (!id || !audio || own.has(id) || seen.has(id) || f.home === false) continue; // a receiver's own flow would loop
              seen.add(id);
              out.push({
                id: `mxl:${id}`, name: String(f.label || id), addr: String(dom?.label || label), mxl: true,
                age: typeof f.age_sec === 'number' ? shortAge(f.age_sec) : undefined, idle: f.active === false,
              });
            }
          }
          this.rxMxl = out;
          this.renderRx();
        })
        .catch(() => {});
      fetch(`${this.daemonUrl}/api/testpoint`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => { const p = d?.point; this.meterPoint = p?.kind && p.ref != null ? `${p.kind}|${p.ref}` : ''; this.renderRx(); })
        .catch(() => {});
      fetch(`${this.daemonUrl}/api/receiver`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => {
          for (const [row, rx] of Object.entries(RECEIVERS)) {
            const st = d?.[rx.slot];
            const pt = st?.point;
            const ref = pt?.ref == null ? undefined : pt.kind === 'mxl' ? `mxl:${pt.ref}` : String(pt.ref);
            this.rxStatus[+row] = { active: !!st?.active, kind: pt?.kind, status: pt?.status, error: pt?.error, hint: pt?.hint, source: pt?.source, ref, channels: typeof pt?.channel_count === 'number' ? pt.channel_count : undefined, labels: Array.isArray(pt?.channel_labels) ? pt.channel_labels.map(String) : undefined };
            if (st?.active && ref && !this.rxChoice[+row]) this.rxChoice[+row] = ref;
            // Always listening: a chosen stream the TAP is not receiving (restart, reload) is started
            if (!st?.active && this.rxChoice[+row] && Date.now() - (this.rxStartedAt[+row] ?? 0) > 10000) {
              this.rxStartedAt[+row] = Date.now();
              this.startReceiver(+row);
            }
          }
          this.renderRx();
          this.renderAms();
        })
        .catch(() => {});
      if (this.rxEl) {
        fetch(`${this.daemonUrl}/api/ams81`, { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : Promise.reject()))
          .then((d) => { this.ams81 = d ?? {}; this.renderAms(); })
          .catch(() => {});
      }
    };
    poll();
    pollRx();
    this.daemonTimer = window.setInterval(() => { poll(); if (this.container.offsetParent !== null) this.renderWhat(); if (this.container.offsetParent !== null || this.rxEl?.offsetParent) pollRx(); else if (++this.rxIdle % 7 === 0) pollRx(); }, 1500);
  }

  /** The router's names on red dot-matrix screens (user, 2026-12-04: "red DOT MATRIX … 16 chars"). */
  private dotNames(root: ParentNode): void {
    root.querySelectorAll<HTMLElement>('.wr-grid .wr-strip-name').forEach((el) => setDotName(el, el.textContent ?? '', FAN_COLS));
    this.renderWhat();
  }

  /** Line 2 of an input's screen: what feeds it, without its name again (the receivers' is their stream, set by renderRx). */
  private renderWhat(): void {
    INPUTS.forEach((_, r) => {
      if (isRxRow(r)) return;
      if (r === IN_TAB) { this.setWhat(r, this.tabInfo?.title || 'nothing shared'); return; }
      const what = this.sourceName(r);
      const name = INPUTS[r].name;
      this.setWhat(r, r === IN_SOUNDCARD && what === name ? 'Default input' : what.startsWith(name) ? what.slice(name.length).trim() || '—' : what);
    });
  }

  /** Put `text` on input `row`'s second line (a soundcard's picker stays over it, invisible, to choose the device). */
  private setWhat(row: number, text: string): void {
    const el = this.container.querySelector<HTMLElement>('#wrInWhat' + row);
    if (!el) return;
    let scr = el.querySelector<HTMLElement>(':scope > .wr-what-dm');
    if (!scr) { scr = document.createElement('span'); scr.className = 'wr-what-dm'; el.prepend(scr); }
    setDotName(scr, text, FAN_COLS);
  }

  // ───────────────────────────── markup ─────────────────────────────

  private renderHtml(): string {
    return `
      <div class="wr-rack">
        <div class="wr-grid-card" style="--wr-rows:${INPUTS.length};--wr-rows-off:${IN_POD33}">
          <div class="wr-wire-wrap">
          <svg class="wr-wires" aria-hidden="true"></svg><svg class="wr-wires wr-fans" aria-hidden="true"></svg>
          <table class="wr-matrix-table wr-grid" aria-label="Crosspoint matrix: inputs down, outputs across">
            <colgroup><col class="wr-col-inn"><col class="wr-col-inm">${GRID_COLS.map((i) => `<col class="wr-col-${PAIR_SIDE(i)}${i >= OUT_CUE ? ' wr-tap-only' : ''}">`).join('')}</colgroup>
            <thead>
              <!-- Only modules: the M498 is two modules (user, 2026-12-04: "the M498 should be two modules... meters evenly
                   spaced … then DOT matrix two line to describe each source"): a two-line red screen per input, then its
                   meters a row apart; then a module per two outputs (WBS · screw, screw at the foot) -->
              <tr class="wr-mod-top" aria-hidden="true">
                <th class="wr-grid-inn"><div class="dv-m498-top"><span>WBS</span><i class="dv-screw"></i><span>M498</span></div></th>
                <th class="wr-grid-inm"><i class="dv-screw"></i></th>
                ${GRID_PAIRS.map(([a]) => `<th colspan="2" class="wr-pair${a >= OUT_CUE ? ' wr-tap-only' : ''}"><i class="dv-screw"></i></th>`).join('')}
              </tr>
              <tr>
              <th class="wr-grid-corner wr-grid-inn" aria-label="Inputs down, outputs across"></th><th class="wr-grid-corner wr-grid-inm"></th>
              ${GRID_PAIRS.map(([a]) => this.renderOutputCell(OUTPUTS[a], a)).join('')}
            </tr></thead>
            <tbody>${INPUTS.map((c, r) => this.renderInputRow(c, r)).join('')}</tbody>
            <tfoot>
              <tr class="wr-pair-foot">
                <td class="wr-grid-inn"></td><td class="wr-grid-inm"></td>
                ${GRID_PAIRS.map(([, b]) => (b < 0 ? `<td colspan="2" class="wr-pair"></td>` : this.renderOutputCell(OUTPUTS[b], b, 'td'))).join('')}
              </tr>
              <tr class="wr-mod-foot" aria-hidden="true">
              <td class="wr-grid-inn"><div class="wr-pair-names">INPUTS</div><i class="dv-screw"></i></td><td class="wr-grid-inm"><i class="dv-screw"></i></td>
              ${GRID_PAIRS.map(([a]) => `<td colspan="2" class="wr-out-foot wr-pair${a >= OUT_CUE ? ' wr-tap-only' : ''}"><i class="dv-screw"></i></td>`).join('')}
            </tr></tfoot>
          </table>
          </div>
          <!-- The hardware outputs (hidden: every output has its M475A in the Monitoring rack) -->
          <section class="wbs-mod wr-hw-mod" aria-label="Hardware outputs">
            <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span></span></div><div class="wbs-mod-does">HW OUT</div>
            <div class="wr-hw-card"></div>
          </section>
        </div>

      </div>`;
  }

  /** Row header = the input strip: tag · name · level, VU pair, ENGAGE. The crosspoints follow. */
  private renderInputRow(c: RouterChannel, idx: number): string {
    const cells = GRID_COLS.map((col) => [OUTPUTS[col], col] as const).map(([o, col]) => `
      <td class="wr-td-crosspoint wr-p${PAIR_SIDE(col)}${col >= OUT_CUE ? ' wr-tap-only' : ''}">
        <button type="button" class="wr-matrix-btn" data-row="${idx}" data-col="${col}" title="${c.name} → ${o.name}" aria-label="${c.name} to ${o.name}">
          <span class="wr-matrix-led"></span>
        </button>
      </td>`).join('');
    return `<tr class="wr-grid-row${idx >= IN_POD33 ? ' wr-tap-only' : ''}">
      <th class="wr-grid-inn wr-grid-two" scope="row">
        <div class="wr-strip wr-in-strip" id="wrInStrip${idx}" data-in-idx="${idx}" title="${c.name} — ${c.sub}\nAlways listening: its meter shows the source. Click to play it.">
          <div class="wr-strip-top">
            ${this.art ? '' : `<span class="wr-strip-tag wr-pill-${c.pill}">${c.tag}</span>`}
            <span class="wr-strip-name" id="wrInName${idx}">${c.name}</span>
          </div>
          <!-- line 2: what feeds it (the device, the tab, the tone, the pattern, the stream) -->
          ${isRxRow(idx)
            ? `<div class="wr-strip-info wr-rx-info wr-rx-open wr-in-what" data-rx-info="${idx}" data-rx-open="1" role="link" title="Choose the stream in the Receivers tab"></div>`
            : `<div class="wr-in-what" id="wrInWhat${idx}">${idx === IN_SOUNDCARD ? `<select class="wr-rx-pick" data-sc-pick aria-label="${c.name} device"><option value="">Default input</option></select>` : ''}</div>`}
          <div class="wr-chbars" data-chbars="${idx}" hidden title="${isRxRow(idx) ? "Every channel received (the VU shows the AMS-81's fold, what routes)" : 'Every channel of this input (shown when it has more than two)'}"></div>
          ${this.art ? `<span class="wr-strip-tag wr-pill-${c.pill}" hidden></span>` : ''}
        </div>
      </th>
      <td class="wr-grid-inm wr-grid-two"><div class="wr-in-meter" id="wrInMeter${idx}" data-in-idx="${idx}" title="${c.name}: its meter. Click to play it.">${this.meterPair('wrIn', idx)}</div></td>${cells}</tr>`;
  }

  /** An output's name, beside its meter's tag (the 400 Hz one switches 400 / 100 Hz, an MXL one opens its flow). */
  private outName(idx: number): string {
    const c = OUTPUTS[idx];
    return idx === OUT_POD33_LOW
      ? `<button type="button" class="wr-strip-name wr-btn-hz" data-low-hz="1" id="wrLowHz" title="Switch POD-33 400 Hz / 100 Hz">${this.pod33LowHz} Hz</button>`
      : c.pill === 'mxl'
        ? `<button type="button" class="wr-strip-name wr-btn-open-flow" data-open-flow="${idx}" title="Open the ${c.name} MXL transmitter">${SHORT_OUT[idx]}</button>`
        : `<span class="wr-strip-name">${SHORT_OUT[idx]}</span>`;
  }

  /** A module's meter: the first output's tag above its VU at the top, the second's VU above its tag at the foot. */
  private renderOutputCell(c: RouterChannel, idx: number, cell: 'th' | 'td' = 'th'): string {
    const tag = c.pill === 'mxl'
      ? `<button type="button" class="wr-strip-tag wr-pill-mxl wr-btn-open-flow" data-open-flow="${idx}" title="Open the ${c.name} MXL transmitter">${c.tag}</button>`
      : `<span class="wr-strip-tag wr-pill-${c.pill}">${c.tag}</span>`;
    return `
      <${cell} colspan="2" class="wr-grid-out-head wr-grid-out wr-pair${idx >= OUT_CUE ? ' wr-tap-only' : ''}"${cell === 'th' ? ' scope="colgroup"' : ''}>
        <div class="wr-strip wr-out-strip" id="wrOutStrip${idx}" title="${c.name} — ${c.sub}">
          <!-- the meter's label and its output's name on its outer side, with the meter (user, 2026-12-03) -->
          ${cell === 'th' ? `<div class="wr-strip-top wr-out-tagrow">${tag}${this.outName(idx)}</div>` : ''}
          ${this.meterPair('wrOut', idx)}
          ${c.pill === 'mxl' ? `<div class="wr-chbars" data-outch="${idx}" hidden title="Every channel it sends, shown when it has more than two"></div>` : ''}
          ${cell === 'td' ? `<div class="wr-strip-top wr-out-tagrow">${tag}${this.outName(idx)}</div>` : ''}
        </div>
      </${cell}>`;
  }

  /** Put a copy of the host's meter into every strip. */
  private fillArt(): void {
    if (!this.art) return;
    const t = artTemplate(this.art);
    this.artSrc = t?.src ?? null;
    this.container.querySelectorAll('.wr-art-slot').forEach((slot) => slot.replaceChildren(...(t ? [t.tpl.cloneNode(true)] : [])));
  }

  /** A receiver row's bar per channel (5.1 / 7.1 named by speaker), shown only when its stream has more than two. */
  private drawChannelBars(): void {
    this.container.querySelectorAll<HTMLElement>('[data-chbars],[data-outch]').forEach((box) => {
      const dbs = box.dataset.outch !== undefined ? this.outCh[+box.dataset.outch] : this.srcCh[+box.dataset.chbars!];
      box.hidden = !dbs;
      if (!dbs) return;
      if (box.childElementCount !== dbs.length) {
        const names = SPEAKERS[dbs.length];
        box.innerHTML = dbs.map((_, c) => `<i title="${names?.[c] ?? `CH ${c + 1}`}"></i>`).join('');
      }
      // VU (0 = -18 dBFS) over -40 … +3
      dbs.forEach((v, c) => (box.children[c] as HTMLElement).style.setProperty('--h', `${Math.max(0, Math.min(100, ((v + 40) / 43) * 100)).toFixed(0)}%`));
    });
  }

  /**
   * A stereo VU of POD-33 reference tone `n` (0-3) drawn into `host` (the Ref Tones page): the same
   * meter as its router strip, at the level the tone is set to while the POD-33 runs. Returns the
   * per-frame redraw.
   */
  refToneMeter(host: HTMLElement, n: number): () => void {
    let built: MeterArt | null | undefined;
    let l: Element | null = null, r: Element | null = null, p: Element | null = null;
    const build = () => {
      built = this.art;
      host.innerHTML = this.meterPair('wrRef', n);
      if (this.art) {
        const t = artTemplate(this.art);
        host.querySelector('.wr-art-slot')?.replaceChildren(...(t ? [t.tpl.cloneNode(true)] : []));
      }
      l = host.querySelector(`#wrRefNeedleL${n}`);
      r = host.querySelector(`#wrRefNeedleR${n}`);
      p = host.querySelector(`#wrRefNeedleP${n}`);
    };
    return () => {
      // The Ref Tones tab can be opened before the routing tab ever was: fetch the console's meter art
      // here too, so these meters are never the plain drawing (user, 2026-12-03: "these meters should be styled")
      if (!this.art && this.meterArt && this.artTries++ % 30 === 0) {
        const art = this.meterArt();
        if (art) { this.art = art; if (this.built) this.mount(); }
      }
      if (built !== this.art || !host.firstElementChild) build();
      const db: [number, number] = this.pod33Engaged ? this.pod33Db(n) : [-60, -60];
      this.setMeter(l ?? undefined, r ?? undefined, clampDb(db[0]), clampDb(db[1]), p, this.rowPhase(IN_POD33 + n, db, null));
    };
  }

  /** The strip's meter; with the console's meter art the channel ID sits on its black bezel. */
  private meterPair(prefix: string, idx: number, tag = ''): string {
    return this.art ? renderArtMeterPair(prefix, idx, this.art, tag) : renderMeterPair(prefix, idx);
  }

  // ───────────────────────────── events ─────────────────────────────

  private attachEvents(): void {
    const root = this.container;
    // One delegated listener: every control carries a data-* attribute.
    root.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset?.outLevel !== undefined) this.setSpeakerLevel(parseFloat(t.value));
    });
    root.addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement;
      if (t.dataset?.rxPick !== undefined) this.setReceiver(+t.dataset.rxPick, t.value);
      if (t.dataset?.scPick !== undefined) { this.setSoundCard(t.value); this.renderWhat(); }
    });
    root.addEventListener('click', (e) => {
      const el = e.target as HTMLElement;
      if (el.closest('[data-rx-open]')) { this.onOpenReceivers?.(); return; }
      // Clicking an input strip (not its picker) plays that input
      const strip = el.closest<HTMLElement>('.wr-in-strip[data-in-idx], .wr-in-meter[data-in-idx]');
      if (strip && !el.closest('select') && root.contains(strip)) {
        // Ctrl-click (⌘) CH 2: share a new tab (a plain click keeps the one shared)
        if (+strip.dataset.inIdx! === IN_TAB && (e.ctrlKey || e.metaKey)) this.audio?.connectSystemAudio('browser', true);
        this.selectInput(+strip.dataset.inIdx!);
        return;
      }
      const t = el.closest('button');
      if (!t || !root.contains(t)) return;
      const d = t.dataset;
      if (d.row !== undefined) return this.toggleCrosspoint(+d.row, +(d.col ?? 0));
      if (d.inIdx !== undefined) return this.selectInput(+d.inIdx);
      if (d.outDim !== undefined) return this.toggleOut('dim', +d.outDim);
      if (d.lowHz !== undefined) {
        this.pod33LowHz = this.pod33LowHz === 400 ? 100 : 400;
        this.post('/api/mxl/low_tone', { hz: this.pod33LowHz }); // the TAP's MXL67-3 flow follows
        const el = root.querySelector('#wrLowHz');
        setDotName(el, `${this.pod33LowHz} Hz`, NAME_COLS);
        this.syncTxNames();
        return;
      }
      if (d.openFlow !== undefined) {
        const col = +d.openFlow;
        const flow = MXL_FLOW[col];
        if (flow) this.onOpenFlow?.(flow);
        return;
      }
    });
  }

  // ───────────────────────────── the API card ─────────────────────────────

  /**
   * What a router control is on the Audio Tap, for the card a resting pointer opens (src/app/api-hover.ts):
   * the grid, the receivers tab and the hardware outputs. Null outside the router.
   */
  private apiOf(el: Element): ApiTarget | null {
    const hw = this.hw?.apiOf(el);
    if (hw) return hw;
    const h = el as HTMLElement;
    if (this.rxEl?.contains(el)) return this.rxApiOf(h);
    return this.container.contains(el) ? this.gridApiOf(h) : null;
  }

  /** The crosspoint grid and its input strips. */
  private gridApiOf(h: HTMLElement): ApiTarget | null {
    const module = 'M498 Web Router';
    const does = 'Inputs down; the meter\'s INPUT 1–4 and the MXL67 transmitters across. One input per output.';
    const local = (control: string, value: string, path: string, range?: string): ApiTarget => ({ module, does, control, value, range, method: 'LOCAL', path });
    if (h.matches('button.wr-matrix-btn[data-row][data-col]')) {
      const row = +h.dataset.row!, col = +h.dataset.col!;
      const on = this.matrix[row][col], ok = this.canRoute(row, col);
      const control = `${INPUTS[row].tag} ${INPUTS[row].name} → ${OUTPUTS[col].tag}`;
      const value = !ok ? (this.daemonOnline ? 'not this input' : 'needs the TAP') : on ? 'made' : 'open';
      const flow = MXL_FLOW[col];
      if (col < METERS || !flow) {
        return { ...local(control, value, `the router's crosspoint grid: ${OUTPUTS[col].tag} is the meter's INPUT ${col + 1} key, in this page; not on the TAP`, 'one input per meter input; the lit one again empties it'),
          js: `xtmWebRouter.toggleCrosspoint(${row}, ${col})` };
      }
      // The transmitter carries its own source; the crosspoint tells the TAP what feeds it (SDP i=, its name)
      const after = on ? INPUTS.map((_, r) => r).filter((r) => r !== row && this.matrix[r][col] && this.canRoute(r, col)) : [row];
      return {
        module: `${OUTPUTS[col].tag} ${OUTPUTS[col].name}`, does: OUTPUTS[col].sub, control, value,
        range: 'one input per transmitter; the name it announces follows: {flow_id, name}',
        method: 'POST', path: '/api/aes67', body: { routed_from: { [flow]: after.map((r) => this.routedName(r)) } },
        read: `/api/aes67 → transmitters[flow_id="${flow}"].name, .sdp (i=)`,
      };
    }
    if (h.matches('[data-low-hz]')) {
      return {
        module: `${OUTPUTS[OUT_POD33_LOW].tag} ${OUTPUTS[OUT_POD33_LOW].name}`, does: OUTPUTS[OUT_POD33_LOW].sub,
        control: 'TONE', value: `${this.pod33LowHz} Hz`, range: '400 | 100',
        method: 'POST', path: '/api/mxl/low_tone', body: { hz: this.pod33LowHz === 400 ? 100 : 400 },
      };
    }
    if (h.matches('[data-open-flow]')) {
      const col = +h.dataset.openFlow!, flow = MXL_FLOW[col];
      if (!flow) return null;
      return {
        module: `${OUTPUTS[col].tag} ${OUTPUTS[col].name}`, does: OUTPUTS[col].sub,
        control: 'TRANSMITTER', value: this.tapTx[flow]?.name ?? flow,
        method: 'GET', path: '/api/aes67', read: `/api/aes67 → transmitters[flow_id="${flow}"]`,
      };
    }
    if (h.matches('select[data-sc-pick]')) {
      const sel = h as HTMLSelectElement;
      return local('CH 1 DEVICE', sel.selectedOptions[0]?.textContent || 'Default input',
        "CH 1's sound card input, opened by this page's Web Audio (getUserMedia); not on the TAP", 'any audio input the browser offers');
    }
    const rxOpen = h.matches('[data-rx-open]') ? +h.dataset.rxInfo! : NaN;
    if (isRxRow(rxOpen)) return this.rxApi(rxOpen, this.rxChoice[rxOpen] ?? '');
    if (!h.matches('.wr-in-strip[data-in-idx]')) return null;
    const idx = +h.dataset.inIdx!;
    const c = INPUTS[idx];
    const live = this.isInputLive(idx) ? 'playing' : 'off';
    if (isPod33Row(idx)) {
      const n = idx - IN_POD33;
      return {
        module: 'POD-33 Reference Tone', does: c.sub, control: `${c.tag} ${c.name}`, value: this.pod33Engaged && this.pod33Out === n ? 'playing' : 'off',
        range: 'restart: true plays it, false stops; channel stereo | left | right | invert',
        method: 'POST', path: '/api/test_tone', body: { ...this.toneBody({ ...this.pod33Config, ...this.pod33Outputs[n] }), restart: true },
        read: '/api/test_tone → active, freq, level_db',
      };
    }
    if (idx === IN_BITBUDDY) {
      return {
        module: 'ABS-1 Bit Spitter', does: c.sub, control: `${c.tag} ${c.name}`, value: this.bitBuddyEngaged ? 'on' : 'off',
        range: 'active: true plays, false stops; pattern sweep | tone | pink | white | brown | walk1s | prbs | minmax | file',
        method: 'POST', path: '/api/bitbuddy', body: this.bitBuddyPayload(), // the strip plays it (selectInput → setBitBuddy(true))
        read: '/api/bitbuddy → active, config',
      };
    }
    if (isRxRow(idx)) return this.rxApi(idx, this.rxChoice[idx] ?? '');
    return local(`${c.tag} ${c.name}`, live, idx === IN_TAB
      ? "plays the shared tab in this page's Web Audio (getDisplayMedia); not on the TAP"
      : "plays the sound card input in this page's Web Audio (getUserMedia); not on the TAP");
  }

  /** A receiver row: the stream it listens to (POST /api/receiver). */
  private rxApi(idx: number, ref: string, control = 'STREAM'): ApiTarget {
    const c = INPUTS[idx], slot = RECEIVERS[idx].slot, st = this.rxStatus[idx];
    const cur = this.rxChoice[idx] ?? '';
    return {
      module: `${c.tag} ${c.name} receiver`, does: c.sub, control,
      value: st?.active ? this.rxAll().find((s) => s.id === cur)?.name || cur || 'listening' : 'nothing',
      range: 'kind aoip: an announced session, "addr:port/Nch/L24" or an SDP; kind mxl: a flow id; {slot, stop: true} stops it',
      method: 'POST', path: '/api/receiver', body: this.rxBody(idx, ref), read: `/api/receiver → ${slot}.point.ref`,
    };
  }

  /** The Receivers tab: the stream pickers, the hand-entered stream, the AMS-81 keys, faders, pans and CH ONs. */
  private rxApiOf(h: HTMLElement): ApiTarget | null {
    if (h.matches('select[data-rx-pick]')) {
      const idx = +h.dataset.rxPick!, v = (h as HTMLSelectElement).value;
      return this.rxApi(idx, v === '__ip' || v === '__sdp' ? this.rxChoice[idx] ?? '' : v);
    }
    const custom = h.dataset.rxGo ?? h.dataset.rxIp ?? h.dataset.rxCh ?? h.dataset.rxEnc ?? h.dataset.rxSdp;
    if (custom !== undefined && h.matches('[data-rx-go],[data-rx-ip],[data-rx-ch],[data-rx-enc],[data-rx-sdp]')) {
      const idx = +custom;
      const box = this.rxEl!.querySelector<HTMLElement>(`[data-rx-custom="${idx}"]`);
      const sdp = box?.querySelector<HTMLTextAreaElement>('[data-rx-sdp]');
      const ref = sdp && !sdp.hidden
        ? sdp.value.trim() || '<SDP>'
        : `${box?.querySelector<HTMLInputElement>('[data-rx-ip]')?.value.trim() || '239.1.2.3:5004'}/${box?.querySelector<HTMLSelectElement>('[data-rx-ch]')?.value ?? 2}ch/${box?.querySelector<HTMLSelectElement>('[data-rx-enc]')?.value ?? 'L24'}`;
      return this.rxApi(idx, ref, 'LISTEN');
    }
    const keyRow = h.closest<HTMLElement>('[data-ams]');
    const gridEl = h.closest<HTMLElement>('[data-ams-grid]');
    const idx = keyRow ? +keyRow.dataset.ams! : gridEl ? +gridEl.dataset.amsGrid! : NaN;
    if (!isRxRow(idx)) return null;
    const slot = RECEIVERS[idx].slot, a = this.ams81[slot];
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

  // ───────────────────────────── routing ─────────────────────────────

  private post(path: string, body?: unknown): void {
    fetch(`${this.daemonUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(() => {});
  }

  private resumeAudio(): void {
    const ctx = this.audio?.ctx;
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  private monitorGain(): number {
    return this.speakerLevel * (this.outDims[OUT_SPEAKERS] ? 0.1 : 1);
  }

  /** Set the speaker level (0…1); the -20 dB dim still applies on top. */
  setSpeakerLevel(v: number): void {
    const lvl = Math.max(0, Math.min(1, isFinite(v) ? v : this.speakerLevel));
    if (lvl === this.speakerLevel) return;
    this.speakerLevel = lvl;
    this.audio?.setMonitorVolume(this.monitorGain());
    this.refresh();
  }

  /** Re-derive the physical monitor (speakers) state from the matrix. */
  private syncMonitor(): void {
    if (!this.audio) return;
    // Speakers: through the TAP's HW 1 bus when it runs (the hardware tab picks the card)
    this.audio.setMonitorSink?.(this.daemonOnline);
    const a = this.activeInput;
    const on =
      this.matrix[a][OUT_SPEAKERS] ||
      (this.pod33Engaged && INPUTS.some((_, r) => isPod33Row(r) && this.matrix[r][OUT_SPEAKERS])) ||
      (this.bitBuddyEngaged && this.matrix[IN_BITBUDDY][OUT_SPEAKERS]);
    this.audio.setMonitor(on && !this.outMutes[OUT_SPEAKERS], this.monitorGain());
    // Cue / HP is its own output (the TAP's HW 2), not a second way onto the speakers
    const cue = !this.externalSource && this.matrix[a][OUT_CUE] && !this.outMutes[OUT_CUE];
    if (cue !== this.cueOn) { this.cueOn = cue; this.audio.setCue?.(cue); }
  }

  /**
   * After any route or generator change: check what the TAP is actually doing against what
   * the router asked for, and re-send whatever did not take (twice: right away and once the
   * TAP's workers have had time to start). The router's word wins here.
   */
  private kick(): void {
    for (const t of this.kickTimers) clearTimeout(t);
    this.kickTimers = [400, 1600].map((ms) => window.setTimeout(() => void this.reconcile(), ms));
  }

  private async reconcile(): Promise<void> {
    if (this.daemonOnline) {
      try {
        const st = await fetch(`${this.daemonUrl}/api/bitbuddy`, { cache: 'no-store' }).then((r) => r.json());
        const tone = st?.test_tone ?? {}, c = this.pod33Config;
        const has = (k: string) => k in tone;
        const toneWrong = !!tone.active !== this.pod33Engaged || (this.pod33Engaged && (
          (has('freq') && tone.freq !== c.freq)
          || (has('freq_r') && (tone.freq_r ?? null) !== (c.freqR ?? null))
          || (has('level_db') && tone.level_db !== c.levelDb)
          || (has('channel') && tone.channel !== c.channelMode)
          || (has('beep_hz') && tone.beep_hz !== (c.beep ?? 0))
          || (has('beep_left') && tone.beep_left !== !!c.beepLeft)
          || (has('pps') && (tone.pps ?? 0) !== (c.pps ?? 0))));
        if (toneWrong) {
          console.info('[router] POD-33 tone out of step with the TAP: re-sent');
          this.post('/api/test_tone', { ...this.toneBody(), restart: this.pod33Engaged });
        }
        if (!!st?.active !== this.bitBuddyEngaged) {
          console.info('[router] Bit Spitter out of step with the TAP: re-sent');
          this.post('/api/bitbuddy', this.bitBuddyEngaged ? { ...this.bitBuddyPayload(), restart: true } : { active: false });
        }
        this.bbLocalAt = Date.now(); // the next poll does not undo this
      } catch { /* the poll notices the TAP going away */ }
    }
    this.syncMonitor();
    this.hintFlow();
    this.refresh();
  }

  private hintFlow(): void {
    const flow = this.bitBuddyEngaged && (this.activeInput === IN_BITBUDDY || !this.pod33Engaged)
      ? FLOW_BITS
      : this.pod33Engaged ? FLOW_TONE : FLOW_MASTER;
    this.onFlowHint?.(flow);
  }

  toggleCrosspoint(row: number, col: number): void {
    if (!this.canRoute(row, col)) return;
    if (col < METERS) {
      // A meter input takes one source: the new crosspoint replaces the old, and the
      // meter's INPUT button follows (the host assigns and plays it). Clicking the lit
      // crosspoint empties that input (the host is told row -1).
      if (this.matrix[row][col]) {
        this.matrix[row][col] = false;
        this.refresh();
        this.onMeterInput?.(col + 1, -1);
        this.kick();
        return;
      }
      this.matrix.forEach((r, i) => { r[col] = i === row; });
      this.refresh();
      this.onMeterInput?.(col + 1, row);
      this.kick();
      return;
    }
    // Exclusive 1:1 routing: an output takes one input. Clicking the lit crosspoint
    // clears the output; any other crosspoint replaces its source.
    this.route(row, col, !this.matrix[row][col]);
    // Cue / HP goes to its own bus (HW 2), not the room: making its crosspoint is the unmute
    if (col === OUT_CUE && this.matrix[row][col]) this.outMutes[OUT_CUE] = false;
    if (col === OUT_SPEAKERS || col === OUT_CUE) this.syncMonitor(); // the crosspoint is the mute
    this.refresh();
    this.kick();
  }

  /** Exclusive 1:1: putting `row` on output `col` takes every other input off it. */
  private route(row: number, col: number, on: boolean): void {
    if (on) this.matrix.forEach((r, i) => { r[col] = i === row; });
    else this.matrix[row][col] = false;
  }

  /** Presets may list several sources per output: keep one (the selected input, else the first). */
  private exclusive(prefer?: number): void {
    const cols = this.matrix[0]?.length ?? 0;
    for (let c = 0; c < cols; c++) {
      const rows = this.matrix.map((r, i) => (r[c] ? i : -1)).filter((i) => i >= 0);
      if (rows.length > 1) this.route(prefer !== undefined && rows.includes(prefer) ? prefer : rows[0], c, true);
    }
  }

  selectInput(idx: number): void {
    if (!this.daemonOnline && idx >= IN_POD33) return; // generators and receivers need the TAP
    this.activeInput = idx;
    this.inputIsFlow = false;
    const audio = this.audio;
    this.resumeAudio();
    // One input at a time: a generator left running would keep playing under the new input.
    if (!isPod33Row(idx) && this.pod33Engaged) this.setPod33(false, false);
    if (idx !== IN_BITBUDDY && this.bitBuddyEngaged) this.setBitBuddy(false, false);
    if (isPod33Row(idx)) { this.usePod33Output(idx - IN_POD33); this.setPod33(true, false); }
    else if (idx === IN_BITBUDDY) this.setBitBuddy(true, false);
    else if (isRxRow(idx)) this.startReceiver(idx);
    else if (audio) {
      if (idx === IN_SOUNDCARD) audio.connectSoundCard(this.scDevice || null);
      else if (idx === 1) audio.connectSystemAudio('browser');
    }
    this.syncMonitor();
    this.hintFlow();
    this.refresh();
    this.kick();
  }

  private scWatch = false;

  /** CH 1's list: every sound card input the browser offers (names appear once audio is allowed). */
  private async loadSoundCards(): Promise<void> {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      this.scInputs = devs
        .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .map((d, i) => ({ id: d.deviceId, label: d.label || `Input ${i + 1}` }));
    } catch { this.scInputs = []; }
    const sel = this.container.querySelector<HTMLSelectElement>('[data-sc-pick]');
    if (!sel || document.activeElement === sel) return;
    const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
    const known = this.scInputs.some((d) => d.id === this.scDevice);
    // A sound card's outputs show up as "Monitor of …" inputs: listed as outputs to tap
    const isOut = (l: string) => /^monitor of /i.test(l);
    const ins = this.scInputs.filter((d) => !isOut(d.label));
    const outs = this.scInputs.filter((d) => isOut(d.label) && !/internal/i.test(d.label)); // not the TAP's internal buses
    const opt = (d: { id: string; label: string }, label = d.label) => `<option value="${esc(d.id)}">${esc(label)}</option>`;
    sel.innerHTML = '<option value="">Default input</option>'
      + (this.scDevice && !known ? `<option value="${esc(this.scDevice)}">(not connected)</option>` : '')
      + (ins.length ? `<optgroup label="Inputs">${ins.map((d) => opt(d)).join('')}</optgroup>` : '')
      + (outs.length ? `<optgroup label="Outputs (tap what a card plays)">${outs.map((d) => opt(d, '▶ ' + d.label.replace(/^monitor of /i, ''))).join('')}</optgroup>` : '');
    sel.value = this.scDevice;
  }

  /** Choose CH 1's sound card input; it plays straight away. */
  setSoundCard(deviceId: string): void {
    this.scDevice = deviceId;
    this.scDenied = false;
    try { localStorage.setItem('wr.scDevice', deviceId); } catch { /* ignore */ }
    // A loopback / monitor input loses its routes to the outputs (no feedback)
    this.matrix.forEach((r, i) => r.forEach((on, c) => { if (on && !this.canRoute(i, c)) r[c] = false; }));
    this.selectInput(IN_SOUNDCARD);
    void this.loadSoundCards(); // names appear once the browser has been allowed the input
  }

  /** Pick the stream a receiver row listens to; a live row switches over straight away. */
  setReceiver(idx: number, streamId: string): void {
    if (!isRxRow(idx)) return;
    if (streamId) this.rxChoice[idx] = streamId; else delete this.rxChoice[idx];
    try { localStorage.setItem('wr.rxChoice', JSON.stringify(this.rxChoice)); } catch { /* ignore */ }
    // Now listening to the TAP's own stream: its Repeater route would loop
    if (this.matrix[idx][OUT_REPEATER] && !this.canRoute(idx, OUT_REPEATER)) this.matrix[idx][OUT_REPEATER] = false;
    this.refresh();
    if (!streamId) {
      this.post('/api/receiver', { slot: RECEIVERS[idx].slot, stop: true });
      this.rxStatus[idx] = { active: false };
      this.renderRx();
      return;
    }
    this.startReceiver(idx); // listening from now on, played or not
  }

  /** Have the TAP receive the row's stream, then play the receiver's MXL flow. */
  private startReceiver(idx: number): void {
    const rx = RECEIVERS[idx];
    const ref = this.rxChoice[idx];
    if (!ref) { this.renderRx(); return; }
    // Already receiving that flow (or just asked to): play it, don't restart it
    const cur = this.rxStatus[idx];
    if (cur?.active && cur.ref === ref) {
      if (this.activeInput === idx) { this.onPlayFlow?.(rx.flow); this.onFlowHint?.(rx.flow); }
      return;
    }
    this.rxStatus[idx] = { active: true, status: 'starting', ref };
    this.renderRx();
    fetch(`${this.daemonUrl}/api/receiver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(this.rxBody(idx, ref)),
    }).catch(() => {}).finally(() => {
      if (this.activeInput === idx) { this.onPlayFlow?.(rx.flow); this.onFlowHint?.(rx.flow); }
    });
  }

  /** What POST /api/receiver takes to have receiver row `idx` listen to stream `ref` (none: stop it). */
  private rxBody(idx: number, ref: string): Record<string, unknown> {
    const slot = RECEIVERS[idx].slot;
    if (!ref) return { slot, stop: true };
    const mxl = ref.startsWith('mxl:');
    const label = this.rxAll().find((s) => s.id === ref)?.name
      ?? (mxl ? ref.slice(4) : ref.startsWith('v=') ? /^s=(.*)$/m.exec(ref)?.[1]?.trim() || 'custom SDP' : ref.split('/')[0]);
    return { slot, kind: mxl ? 'mxl' : 'aoip', ref: mxl ? ref.slice(4) : ref, label };
  }

  /** Change a receiver's AMS-81 (the TAP saves it); the reply is every fold-down. */
  private postAms(body: Record<string, unknown>): void {
    fetch(`${this.daemonUrl}/api/ams81`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => { if (d && !d.error) { this.ams81 = d; this.renderAms(); } })
      .catch(() => {});
  }

  /** AMS-81 rows: the lit selection, pairs past the stream's channels dark, the preset's mix grid. */
  private renderAms(): void {
    for (const k of Object.keys(RECEIVERS)) {
      const idx = +k;
      const row = this.rxEl?.querySelector<HTMLElement>(`[data-ams="${idx}"]`);
      const grid = this.rxEl?.querySelector<HTMLElement>(`[data-ams-grid="${idx}"]`);
      if (!row || !grid) continue;
      const a = this.ams81[RECEIVERS[idx].slot];
      const sel = amsSel(a?.select ?? '');
      const st = this.rxStatus[idx];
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
      const key = JSON.stringify([sel, mix ?? null, chs, chans.map((c) => this.amsMem[`${slot}|${sel}|${c + 1}`] ?? null)]);
      if (grid.dataset.key === key) continue;
      grid.dataset.key = key;
      mixEl.setAttribute('aria-label', `${sel} mix`);
      mixEl.querySelectorAll<HTMLElement>('[data-mix-ch]').forEach((strip) => {
        const c = +strip.dataset.mixCh! - 1;
        const live = chans.includes(c) && c < chs;
        const got = mix ? lrToPan(mix.L[c], mix.R[c]) : { level: null, pan: 0 };
        const on = got.level !== null;
        // A dark channel shows where its fader was left (CH ON brings it back there)
        const mem = on ? null : this.amsMem[`${slot}|${sel}|${c + 1}`];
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

  /** Receiver rows: the stream list and what the TAP says about each one. */
  private renderRx(): void {
    if (!this.built) return;
    // The data tab's marks: ● METER = on the meters (test point), ⇄ ROUTED = the other receiver listens to it
    const pointOf = (id: string) => (id.startsWith('mxl:') ? `mxl|${id.slice(4)}` : `aoip|${id}`);
    const live = Object.keys(RECEIVERS).filter((k) => this.rxStatus[+k]?.active && this.rxStatus[+k]?.ref).map((k) => [+k, this.rxStatus[+k].ref!] as const);
    const marks = (idx: number, id: string) => [pointOf(id) === this.meterPoint ? '● METER' : '', live.some(([r, ref]) => r !== idx && ref === id) ? '⇄ ROUTED' : ''].filter(Boolean).join(' ');
    const all = this.rxAll();
    const key = JSON.stringify([all, this.rxChoice, this.meterPoint, live]);
    const fresh = key !== this.rxKey;
    this.rxKey = key;
    for (const k of Object.keys(RECEIVERS)) {
      const idx = +k;
      const sel = this.rxEl?.querySelector<HTMLSelectElement>(`[data-rx-pick="${idx}"]`);
      const cur = this.rxChoice[idx] ?? '';
      if (sel && fresh && document.activeElement !== sel) {
        const known = all.some((s) => s.id === cur);
        const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
        const opt = (s: RxStream) => {
          const m = marks(idx, s.id);
          const cls = [s.idle ? 'wr-rx-idle' : '', m.includes('METER') ? 'wr-rx-meter' : m ? 'wr-rx-routed' : ''].filter(Boolean).join(' ');
          const tip = s.mxl ? `${s.id.slice(4)} · ${s.addr}${s.age ? ` · writing ${s.age}` : ''}${s.idle ? ' · writer stopped' : ''}` : s.addr;
          return `<option value="${esc(s.id)}"${cls ? ` class="${cls}"` : ''} title="${esc(tip)}">${esc([s.name, s.age, m].filter(Boolean).join(' · '))}</option>`;
        };
        const mxlDomains = [...new Set(this.rxMxl.map((s) => s.addr))];
        const custom = (r: string) => (r.startsWith('mxl:') ? `${r.slice(4)} (no MXL writer)` : r.startsWith('v=') ? `Custom SDP (${/^s=(.*)$/m.exec(r)?.[1]?.trim() || 'pasted'})` : /^\d+\.\d+\.\d+\.\d+:\d+/.test(r) ? r.replace(/\//g, ' · ') : `${r} (not heard)`);
        sel.innerHTML = `<option value="">${all.length ? 'Choose a stream…' : 'No streams announced'}</option>`
          + (cur && !known ? `<option value="${esc(cur)}">${esc(custom(cur))}</option>` : '')
          + this.rxStreams.map((s) => opt(s)).join('')
          + mxlDomains.map((dm) => `<optgroup label="MXL · ${esc(dm)}">${this.rxMxl.filter((s) => s.addr === dm).map((s) => opt(s)).join('')}</optgroup>`).join('')
          + `<option value="__ip">Address : port…</option><option value="__sdp">Paste an SDP…</option>`;
        sel.value = cur;
      }
      const st = this.rxStatus[idx];
      const stream = all.find((s) => s.id === cur);
      const state = !st?.active ? '' : st.error ? st.error : st.status === 'waiting' && st.hint ? st.hint : st.source || st.status || '';
      const addr = this.rxEl?.querySelector(`[data-rx-addr="${idx}"]`);
      if (addr) addr.textContent = stream?.addr ?? '';
      // Receivers tab: the status; router row: the flow it listens to (picked in the Receivers tab)
      for (const root of [this.container, this.rxEl]) {
        const info = root?.querySelector(`[data-rx-info="${idx}"]`);
        if (!info) continue;
        const inTab = root === this.rxEl;
        // a fault on the router row (user, 2026-12-04: "the row goes red"): the whole input row turns red, its info
        // stays the flow's name and the TAP's message is the tooltip, not a paragraph down the input column
        const err = !!st?.error;
        const said = inTab ? state : (stream?.name ?? cur) || 'no flow';
        // Receivers tab: a fault is no paragraph but the screen, two lines of big yellow, blinking (setDotAlarm)
        if (inTab && err) setDotAlarm(info, st!.error!);
        else if (inTab) { clearDotAlarm(info); info.textContent = said; }
        else setDotName(info, said, FAN_COLS);
        info.classList.toggle('wr-rx-error', err && inTab);
        if (!inTab) {
          info.closest('tr')?.classList.toggle('wr-row-fault', err);
          if (err) info.setAttribute('title', st!.error!); else info.removeAttribute('title');
        }
      }
    }
  }

  /**
   * The Speakers (HW 1) or Cue/HP (HW 2) output as its M475A drives it: INPUT keys = the router's
   * inputs (one at a time: the crosspoint of the hidden column; the lit key pressed again: off).
   * Choosing an input is the unmute, as the Cue/HP crosspoint always was. On the Speakers the wheel is
   * the speaker level (monitorGain) and MUTE the router's; Cue/HP keeps the TAP's knob and MUTE.
   */
  private outLink(col: number): RouterLink {
    const cur = () => this.matrix.findIndex((r) => r[col]);
    const link: RouterLink = {
      inputs: () => INPUTS.map((c, row) => ({ row, label: c.name, ok: this.canRoute(row, col) })),
      selected: cur,
      select: (row) => {
        const was = cur();
        if (row < 0) { if (was >= 0) this.toggleCrosspoint(was, col); return; }
        if (was !== row) this.toggleCrosspoint(row, col);
        if (this.matrix[row][col] && this.outMutes[col]) {
          this.outMutes[col] = false;
          this.syncMonitor();
          this.refresh();
        }
      },
      onChange: (cb) => this.onChange(() => cb()),
    };
    if (col !== OUT_SPEAKERS) return link;
    return {
      ...link,
      level: () => this.speakerLevel,
      setLevel: (v) => this.setSpeakerLevel(v),
      muted: () => this.outMutes[OUT_SPEAKERS],
      setMute: (m) => { if (this.outMutes[OUT_SPEAKERS] !== m) this.toggleOut('mute', OUT_SPEAKERS); },
    };
  }

  /** Force a source onto Monitor 1 (speakers) and unmute it. */
  routeToSpeakers(idx: number = this.activeInput): void {
    if (idx !== this.activeInput) this.selectInput(idx);
    this.route(idx, OUT_SPEAKERS, true);
    this.outMutes[OUT_SPEAKERS] = false;
    this.resumeAudio();
    this.audio?.setMonitor(true, this.monitorGain());
    this.post('/api/force_speakers');
    this.refresh();
  }

  /** Mirror the meter's INPUT 1-4 assignments: inputs[n] = router input on button n+1, or null. */
  setMeterInputs(inputs: (number | null)[]): void {
    for (let c = 0; c < METERS; c++) this.matrix.forEach((r, i) => { r[c] = inputs[c] === i; });
    this.meterInputs = inputs.slice(0, METERS);
    if (this.built) this.refresh();
  }

  applyPreset(name: string): void {
    const p = PRESETS[name];
    if (!p) return;
    this.matrix = cloneMatrix(p.matrix);
    for (let c = 0; c < METERS; c++) this.matrix.forEach((r, i) => { r[c] = this.meterInputs[c] === i; });
    this.exclusive(p.select);
    if (p.select !== undefined) this.selectInput(p.select);
    else this.refresh();
  }

  private toggleOut(kind: 'mute' | 'dim', idx: number): void {
    const arr = kind === 'mute' ? this.outMutes : this.outDims;
    arr[idx] = !arr[idx];
    if (idx === OUT_SPEAKERS || idx === OUT_CUE) {
      if (kind === 'mute') this.syncMonitor();
      else this.audio?.setMonitorVolume(this.monitorGain());
    }
    this.refresh();
  }

  setPod33(on: boolean, sync = true): void {
    this.bbLocalAt = Date.now();
    this.applyPod33(on, false);
    this.post('/api/test_tone', { ...this.toneBody(), restart: on });
    if (sync) { this.syncMonitor(); this.hintFlow(); this.refresh(); }
    this.kick();
  }

  /** Local POD-33 state (route + browser generator), without telling the daemon. */
  private applyPod33(on: boolean, sync = true): void {
    this.pod33Engaged = on;
    this.route(IN_POD33, OUT_SPEAKERS, on);
    if (on) this.audio?.startPod33Generator(this.pod33Config);
    else this.audio?.stopPod33Generator();
    this.restartSpitterIfExt();
    if (sync) { this.syncMonitor(); this.hintFlow(); this.refresh(); }
  }

  setBitBuddy(on: boolean, sync = true): void {
    this.bbLocalAt = Date.now();
    this.post('/api/bitbuddy', on ? this.bitBuddyPayload() : { active: false });
    this.applyBitBuddy(on, sync);
    this.kick();
  }

  /** Local state for the shared Bit Buddy; sound comes from the browser only when the daemon is away. */
  private applyBitBuddy(on: boolean, sync = true): void {
    this.bitBuddyEngaged = on;
    this.route(IN_BITBUDDY, OUT_SPEAKERS, on);
    if (on && !this.daemonOnline) this.audio?.startBitBuddyGenerator(this.spitterAudioConfig());
    else this.audio?.stopBitBuddyGenerator();
    // With the TAP the spitter plays there: the meters read its flow (else they hear nothing)
    if (on && this.daemonOnline && this.activeInput === IN_BITBUDDY) this.onPlayFlow?.(FLOW_BITS);
    if (sync) { this.syncMonitor(); this.hintFlow(); this.refresh(); }
  }

  private bitBuddyPayload() {
    const b = this.bitBuddyConfig;
    return {
      active: true, pattern: b.pattern, pro_mode: b.proMode, audio_data: b.audioData === 'audio', sample_rate: b.sampleRate,
      level_db: b.level, tone_hz: b.tone, ext: b.ext, ch_b: b.bOff ? 'off' : b.invert ? (b.cycle ? 'cycle_invert' : 'invert') : b.cycle ? 'cycle' : 'on',
      validity: b.invalid, fault: b.fault ?? 'clean', ext_locked: this.extRefLocked,
    };
  }

  /**
   * The Bit Spitter's looped file (WAV / MP3, decoded by the page): sent to the TAP as
   * 16-bit stereo so it plays there too, then selected as the source.
   */
  async setBitBuddyFile(name: string, l: Float32Array, r: Float32Array, rate: number): Promise<boolean> {
    let ok = true;
    if (this.daemonOnline) {
      const pcm = new Int16Array(l.length * 2);
      for (let i = 0; i < l.length; i++) {
        pcm[2 * i] = Math.max(-32768, Math.min(32767, Math.round(l[i] * 32767)));
        pcm[2 * i + 1] = Math.max(-32768, Math.min(32767, Math.round(r[i] * 32767)));
      }
      const bytes = new Uint8Array(pcm.buffer);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      ok = await fetch(`${this.daemonUrl}/api/bitbuddy/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, rate, pcm_b64: btoa(bin) }),
      }).then((res) => res.ok, () => false);
    }
    this.setBitBuddyConfig({ pattern: 'file', fileName: name });
    return ok;
  }

  /**
   * ABS-1 SAMPLE RATE = EXT locks to an AES reference. In XTM the reference is
   * the POD-33 DARS generator: engaged at a rate the CS8412 accepts (30-50 kHz).
   */
  get extRefLocked(): boolean {
    return this.pod33Engaged && this.pod33Config.refClock !== 'int96';
  }

  /** Config handed to the audio engine: `ext` there means "EXT selected and unlocked" (muted). */
  private spitterAudioConfig(): BitBuddyConfig {
    const b = this.bitBuddyConfig;
    return { ...b, ext: b.ext && !this.extRefLocked };
  }

  private restartSpitterIfExt(): void {
    if (!this.bitBuddyEngaged || !this.bitBuddyConfig.ext) return;
    // EXT follows the POD-33 reference: the TAP or the browser re-locks (or mutes)
    if (this.daemonOnline) this.post('/api/bitbuddy', { ...this.bitBuddyPayload(), restart: true });
    else this.audio?.startBitBuddyGenerator(this.spitterAudioConfig());
  }

  /** Play POD-33 output n (0-3): its own frequency, level and channel, the unit's reference. */
  /** Play POD-33 output n (0-3): it becomes the output the POD-33 sends, and the POD-33 runs. */
  playPod33Output(n: number): void {
    this.usePod33Output(n);
    this.setPod33(true);
  }

  private usePod33Output(n: number): void {
    this.pod33Out = Math.max(0, Math.min(POD33_OUTS - 1, n));
    Object.assign(this.pod33Config, this.pod33Outputs[this.pod33Out]);
  }

  /** The output being played, as the TAP's /api/test_tone takes it. */
  private toneBody(c: Pod33Config = this.pod33Config) {
    return { freq: c.freq, freq_r: c.freqR ?? null, level_db: c.levelDb, channel: c.channelMode, beep_hz: c.beep ?? 0, beep_left: !!c.beepLeft, pps: c.pps ?? 0 };
  }

  /** Update one POD-33 output (0-3); the one playing restarts with it. */
  setPod33Output(n: number, patch: Partial<Pick<Pod33Config, 'freq' | 'freqR' | 'levelDb' | 'channelMode' | 'beep' | 'beepLeft' | 'pps'>>): void {
    const out = this.pod33Outputs[n];
    if (!out) return;
    Object.assign(out, patch);
    if (n === this.pod33Out) {
      this.setPod33Config(patch);
      if (this.pod33Engaged) this.post('/api/test_tone', { ...this.toneBody(), restart: true });
    } else this.refresh();
  }

  /** Update POD-33 settings (restarts the generator if it is running). Frequency, level and
   *  channel apply to the output being played; the reference lock to the whole unit. */
  setPod33Config(patch: Partial<Pod33Config>): void {
    const { refClock: _ref, ...perOut } = patch;
    Object.assign(this.pod33Outputs[this.pod33Out], perOut);
    Object.assign(this.pod33Config, patch);
    if (this.pod33Engaged) this.audio?.startPod33Generator(this.pod33Config);
    this.restartSpitterIfExt();
    this.refresh();
  }

  /** Update ABB-1 settings (restarts the generator if it is running). */
  setBitBuddyConfig(patch: Partial<BitBuddyConfig>): void {
    Object.assign(this.bitBuddyConfig, patch);
    if (!this.bitBuddyEngaged) { /* off: just remember the settings */ }
    else if (this.daemonOnline) this.post('/api/bitbuddy', { ...this.bitBuddyPayload(), restart: true });
    else this.audio?.startBitBuddyGenerator(this.spitterAudioConfig());
    this.refresh();
  }

  /** Subscribe to state changes (routing, generators, mutes). Returns an unsubscribe function. */
  onChange(cb: (router: WebRouter) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // ───────────────────────────── visuals ─────────────────────────────

  /** True while an MXL flow picked elsewhere (Data view) is the meter source instead of a router input. */
  get externalSource(): boolean {
    const own = this.inputIsFlow && (this.audio as any)?.mxlFeed?.flowId === 'wbs-flow-master-stereo';
    return this.audio?.sourceType === 'mxl' && !isRxRow(this.activeInput) && !own;
  }

  /** The meter reads the TAP's master bus as Soundcard In (only while that flow is the one metered). */
  private inputIsFlow = false;

  /**
   * The meter's INPUT button plays router input `idx` by itself (no source is switched here):
   * mark it as the router's active input so its strip, its column and its needles follow.
   */
  markInput(idx: number): void {
    this.activeInput = idx;
    this.inputIsFlow = true;
    this.syncMonitor();
    this.refresh();
  }

  private isInputLive(i: number): boolean {
    return (i === this.activeInput && !this.externalSource) || (isPod33Row(i) && this.pod33Engaged) || (i === IN_BITBUDDY && this.bitBuddyEngaged);
  }

  /** Sync every button/LED/class to current state. Cheap; called after each change. */
  refresh(): void {
    const root = this.container;
    // Only a possible route is a button; without the TAP only the tab and sound card remain
    root.classList.toggle('wr-tap-off', !this.daemonOnline);
    root.querySelectorAll<HTMLButtonElement>('.wr-matrix-btn[data-row]').forEach((b) => {
      const ok = this.canRoute(+b.dataset.row!, +b.dataset.col!);
      b.classList.toggle('wr-na', !ok);
      b.disabled = !ok;
      b.classList.toggle('connected', ok && this.matrix[+b.dataset.row!][+b.dataset.col!]);
    });
    INPUTS.forEach((_, i) => {
      const live = this.isInputLive(i);
      root.querySelector(`#wrInStrip${i}`)?.classList.toggle('selected', live);
      root.querySelector(`#wrInMeter${i}`)?.classList.toggle('selected', live);
      root.querySelector(`#wrInStrip${i}`)?.closest('tr')?.classList.toggle('live', live);
    });
    OUTPUTS.forEach((_, i) => {
      root.querySelector(`[data-out-dim="${i}"]`)?.classList.toggle('active', this.outDims[i]);
    });
    // An output column is live when any live input is routed to it.
    OUTPUTS.forEach((_, o) => {
      const on = INPUTS.some((_, r) => this.isInputLive(r) && this.matrix[r][o]);
      root.querySelector(`#wrOutStrip${o}`)?.classList.toggle('selected', on);
    });

    this.queueWires();
    this.syncTxNames();
    this.listeners.forEach((cb) => cb(this));
  }

  private queueWires(): void {
    if (this.wireFrame) return;
    this.wireFrame = requestAnimationFrame(() => { this.wireFrame = 0; this.drawWires(); });
  }

  /**
   * The signal flow, drawn: each made crosspoint gets a wire from its input strip, left to
   * right along the row to the crosspoint, then up the column to the output, in the input's
   * channel colour. Wires pass behind the other crosspoints (broken around their buttons).
   */
  private drawWires(): void {
    const svg = this.container.querySelector<SVGSVGElement>('.wr-wires:not(.wr-fans)');
    const wrap = svg?.parentElement;
    if (!svg || !wrap) return;
    const box = wrap.getBoundingClientRect();
    if (!box.width) return; // hidden: drawn again when shown
    svg.setAttribute('width', String(wrap.scrollWidth));
    svg.setAttribute('height', String(wrap.scrollHeight));
    // The Rack zooms its modules (CSS zoom): the screen boxes are zoomed, the SVG's own units are not
    const z = (wrap as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1;
    const rel = (r: DOMRect) => ({ l: (r.left - box.left) / z, r: (r.right - box.left) / z, t: (r.top - box.top) / z, b: (r.bottom - box.top) / z });
    const btns = new Map<string, ReturnType<typeof rel>>();
    this.container.querySelectorAll<HTMLElement>('.wr-matrix-btn[data-row]').forEach((b) => btns.set(`${b.dataset.row},${b.dataset.col}`, rel(b.getBoundingClientRect())));
    const GAP = 3;
    // A straight run from a to b on one axis, with gaps where buttons sit on it.
    const run = (fixed: number, a: number, b: number, holes: [number, number][], horiz: boolean): string => {
      const cuts = holes.filter(([h0, h1]) => h1 > a && h0 < b).sort((x, y) => x[0] - y[0]);
      let d = '', at = a;
      for (const [h0, h1] of cuts) {
        if (h0 - GAP > at) d += horiz ? `M${at},${fixed}H${h0 - GAP}` : `M${fixed},${at}V${h0 - GAP}`;
        at = Math.max(at, h1 + GAP);
      }
      if (b > at) d += horiz ? `M${at},${fixed}H${b}` : `M${fixed},${at}V${b}`;
      return d;
    };
    const fans = this.container.querySelector<SVGSVGElement>('.wr-fans');
    if (fans) {
      fans.setAttribute('width', String(wrap.scrollWidth));
      fans.setAttribute('height', String(wrap.scrollHeight));
      fans.innerHTML = this.fanScreens(rel).join('');
    }
    const paths: string[] = [];
    INPUTS.forEach((_, r) => {
      const strip = this.container.querySelector(`#wrInStrip${r}`);
      const tag = strip?.querySelector('.wr-strip-tag');
      if (!strip || !tag) return;
      const colour = getComputedStyle(tag).backgroundColor;
      const live = this.isInputLive(r);
      // from the meters module's edge (the names module is left of it)
      const s0 = rel((this.container.querySelector(`#wrInMeter${r}`) ?? strip).getBoundingClientRect());
      const cols = GRID_COLS.filter((c) => this.matrix[r][c] && btns.has(`${r},${c}`));
      if (!cols.length) return;
      const rowBtns = OUTPUTS.map((_, c) => btns.get(`${r},${c}`)!).filter(Boolean);
      // the row's own centre: its two columns of buttons sit 5 px up and 5 px down of it
      const y = rowBtns.reduce((a, b) => a + (b.t + b.b) / 2, 0) / rowBtns.length;
      const far = btns.get(`${r},${Math.max(...cols)}`)!;
      // Along the row: from the strip to the last crosspoint it makes
      let d = run(y, s0.r, far.l - GAP, rowBtns.filter((b) => b !== far).map((b) => [b.l, b.r]), true);
      for (const c of cols) {
        const b = btns.get(`${r},${c}`)!;
        const x = (b.l + b.r) / 2;
        const head = this.container.querySelector(`#wrOutStrip${c}`);
        const hr = head ? rel(head.getBoundingClientRect()) : null;
        const colBtns = INPUTS.map((_, i) => btns.get(`${i},${c}`)!).filter((v) => v && v !== b).map((v): [number, number] => [v.t, v.b]);
        // Up the column to a top meter, down it to a bottom one (the second output of a module)
        if (hr && hr.t > b.b) d += run(x, b.b + GAP, hr.t, colBtns, false);
        else d += run(x, hr ? hr.b : 0, b.t - GAP, colBtns, false);
      }
      paths.push(`<path d="${d}" stroke="${colour}" class="wr-wire${live ? ' live' : ''}"/>`);
    });
    svg.innerHTML = paths.join('');
  }

  /**
   * The M498's screens fanned out (user, 2026-12-05: "the text here can fan out and have a line fanning to the vu
   * meter"): the input screens spread evenly down the whole screens module, from under its head to above its foot,
   * each a line from its right edge to its own VU, which stays on its row of crosspoints. Returns the lines.
   */
  private fanScreens(rel: (r: DOMRect) => { l: number; r: number; t: number; b: number }): string[] {
    const top = this.container.querySelector('.wr-mod-top > .wr-grid-inn');
    const foot = this.container.querySelector('.wr-mod-foot > .wr-grid-inn');
    if (!top || !foot) return [];
    const rows = INPUTS.map((_, r) => r).filter((r) => (this.container.querySelector(`#wrInStrip${r}`)?.closest('tr') as HTMLElement | null)?.offsetHeight);
    const a = rel(top.getBoundingClientRect()).b + 4, b = rel(foot.getBoundingClientRect()).t - 4;
    const pitch = (b - a) / Math.max(1, rows.length);
    const lines: string[] = [];
    rows.forEach((r, i) => {
      const strip = this.container.querySelector<HTMLElement>(`#wrInStrip${r}`)!;
      const cell = rel(strip.closest('th')!.getBoundingClientRect());
      const want = a + (i + 0.5) * pitch;
      strip.style.transform = `translateY(${(want - (cell.t + cell.b) / 2).toFixed(1)}px)`;
      // the VU's own face: the drawn meter, not the cell it is centred in
      // (its SVG spans the cell; the face is centred in it at its viewBox's shape)
      const svg = [...this.container.querySelectorAll<SVGSVGElement>(`#wrInMeter${r} svg`)].find((e) => e.getBoundingClientRect().width > 4);
      if (!svg) return;
      const box = svg.getBoundingClientRect(), vb = svg.viewBox?.baseVal;
      const fw = vb?.width && vb.height ? Math.min(box.width, (box.height * vb.width) / vb.height) : box.width;
      const s = rel(strip.getBoundingClientRect()), m = rel(new DOMRect(box.left + (box.width - fw) / 2, box.top, fw, box.height));
      const x0 = s.r, y0 = want, x1 = m.l - 2, y1 = (m.t + m.b) / 2, mx = (x0 + x1) / 2;
      lines.push(`<path class="wr-fan${this.isInputLive(r) ? ' live' : ''}" d="M${x0.toFixed(1)},${y0.toFixed(1)}C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}"/>`);
    });
    return lines;
  }

  // ───────────────────────────── metering ─────────────────────────────

  /** A POD-33 output's level (VU dB L, R) from its own settings (default: the one playing). */
  private pod33Db(n = this.pod33Out): [number, number] {
    const { levelDb, channelMode: m, freq, beep, beepLeft, pps } = this.pod33Outputs[n] ?? this.pod33Config;
    const cal = freq === 0 || levelDb <= -100 ? -60 : levelDb + 18; // dBFS → VU (0 VU = -18 dBFS)
    // A beep: the tone is off for the second half of each 1/beep s, on both sides or the left only (as the TAP makes it)
    // (on the clock, as the TAP counts it: every tick on the UTC second; a PPS pulse is too short to show, so it flicks)
    const gap = pps ? ((Date.now() / 1000) * pps) % 1 >= Math.max(0.1, 0.01 * pps) : !!beep && ((Date.now() / 1000) * beep) % 1 >= 0.5;
    return [m === 'right' || gap ? -60 : cal, m === 'left' || (gap && !beepLeft) ? -60 : cal];
  }

  private bitBuddyDb(): [number, number] {
    const b = this.bitBuddyConfig, p = b.pattern;
    if (b.ext && !this.extRefLocked) return [-60, -60]; // EXT with no reference: clock stopped, muted
    const base = p === 'tone' ? (b.level === null ? -60 : b.level) : p === 'minmax' ? -1 : -14;
    const j = p === 'tone' ? 0 : Math.sin(Date.now() / 90) * 1.5;
    const bMuted = b.bOff || (b.cycle && Math.floor(Date.now() / 520) % 2 === 1);
    return [base + j, bMuted ? -60 : base - j];
  }

  private setMeter(l: Element | undefined, r: Element | undefined, dbL: number, dbR: number, p?: Element | null, phase = 0): void {
    const a = this.art;
    const ang = (db: number) => (a ? a.angle(db) : vuDbToAngle(db)).toFixed(1);
    const [xl, xr, y] = a ? [a.pivot[0], a.pivot[0], a.pivot[1]] : [PIVOT_L, PIVOT_R, PIVOT_Y];
    l?.setAttribute('transform', `rotate(${ang(dbL)} ${xl} ${y})`);
    r?.setAttribute('transform', `rotate(${ang(dbR)} ${xr} ${y})`);
    if (p) {
      // PHASE on the face's percentage scale (100% = 0 VU): p% = 20·log10(p) VU, at rest with nothing
      const v = Math.max(0, Math.min(1, phase));
      p.setAttribute('transform', `rotate(${v > 0.01 ? ang(20 * Math.log10(v)) : ang(-60)} ${xl} ${y})`);
    }
  }

  /**
   * PHASE needle position of a pair on the percentage scale, (correlation + 1) / 2: 1 (100 %) in phase,
   * 0.5 (50 %) one side only, 0 (0 %) fully out of phase (user, 2026-12-01: "100 % out of phase → 0").
   */
  private static phasePos(db: [number, number], kind: 'stereo' | 'invert' | 'one'): number {
    const l = db[0] > -55, r = db[1] > -55;
    if (!l && !r) return 0;
    if (!(l && r) || kind === 'one') return 0.5;
    return kind === 'invert' ? 0 : 1;
  }

  /** What a row carries, for its PHASE needle (live audio uses the engine's correlation). */
  private rowPhase(i: number, db: [number, number], corr: number | null): number {
    if (isPod33Row(i)) {
      const m = (this.pod33Outputs[i - IN_POD33] ?? this.pod33Config).channelMode;
      return WebRouter.phasePos(db, m === 'invert' ? 'invert' : m === 'stereo' ? 'stereo' : 'one');
    }
    if (i === IN_BITBUDDY && this.bitBuddyEngaged) {
      const b = this.bitBuddyConfig;
      return WebRouter.phasePos(db, b.bOff ? 'one' : b.invert ? 'invert' : 'stereo');
    }
    if (corr === null || (db[0] <= -55 && db[1] <= -55)) return 0;
    return Math.max(0, Math.min(1, (corr + 1) / 2));
  }

  /** The shared tab behind CH 2 (from the audio engine), or null when nothing is shared. */
  get tabInfo(): BrowserTabInfo | null {
    const t = this.audio?.tabInfo;
    return t && t.live ? t : null;
  }

  /** Name CH 2 after the shared tab and show its origin, format and live level. */
  private renderTabStrip(levels?: WebRouterLevels | null): void {
    const t = this.tabInfo;
    const key = t ? `${t.title}|${t.origin}|${t.sampleRate}|${t.channelCount}|${t.startedAt}` : '';
    if (key !== this.tabKey) {
      this.tabKey = key;
      this.tabPeak = -120;
      const kind = !t ? 'Browser Tab' : t.surface === 'browser' ? 'Tab' : t.surface === 'window' ? 'Window' : 'Screen';
      const name = t ? `${kind}: ${t.title}` : 'Browser Tab';
      this.setWhat(IN_TAB, t ? t.title : 'nothing shared');
      const row = this.container.querySelector('#wrRowName' + IN_TAB);
      if (row) { row.textContent = `${IN_TAB + 1}: ${name.length > 30 ? name.slice(0, 29) + '…' : name}`; (row as HTMLElement).title = t ? this.tabTooltip(t) : ''; }
      const strip = this.container.querySelector<HTMLElement>('#wrInStrip' + IN_TAB);
      if (strip) strip.title = t ? this.tabTooltip(t) : `${INPUTS[IN_TAB].name} — ${INPUTS[IN_TAB].sub}`;
    }
    if (!this.tabInfoEl) return;
    if (!t) { this.tabInfoEl.textContent = ''; return; }
    const live = this.activeInput === IN_TAB && levels?.dbfs;
    let lvl = '';
    if (live) {
      const pk = Math.max(levels!.dbfs![0], levels!.dbfs![1]);
      this.tabPeak = Math.max(pk, this.tabPeak - 0.15); // slow-falling peak hold
      lvl = ` · ${pk > -100 ? pk.toFixed(1) : '-∞'} dBFS (pk ${this.tabPeak > -100 ? this.tabPeak.toFixed(1) : '-∞'})`;
    }
    const fmt = [t.origin, t.sampleRate ? `${(t.sampleRate / 1000).toFixed(1)} kHz` : '', t.channelCount ? `${t.channelCount} ch` : '']
      .filter(Boolean).join(' · ');
    this.tabInfoEl.textContent = `${fmt}${lvl}`;
  }

  private tabTooltip(t: BrowserTabInfo): string {
    const lines = [
      `Shared ${t.surface === 'browser' ? 'tab' : t.surface}: ${t.title}`,
      t.origin ? `Origin: ${t.origin}` : '',
      t.audioLabel ? `Audio track: ${t.audioLabel}` : '',
      t.sampleRate ? `Format: ${t.sampleRate} Hz · ${t.channelCount ?? '?'} ch` : '',
      t.width && t.height ? `Surface: ${t.width}×${t.height}` : '',
      `Shared since ${new Date(t.startedAt).toLocaleTimeString()}`,
    ];
    return lines.filter(Boolean).join('\n');
  }

  /** TAP flows behind the inputs: POD-33 AES1-4 (ref tone), Bit Buddy, the two receivers. */
  private static readonly SRC_FLOWS: Record<string, number[]> = {
        'wbs-flow-bit-spitter': [IN_BITBUDDY],
    'wbs-network-ams81': [7],
    'wbs-moip-ams81': [8],
  };
  /** The streams as received, every channel (the rows above route their AMS-81 fold) */
  private static readonly RX_FLOWS: Record<string, number> = { 'wbs-network-rx': 7, 'wbs-moip-rx': 8 };
  private outCh: Record<number, number[]> = {};
  /** Each MXL output's own flow: flow → output indexes (MXL67-1 … 6, in OUTPUTS' order) */
  private static readonly OUT_FLOWS: Record<string, number[]> = Object.fromEntries(
    [['wbs-flow-master-stereo', 'MXL67-1'], ['wbs-flow-ref-tone', 'MXL67-2'], ['wbs-flow-ref-tone-low', 'MXL67-3'], ['wbs-flow-bit-spitter', 'MXL67-4'],
      ['wbs-network-ams81', 'MXL67-5'], ['wbs-moip-ams81', 'MXL67-6']].map(([f, t]) => [f, [OUTPUTS.findIndex((o) => o.tag === t)]]));

  /** Keep every source's level fresh: TAP flow meters (5 a second) and the sound card probe. */
  private listen(): void {
    const now = performance.now();
    if (!this.srcBusy && now - this.srcAt > 200) {
      this.srcAt = now;
      this.srcBusy = true;
      const drop = () => { for (const k of Object.keys(this.srcDb)) if (+k !== IN_SOUNDCARD && +k !== IN_TAB) delete this.srcDb[+k]; this.srcCh = {}; this.outCh = {}; };
      fetch(`${this.daemonUrl}/api/mxl/rings?bins=60`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => {
          drop();
          this.srcCh = {};
          this.outCh = {};
          // RMS dBFS → VU (0 VU = -18 dBFS, EBU alignment)
          const vu = (c: any) => (typeof c?.rms_db === 'number' && c.rms_db > -100 ? c.rms_db + 18 : -60);
          for (const f of d?.flows ?? []) {
            const rx = WebRouter.RX_FLOWS[f.flow_id];
            if (rx !== undefined && (f.channels ?? []).length > 2) this.srcCh[rx] = f.channels.map(vu);
            // every metering point N channels: an output's flow, an input's flow, all channels
            const n = (f.channels ?? []).length;
            for (const o of WebRouter.OUT_FLOWS[f.flow_id] ?? []) if (n > 2) this.outCh[o] = f.channels.map(vu);
            for (const r of WebRouter.SRC_FLOWS[f.flow_id] ?? []) if (n > 2 && rx === undefined && !this.srcCh[r]) this.srcCh[r] = f.channels.map(vu);
            const rows = WebRouter.SRC_FLOWS[f.flow_id];
            if (!rows) continue;
            const ch = f.channels ?? [];
            // a 5.1 flow (the AMS-81's Lo/Ro, passed through) on a stereo VU: its ITU fold, in power
            const p = (c: any) => (typeof c?.rms_db === 'number' && c.rms_db > -100 ? 10 ** (c.rms_db / 10) : 0);
            const fold = (a: number, s: number) => { const w = p(ch[a]) + 0.5 * p(ch[2]) + 0.5 * p(ch[s]); return w > 0 ? 10 * Math.log10(w) + 18 : -60; };
            const db: [number, number] = ch.length >= 6 ? [fold(0, 4), fold(1, 5)] : [vu(ch[0]), vu(ch[1] ?? ch[0])];
            rows.forEach((r) => { this.srcDb[r] = db; });
          }
        })
        .catch(drop)
        .finally(() => { this.srcBusy = false; });
    }
    this.probeSoundCard();
    this.probeTab();
  }

  /** CH 2 keeps listening to the shared tab while another input plays (the share stays open). */
  private tabProbe: { ctx: AudioContext; an: AnalyserNode[]; stream: MediaStream } | null = null;
  private probeTab(): void {
    const stream = this.audio?.tabStream?.() ?? null;
    if (this.tabProbe && this.tabProbe.stream !== stream) {
      void this.tabProbe.ctx.close();
      this.tabProbe = null;
      delete this.srcDb[IN_TAB];
    }
    if (!stream) return;
    if (!this.tabProbe) {
      const ctx = new AudioContext();
      const split = ctx.createChannelSplitter(2);
      ctx.createMediaStreamSource(stream).connect(split);
      const an = [0, 1].map((c) => { const a = ctx.createAnalyser(); a.fftSize = 2048; split.connect(a, c); return a; });
      this.tabProbe = { ctx, an, stream };
    }
    const rms = (a: AnalyserNode) => {
      a.getFloatTimeDomainData(this.scBuf);
      let sum = 0;
      for (let i = 0; i < this.scBuf.length; i++) sum += this.scBuf[i] * this.scBuf[i];
      const r = Math.sqrt(sum / this.scBuf.length);
      return r > 1e-5 ? 20 * Math.log10(r) + 18 : -60;
    };
    const prev = this.srcDb[IN_TAB] ?? [-60, -60];
    const k = 0.12;
    const [l, r] = this.tabProbe.an;
    this.srcDb[IN_TAB] = [prev[0] + (rms(l) - prev[0]) * k, prev[1] + (rms(r) - prev[1]) * k];
  }

  /** CH 1 listens to its sound card all the time (its own small analyser, not the meter's input). */
  private probeSoundCard(): void {
    const id = this.scDevice || 'default';
    if (this.scProbe && this.scProbe.id !== id) this.closeProbe();
    if (!this.scProbe) {
      if (this.scOpening || this.scDenied || !navigator.mediaDevices?.getUserMedia) return;
      this.scOpening = true;
      navigator.mediaDevices.getUserMedia({ audio: { deviceId: this.scDevice ? { exact: this.scDevice } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } })
        .then((stream) => {
          const ctx = new AudioContext();
          const src = ctx.createMediaStreamSource(stream);
          const split = ctx.createChannelSplitter(2);
          src.connect(split);
          const an = [0, 1].map((c) => { const a = ctx.createAnalyser(); a.fftSize = 2048; split.connect(a, c); return a; });
          this.scProbe = { ctx, an, stream, id };
          void this.loadSoundCards(); // names are readable now
        })
        .catch(() => { this.scDenied = true; })
        .finally(() => { this.scOpening = false; });
      return;
    }
    const rms = (a: AnalyserNode) => {
      a.getFloatTimeDomainData(this.scBuf);
      let sum = 0;
      for (let i = 0; i < this.scBuf.length; i++) sum += this.scBuf[i] * this.scBuf[i];
      const r = Math.sqrt(sum / this.scBuf.length);
      return r > 1e-5 ? 20 * Math.log10(r) + 18 : -60; // dBFS → VU, 0 VU = -18 dBFS
    };
    const [l, r] = this.scProbe.an;
    const prev = this.srcDb[IN_SOUNDCARD] ?? [-60, -60];
    const k = 0.12; // ~300 ms VU ballistics at 60 fps
    this.srcDb[IN_SOUNDCARD] = [prev[0] + (rms(l) - prev[0]) * k, prev[1] + (rms(r) - prev[1]) * k];
  }

  private closeProbe(): void {
    this.scProbe?.stream.getTracks().forEach((t) => t.stop());
    void this.scProbe?.ctx.close();
    this.scProbe = null;
    delete this.srcDb[IN_SOUNDCARD];
  }

  /** Per-frame hook: move needles from the host's live levels. */
  render(levels?: WebRouterLevels | null): void {
    if (!this.built || !isShown(this.container)) return; // lazy: the needles move only while the router is on screen
    // The host's meter is built after the router: once it exists, redraw the strips with it.
    if (this.meterArt && this.artTries++ % 30 === 0) {
      if (!this.art) {
        const art = this.meterArt();
        if (art) { this.art = art; this.mount(); return; }
      } else if (document.getElementById(this.art.href) !== this.artSrc) {
        this.fillArt(); // the host rebuilt its meter (power, lamp, style, theme): copy it again
      }
    }
    const vuL = levels?.vuDb ? levels.vuDb[0] : -60;
    const vuR = levels?.vuDb ? levels.vuDb[1] : -60;
    const n = this.needles;
    if (this.externalSource !== this.wasExternal) { this.wasExternal = this.externalSource; this.refresh(); }
    this.renderTabStrip(levels);

    // Each input's own level: generators from their settings, the playing source from the engine.
    this.listen();
    // Every input is always listening: its own level, whether it is playing or not.
    const rowDb = INPUTS.map((_, i): [number, number] => {
      // A POD-33 output has signal only while the POD-33 runs (if it glows it goes)
      if (isPod33Row(i)) return this.pod33Engaged ? this.pod33Db(i - IN_POD33) : [-60, -60];
      if (this.srcDb[i]) return this.srcDb[i];
      if (i === IN_BITBUDDY && this.bitBuddyEngaged) return this.bitBuddyDb();
      if (i === this.activeInput && !this.externalSource && (i !== IN_TAB || this.tabInfo)) return [vuL, vuR];
      return [-60, -60];
    });
    const corr = typeof levels?.phaseCorrelation === 'number' ? levels.phaseCorrelation : null;
    const rowP = rowDb.map((db, i) => this.rowPhase(i, db, i === this.activeInput ? corr : null));
    rowDb.forEach((db, i) => this.setMeter(n.inL[i], n.inR[i], db[0], db[1], n.inP[i], rowP[i]));
    this.drawChannelBars();
    // A connected crosspoint's red LED glows while signal goes through it (if it glows it goes; user, 2026-12-03)
    this.container.querySelectorAll<HTMLElement>('.wr-matrix-btn[data-row]').forEach((b) => {
      const r = +b.dataset.row!, o = +b.dataset.col!;
      const db = rowDb[r];
      b.classList.toggle('wr-signal', this.matrix[r][o] && this.isInputLive(r) && !this.outMutes[o] && Math.max(db[0], db[1]) > -50);
    });
    // An output hears the power sum of the inputs routed to it, so each meter shows its own inputs.
    const sumDb = (dbs: number[]) => {
      const p = dbs.reduce((a, d) => a + (d > -60 ? Math.pow(10, d / 10) : 0), 0);
      return p > 0 ? 10 * Math.log10(p) : -60;
    };

    OUTPUTS.forEach((_, o) => {
      const dim = (this.outDims[o] ? -20 : 0)
        + (o === OUT_SPEAKERS ? 20 * Math.log10(Math.max(1e-3, this.speakerLevel)) : 0);
      let db: [number, number] = [-60, -60];
      if (!this.outMutes[o]) {
        if ((o === OUT_POD33 || o === OUT_POD33_LOW) && this.pod33Engaged) db = this.pod33Db();
        else if (o === OUT_BITS && this.bitBuddyEngaged) {
          // The transmitter's L channel blinks on the Bit Spitter's ~0.5 s cycle
          const bits = this.bitBuddyDb();
          db = [Math.floor(Date.now() / 520) % 2 === 1 ? -60 : bits[0], bits[1]];
        }
        else {
          const routed = INPUTS.map((_, r) => r).filter((r) => this.matrix[r][o] && this.isInputLive(r));
          if (routed.length) db = [sumDb(routed.map((r) => rowDb[r][0])), sumDb(routed.map((r) => rowDb[r][1]))];
          else if (this.externalSource && o < METERS) db = [vuL, vuR]; // an MXL flow drives the meters directly
        }
        db = [clampDb(db[0] + dim), clampDb(db[1] + dim)];
      }
      this.outDb[o] = db;
      // an output's phase: its live routed input's (the first), or the engine's for an MXL feed
      const src = INPUTS.map((_, r) => r).find((r) => this.matrix[r][o] && this.isInputLive(r));
      const outP = this.outMutes[o] || (db[0] <= -55 && db[1] <= -55) ? 0
        : src !== undefined ? rowP[src] : corr !== null ? Math.max(0, Math.min(1, 0.75 + 0.25 * corr)) : 0;
      this.setMeter(n.outL[o], n.outR[o], db[0], db[1], n.outP[o], outP);
    });
  }
}
