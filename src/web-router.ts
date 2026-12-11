/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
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
 * 8 inputs × 16 outputs (MTR 1-4, RTR 1-12). CH 8 is the receiver: the TAP joins the chosen network stream
 * (AES67 / RAVENNA / SAP, an RX line) into its own MXL ring.
 */

import { onState } from '../../src/state/statebase';
import { refill } from '../../src/modules/masking-tape';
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
import { clampDb, renderSquareMeterPair, sqAngle, SQ_PIVOT } from './vu-meter';
import { installKnobDefs } from '../../src/modules/insert-rack';
import { setDotName, setDotAlarm, clearDotAlarm } from '../../src/views/xtm/lib/dot-name';
import { registerApiHover, type ApiTarget } from '../../src/app/api-hover';
import { shownFrames, shownEvery, isShown } from '../../src/modules/visible-loop';
import type { RouterLink } from './types';
import { onTapLink } from '../../src/core/local-network';
import {
  INPUTS, OUTPUTS, RECEIVERS, MXL_FLOW, METERS, NAME_COLS, FAN_COLS, OUT_SPEAKERS, OUT_CUE, GRID_COLS, RACK_COLS, PAIR_SIDE,
  OUT_REPEATER, OUT_POD33, OUT_POD33_LOW, OUT_BITS, OUT_NET_LOOP, OUT_MOIP_LOOP, IN_POD33, POD33_OUTS, IN_BITBUDDY, IN_TAB,
  IN_SOUNDCARD, SPEAKERS, isPod33Row, isRxRow, OUT_ROUTER, ROUTER_OUTS, isRouterCol, ROW_FLOW, ROW_RX, saveRowRx, TAB_FLOW,
} from './kit';
import { TabUplink } from './tab-uplink';
/** The receivers tab's one AMS-81: CH 8 (Network) */
const RX_AMS = 7;
import { type Ams81, ams81Modules, wireAms81, renderAms81, amsApiOf } from './ams81';
import { type RxStream, shortAge, rxModule, wireReceivers, rxPickerHtml, showMoreStreams, mxlListed } from './receiver';
import { M498_TOP, M498_FOOT, m498Cells, setWhat, fanScreens, meterFace } from './m498';
import { outputTop, outputFoot, crosspointCells, outputCell, outTapes } from './output-module';
import { chinClick } from '../../src/modules/masking-tape';
import { HwOutputs, HW_OUT_MODULE } from './hw-outputs';
import { Rx8, rx8Module, rxModules, renderAlias, askAlias } from './rx8';

/** The M498 inputs' aliases (localStorage; the XTM's INPUT captions read the same key: src/app/input-assign.ts) */
const IN_ALIAS_KEY = 'wr.inAlias';
/** what a POD-33 reference can play from its selector, Hz (0 = silence) */
const POD_HZ = [1000, 400, 100, 10000, 0];
/** the Bit Spitter's patterns on its selector */
const BIT_PATTERNS: [BitBuddyConfig['pattern'], string][] = [['sweep', 'Sweep 20-20k'], ['tone', 'Tone'], ['pink', 'Pink noise'], ['white', 'White noise'], ['brown', 'Brown noise'], ['walk1s', 'Walking 1s'], ['prbs', 'PRBS'], ['minmax', 'Min / max'], ['file', 'File']];

export { INPUTS, OUTPUTS, RECEIVERS, MXL_FLOW } from './kit';
export type { RxStream } from './receiver';

const FLOW_MASTER = 'wbs-flow-master-stereo';
const FLOW_TONE = 'wbs-flow-ref-tone';
/** REF n's own flow on the TAP (REF 1 wbs-flow-ref-tone, REF 2 … 4 wbs-flow-ref-tone-2 … -4) */
const refFlow = (n: number) => (n ? `${FLOW_TONE}-${n + 1}` : FLOW_TONE);
const POD_ON_KEY = 'wr.pod33.on';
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
  /** Streams the TAP has heard announced, offered on CH 8 (the RX lines). */
  rxStreams: RxStream[] = [];
  /** Every MXL audio flow in every domain (nested ones too), offered as well. */
  rxMxl: RxStream[] = [];
  /** The point on the meters (GET /api/testpoint), as `kind|ref`. */
  private meterPoint = '';
  private rxAll(): RxStream[] { return [...this.rxStreams, ...this.rxMxl]; }
  /** A stream's name: its RX-8 alias (user, 2026-12-06: "receive name, then new alias"), else the name it came with */
  private rxName(ref: string): string | undefined { return this.rx8?.aliasOf(ref) || this.rxAll().find((s) => s.id === ref)?.name; }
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
  /**
   * Each REF its own generator, on or off by itself (user, 2026-12-09: "none of these should work in partnership with
   * one another", "they should start on"): all four on until switched off, kept in this browser.
   */
  pod33On: boolean[] = (() => {
    try { const v = JSON.parse(localStorage.getItem(POD_ON_KEY) || 'null'); if (Array.isArray(v) && v.length === POD33_OUTS) return v.map(Boolean); } catch { /* private window */ }
    return Array.from({ length: POD33_OUTS }, () => true);
  })();
  /** any REF on (the reference lock, the Bit Spitter's EXT) */
  get pod33Engaged(): boolean { return this.pod33On.some(Boolean); }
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
  private bbIdle = 0;
  /** the transmitter names this page last gave the TAP */
  private sentNames = new Map<string, string>();
  /** Last local Bit Buddy change: polls just after it may predate the daemon applying it. */
  private bbLocalAt = 0;

  private needles: { inL: Element[]; inR: Element[]; inP: Element[]; mL: Element[]; mR: Element[]; mP: Element[]; outL: Element[]; outR: Element[]; outP: Element[] } = { inL: [], inR: [], inP: [], mL: [], mR: [], mP: [], outL: [], outR: [], outP: [] };
  private built = false;
  private kickTimers: number[] = [];
  /** Each output's last meter reading [L, R] in VU dB (the hardware tab shows HW 1 / HW 2). */
  private outDb: [number, number][] = [];
  /** Own tabs, mounted by the host: the receivers (Network, MoIP) and the hardware grid. */
  private rxEl: HTMLElement | null = null;
  /** The RX-8 (eight receivers, folded and sent in the background), first in the receivers tab */
  private rx8: Rx8 | null = null;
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
    try { this.rxChoice = JSON.parse(localStorage.getItem('wr.rxChoice') || '{}') || {}; } catch { /* private window */ }
    try { this.scDevice = localStorage.getItem('wr.scDevice') || ''; } catch { /* private window */ }
    try { const a = JSON.parse(localStorage.getItem(IN_ALIAS_KEY) || '[]'); if (Array.isArray(a)) this.inAlias = INPUTS.map((_, i) => String(a[i] ?? '')); } catch { /* private window */ }
    this.setMeterInputs(this.meterInputs);
    this.exclusive(PRESETS.broadcast.select); // one input per output from the start
  }

  /** Render the router into its container and wire events. */
  mount(): this {
    installKnobDefs(); // the square VU's gradients (its card, lamp, case), once in the document
    this.container.innerHTML = this.renderHtml();
    this.dotNames(this.container);
    const q = (sel: string) => this.container.querySelector(sel) as Element;
    this.needles = {
      inL: INPUTS.map((_, i) => q(`#wrInNeedleL${i}`)),
      inR: INPUTS.map((_, i) => q(`#wrInNeedleR${i}`)),
      outL: OUTPUTS.map((_, i) => q(`#wrOutNeedleL${i}`)),
      outR: OUTPUTS.map((_, i) => q(`#wrOutNeedleR${i}`)),
      inP: INPUTS.map((_, i) => q(`#wrInNeedleP${i}`)),
      // the second rack's M498 (the mirror)
      mL: INPUTS.map((_, i) => q(`#wrInMNeedleL${i}`)),
      mR: INPUTS.map((_, i) => q(`#wrInMNeedleR${i}`)),
      mP: INPUTS.map((_, i) => q(`#wrInMNeedleP${i}`)),
      outP: OUTPUTS.map((_, i) => q(`#wrOutNeedleP${i}`)),
    };
    this.tabInfoEl = q('#wrTabInfo');
    this.tabKey = '';
    this.rxKey = '';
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
    this.container.querySelectorAll('.wr-grid').forEach((t) => this.wireObserver!.observe(t));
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

  /** The receivers (CH 8 Network, the RX lines) in their own tab: which flow each one listens to,
   *  an eye on its ring (drawEye from the host), and a stream entered by hand (address : port,
   *  or a pasted SDP). */
  mountReceivers(el: HTMLElement, drawEye?: (canvas: HTMLCanvasElement, flowId: string) => void,
    meters?: (host: HTMLElement, flowId: string) => (() => void)): this {
    this.rxEl = el;
    // one AMS-81, CH 8's: the RX-8 picks the eight streams and that AMS-81 mixes the one it is on; CH 9 (MoIP) has no
    // module of its own here, it is set on the RX-8's lines (user, 2026-12-06: "only need ch8 i guess... ch9 can be
    // displayed under the second input beside the name" … "the second page is not needed as this handles the mixing
    // for 8"); then two racks of receivers, RX 1-8 and RX 9-16 (user, 2026-12-08: "I would like 2 racks of recievers",
    // "16... so 8 and 8"), each line a picker, its bars and its AMS key into this AMS-81
    const rows = Object.keys(RECEIVERS).filter((k) => +k === RX_AMS).map((k) => {
      const idx = +k;
      const c = INPUTS[idx];
      // Left: presets, the stream, the eye; right: the AMS-81, a strip per channel (its meter right
      // beside its fader), the pairs under the CH ONs. data-ams on the card: both key rows are one AMS-81.
      return `<section class="wr-grid-card wr-rx-card" data-ams="${idx}" aria-label="${c.name} receiver">
        ${rxModule(idx, !!drawEye)}
        ${ams81Modules(idx, !!meters)}
      </section>`;
    }).join('<i class="wbs-spacer" aria-hidden="true"></i>');
    // Only modules (docs/MODULE-CONTRACT.md): the RX-8 first (slot 1), then each receiver its stream module, its AMS-81 meters, its mixer
    const rx8 = `<section class="wr-grid-card wr-rx8-card" aria-label="RX-8">${rx8Module()}</section><i class="wbs-spacer" aria-hidden="true"></i>`;
    el.innerHTML = `<div class="wr-rx-pair wbs-bay" aria-label="Receivers: the flow each one listens to">${rx8}${rows}${rxModules()}</div>`;
    this.rx8 = new Rx8(el.querySelector<HTMLElement>('.wr-rx-pair')!, {
      daemonUrl: () => this.daemonUrl,
      all: () => this.rxAll(),
      streams: () => this.rxStreams,
      mxl: () => this.rxMxl,
      body: (slot, ref, label) => ({ ...this.rxBody(7, ref), slot, label }),
      changed: () => { this.rxKey = ''; this.renderRx(); this.renderWhat(); },
      channels: (ref) => Object.keys(RECEIVERS).filter((k) => ref && this.rxChoice[+k] === ref).map((k) => +k),
      assign: (idx, ref) => this.setReceiver(idx, ref),
    });
    wireReceivers(el, { setReceiver: (idx, streamId) => this.setReceiver(idx, streamId), relist: () => { this.rxKey = ''; this.renderRx(); },
      current: (idx) => this.rxChoice[idx] ?? '' });
    wireAms81(el, {
      ams81: () => this.ams81,
      amsMem: () => this.amsMem,
      rxChoice: () => this.rxChoice,
      postAms: (body) => this.postAms(body),
      renderAms: () => this.renderAms(),
      setReceiver: (idx, streamId) => this.setReceiver(idx, streamId),
    });
    // The channel meters beside the eye: the host builds them and hands back a per-frame update
    if (meters) {
      // lazy: each set of bars its own frame loop, only while it is on screen (the second rack on its own tab)
      el.querySelectorAll<HTMLElement>('[data-rx-meters]').forEach((h) => { const t = meters(h, h.dataset.rxMeters!); shownFrames(h, () => t()); });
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
    this.tabUplink.stop();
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
    // the router's own outputs take what the TAP has as a flow (the tab too: the page sends it, tab-uplink.ts), from a TAP that has them
    if (isRouterCol(col)) return this.routerOnline && ROW_FLOW(row) !== null;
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

  /** The TAP has the router's outputs (/api/router answered) */
  private routerOnline = false;
  /** What the TAP patches into each router output (the first input's flow), as it last said */
  private routerTap: (string | null)[] = Array(ROUTER_OUTS).fill(null);

  /** Tell the TAP what router output `col` takes (the input on it, or nothing). */
  private sendRouter(col: number): void {
    const row = this.matrix.findIndex((r) => r[col]);
    const flow = row >= 0 ? ROW_FLOW(row) : null;
    this.routerTap[col - OUT_ROUTER] = flow;
    this.post('/api/router', { out: col - OUT_ROUTER + 1, inputs: flow ? [flow] : [] });
    this.syncTabUplink();
  }

  /** The shared tab, sent to the TAP whenever it is shared (user, 2026-12-09: "i cant seem to route the browser to the
   *  other modules"; then "i see the signal … in the router.... but I cant put it on the console and the metering"):
   *  there it is the flow wbs-flow-browser-tab that router outputs, fader channels, PLACEMENT positions and meters
   *  all take, so it goes whatever picks it (sharing is the user's own act). Unshared or no TAP: nothing sent.
   *  Checked on each route and every tick of the daemon timer, on screen or not. */
  private tabUplink = new TabUplink(() => this.daemonUrl);
  private syncTabUplink(): void {
    this.tabUplink.sync(this.daemonOnline ? this.audio?.tabStream?.() ?? null : null);
  }

  /** The TAP's word on the router outputs: a crosspoint another page made shows here (an input sharing a flow with
   *  the one shown, REF 1 … 4, keeps the one shown). */
  private readRouter(d: any): void {
    const outs: any[] = Array.isArray(d?.outputs) ? d.outputs : [];
    // the RTR keys come alive (or go) with the TAP's router: redrawn when that changes, not on the next route
    let moved = this.routerOnline !== outs.length > 0;
    this.routerOnline = outs.length > 0;
    outs.slice(0, ROUTER_OUTS).forEach((o, k) => {
      const col = OUT_ROUTER + k, flow: string | null = o?.inputs?.[0] ?? null;
      this.routerTap[k] = flow;
      const cur = this.matrix.findIndex((r) => r[col]);
      if ((cur >= 0 ? ROW_FLOW(cur) : null) === flow) return;
      const row = flow ? INPUTS.findIndex((_, r) => ROW_FLOW(r) === flow) : -1;
      this.matrix.forEach((r, i) => { r[col] = i === row; });
      moved = true;
    });
    if (moved) this.refresh();
    this.syncTabUplink();
  }

  /** The TAP's AES67 transmitters by flow: the name it announces (null: an older TAP that takes no
   *  names) and the multicast address it sends to. */
  private tapTx: Record<string, { name: string | null; addr: string }> = {};

  /** Each input's alias (the M498's yellow screens, 8 characters; '' = not named): its name everywhere. */
  inAlias: string[] = INPUTS.map(() => '');

  /** Router output `n` (1 … 12) by what it makes (user, 2026-12-09: "the outputs of these POD 22 should show up in the
   *  list", "since they are a decision they generate something"): its POD02 module and what is routed into it, e.g.
   *  "POD02 RTR 5 · REF 1 1kHz -18"; nothing routed: "POD02 RTR 5"; written on its masking tape: what the tape says. */
  routerOutLabel(n: number): string {
    const col = OUT_ROUTER + n - 1;
    // its masking tape is its name (user, 2026-12-09: "all these should have names... this is what the masking tape shall be")
    const tape = (outTapes.text[`out${col}`] ?? '').trim();
    if (tape) return tape;
    const row = this.matrix.findIndex((r) => r[col]);
    const what = row >= 0 ? this.sourceName(row) : '';
    return `POD02 RTR ${n}${what ? ` · ${what}` : ''}`;
  }

  /** The receivers' lines for another view's RX key (DISCOVERY, product audit 2026-12-10: a found stream to a receiver
   *  in two clicks): RX 1 … 16, each its name (alias, else what it receives) and whether it receives already. */
  rxLineList(): { n: number; name: string; busy: boolean; ref: string }[] {
    return this.rx8?.lines() ?? [];
  }

  /** Line `n` (0 … 15) receives a found stream: by its announced name when the pickers list it (an AES67 / SAP
   *  session), else by its SDP (RAVENNA, NMOS). The ref taken, or null (no RX-8, nothing to receive by). */
  receiveFound(n: number, name: string, sdp: string): string | null {
    const ref = this.rxStreams.some((s) => s.id === name) ? name : sdp.trim().startsWith('v=') ? sdp.trim() : '';
    if (!this.rx8 || !ref) return null;
    this.rx8.assign(n, ref);
    return ref;
  }

  /** Input `row`'s name: its alias, else the input's own name. */
  inputName(row: number): string {
    return this.inAlias[row] || INPUTS[row]?.name || '';
  }

  /** What feeds router input `row`, by name: its alias, else the shared tab's title, the tone and level, the stream. */
  private sourceName(row: number): string {
    if (this.inAlias[row]) return this.inAlias[row];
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
      return this.rxName(ref) || INPUTS[row].name;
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
      this.postAes({ routed_from: from });
    }
    // a name goes to the TAP only when this page's own name for it changes (user, 2026-12-07: "exactly"): not each
    // time the TAP's differs, so two pages (or a TAP that shortens a name) never post it back and forth
    for (const [flow, name] of Object.entries(this.transmitterNames())) {
      const tx = this.tapTx[flow];
      if (!tx || tx.name === null) continue; // an older TAP takes no names
      if (this.sentNames.get(flow) === name) continue;
      this.sentNames.set(flow, name);
      if (tx.name === name) continue;
      tx.name = name;
      this.postAes({ flow_id: flow, name });
    }
  }

  /** The TAP went away: stop every generator, drop the routes it carried, back to tab / sound card. */
  private goOffline(): void {
    this.daemonOnline = false;
    this.audio?.stopPod33Generator();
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
          if (!wasOnline) { this.syncMonitor(); this.refresh(); this.pushRefs(); } // the full router (and the speakers through HW 1) come back; the REFs as this page has them
          // The daemon took over: silence the browser copy so it is only heard once.
          if (!wasOnline) this.audio?.stopBitBuddyGenerator();
          const pat = st.config?.pattern as BitBuddyConfig['pattern'] | undefined;
          const patChanged = !!pat && pat !== this.bitBuddyConfig.pattern;
          if (patChanged) this.bitBuddyConfig.pattern = pat!;
          if (Date.now() - this.bbLocalAt < 2000) return;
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
      // Every audio flow in every MXL domain, nested ones too (a CBC file player's clip-player-audio): /api/mxl's
      // domains, not /api/status (685 kB, the same domains three times over; 2026-12-11 HAR)
      fetch(`${this.daemonUrl}/api/mxl`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => {
          const own = new Set([...Object.values(RECEIVERS).flatMap((r) => [r.flow, r.rx]), TAB_FLOW]); // the tab's own flow is CH 2 already
          const seen = new Set<string>();
          const out: RxStream[] = [];
          for (const [label, dom] of Object.entries<any>(d?.domains ?? {})) {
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
      fetch(`${this.daemonUrl}/api/router`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => this.readRouter(d))
        .catch(() => { if (this.routerOnline) { this.routerOnline = false; this.refresh(); } });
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
          this.rx8?.status(d);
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
    // Lazy flow (user, 2026-12-07: "ditto no bit buddy"): the Bit Buddy is asked for only while something showing it
    // is on screen (the router, its receivers, the XTM-4, the ABS-1); otherwise the flow's own line says whether the
    // TAP is there, and an offline TAP is looked for every 7th tick (10.5 s).
    onTapLink((online) => { if (!online && this.daemonOnline) this.goOffline(); });
    this.daemonTimer = window.setInterval(() => {
      const shown = isShown(this.container) || (!!this.rxEl && isShown(this.rxEl))
        || [...document.querySelectorAll('#visualizerStage, #btnToggleBitSpitter')].some((e) => isShown(e));
      // shown: every other tick (3 s; user, 2026-12-09: "why so many calls")
      ++this.bbIdle;
      if ((shown && this.bbIdle % 2 === 0) || (!this.daemonOnline && this.bbIdle % 7 === 0)) poll(); if (this.container.offsetParent !== null) this.renderWhat(); // the receivers' and transmitters' lists only while a router, its receivers or the transmitters show
      if (isShown(this.container) || (!!this.rxEl && isShown(this.rxEl)) || [...document.querySelectorAll('#mxlStage')].some((e) => isShown(e))) pollRx();
      this.syncTabUplink(); // the tab shared or unshared, the TAP gone: no network, only a look
    }, 1500);
  }

  /** The router's names on red dot-matrix screens (user, 2026-12-04: "red DOT MATRIX … 16 chars"). */
  private dotNames(root: ParentNode): void {
    root.querySelectorAll<HTMLElement>('.wr-grid .wr-strip-name').forEach((el) => setDotName(el, el.textContent ?? '', FAN_COLS));
    this.renderWhat();
  }

  /** Type input `row`'s alias on the dot keyboard; it names the input everywhere from then on. */
  private renameInput(row: number): void {
    const c = INPUTS[row];
    if (!c) return;
    askAlias(`${c.tag} ${c.name}`, this.inAlias[row] ?? '', this.inAlias, (v) => {
      this.inAlias[row] = v;
      try { localStorage.setItem(IN_ALIAS_KEY, JSON.stringify(this.inAlias)); } catch { /* ignore */ }
      window.dispatchEvent(new CustomEvent('wr-input-names'));
      this.renderWhat();
      this.syncTxNames();
      this.refresh();
    });
  }

  /** The RX-8's lines (the RX-8 module's, else as this browser last kept them): [line, stream ref, name]. */
  private rxLines(): [number, string, string][] {
    if (this.rx8) return this.rx8.picks().map((p) => [p.n, p.ref, p.name]);
    try {
      const c: string[] = JSON.parse(localStorage.getItem('wr.rx8Choice') || '[]'), a: string[] = JSON.parse(localStorage.getItem('wr.rx8Alias') || '[]');
      return c.map((ref, n) => [n, ref, a[n] || this.rxName(ref) || ref] as [number, string, string]).filter(([, ref]) => ref);
    } catch { return []; }
  }

  /** What any input can receive (user, 2026-12-09: "i want to be able to rx anything"): the RX-8's lines, every stream. */
  private rxOptions(row: number): string {
    const esc = (v: string) => v.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
    const lines = this.rxLines();
    // the row's own line kept listed while it receives, even before the TAP names it
    const own = ROW_RX[row];
    const ln = own !== undefined && !lines.some(([n]) => n === own) ? [[own, '', `RX ${own + 1}`] as [number, string, string], ...lines] : lines;
    return (ln.length ? `<optgroup label="RX-8">${ln.map(([n, , name]) => `<option value="rx8:${n}">RX ${n + 1} ${esc(name)}</option>`).join('')}</optgroup>` : '')
      // the announced AES67 / SAP streams under their heading; the MXL flows behind "More…" (product audit 2026-12-10)
      + (this.rxStreams.length ? `<optgroup label="AES67 / SAP">${this.rxStreams.map((x) => `<option value="rxs:${esc(x.id)}">${esc(this.rxName(x.id) ?? x.name ?? x.id)}</option>`).join('')}</optgroup>` : '')
      + (mxlListed() ? (this.rxMxl.length ? `<optgroup label="MXL">${this.rxMxl.map((x) => `<option value="rxs:${esc(x.id)}">${esc(this.rxName(x.id) ?? x.name ?? x.id)}</option>`).join('')}</optgroup>` : '')
        : this.rxMxl.length ? `<option value="__more">More: ${this.rxMxl.length} MXL flows…</option>` : '');
  }

  /** Input `row` receives: an RX-8 line (rx8:n), or a stream (rxs:ref) taken by the RX-8 line under the row (line row + 1). */
  private receiveOn(row: number, v: string): void {
    let n: number;
    if (v.startsWith('rx8:')) n = +v.slice(4);
    else {
      n = row;
      const ref = v.slice(4);
      if (this.rx8) this.rx8.assign(n, ref);
      else {
        try { const c: string[] = JSON.parse(localStorage.getItem('wr.rx8Choice') || '[]'); c[n] = ref; localStorage.setItem('wr.rx8Choice', JSON.stringify(c)); } catch { /* ignore */ }
        this.post('/api/receiver', { ...this.rxBody(7, ref), slot: `rx${n + 1}` });
      }
    }
    ROW_RX[row] = n;
    saveRowRx();
    // its routes now carry the received stream (the TAP's router outputs take the row's flow)
    for (let c = OUT_ROUTER; c < OUT_ROUTER + ROUTER_OUTS; c++) if (this.matrix[row]?.[c]) this.sendRouter(c);
    this.inPickKey = '';
    this.selectInput(row);
    this.renderWhat();
  }

  /** An input selector's pick (not the sound card's or a receiver's, which have their own): the tab, a tone, a pattern. */
  private pickInput(row: number, v: string): void {
    if (row === IN_TAB) {
      if (v === '__share') { this.audio?.connectSystemAudio('browser', true); this.selectInput(IN_TAB); }
    } else if (isPod33Row(row)) {
      if (v !== '') this.setPod33Output(row - IN_POD33, { freq: +v, freqR: undefined });
    } else if (row === IN_BITBUDDY) {
      if (v) this.setBitBuddyConfig({ pattern: v as BitBuddyConfig['pattern'] });
    }
    this.inPickKey = '';
    this.renderWhat();
  }

  private inPickKey = '';

  /** The M498's selectors (their lists, when what they offer changed) and the aliases under them. */
  private renderInPicks(): void {
    const b = this.bitBuddyConfig;
    const key = JSON.stringify([this.tabInfo?.title ?? '', this.pod33Outputs, b.pattern, b.tone, b.fileName ?? '', ROW_RX, this.rxAll().map((x) => x.id), this.rxLines()]);
    const fresh = key !== this.inPickKey;
    this.inPickKey = key;
    INPUTS.forEach((_, r) => {
      if (!isRxRow(r)) this.container.querySelectorAll(`[data-in-alias="${r}"]`).forEach((a) => renderAlias(a, this.inAlias[r] ?? ''));
      if (r === IN_SOUNDCARD) { if (fresh) this.container.querySelectorAll<HTMLSelectElement>('[data-sc-pick]').forEach((sel) => this.fillScPick(sel)); return; }
      if (isRxRow(r)) return;
      // both racks' M498s (the second a mirror)
      this.container.querySelectorAll<HTMLSelectElement>(`select[data-in-pick="${r}"]`).forEach((sel) => this.fillInPick(sel, r, fresh));
    });
  }

  /** One M498 selector's list (input `r`), when what it offers changed. */
  private fillInPick(sel: HTMLSelectElement, r: number, fresh: boolean): void {
    const esc = (v: string) => v.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
    const hz = (f: number) => (!f ? 'Silence' : f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`);
    const b = this.bitBuddyConfig;
    {
      // (a selector drawn since the lists were last made is filled too: the router redraws its markup)
      if (document.activeElement === sel || (!fresh && sel.dataset.filled)) return;
      sel.dataset.filled = '1';
      let opts: [string, string][] = [], cur = '';
      if (r === IN_TAB) {
        opts = [['tab', this.tabInfo?.title || 'Nothing shared'], ['__share', 'Share a tab…']];
        cur = 'tab';
      } else if (isPod33Row(r)) {
        const o = this.pod33Outputs[r - IN_POD33];
        const lvl = o.levelDb > -100 ? ` ${o.levelDb}` : '';
        const list = POD_HZ.includes(o.freq) ? POD_HZ : [o.freq, ...POD_HZ];
        opts = list.map((f) => [String(f), `REF ${r - IN_POD33 + 1} ${hz(f).replace(" ", "")}${f ? lvl : ''}`]);
        cur = String(o.freq);
      } else if (r === IN_BITBUDDY) {
        opts = BIT_PATTERNS.filter(([p]) => p !== 'file' || b.fileName).map(([p, l]) => [p, p === 'tone' ? `Tone ${hz(b.tone)}` : p === 'file' ? b.fileName || l : l]);
        cur = b.pattern;
      }
      if (ROW_RX[r] !== undefined) cur = `rx8:${ROW_RX[r]}`;
      sel.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('') + this.rxOptions(r);
      sel.value = cur;
    }
  }

  /** Line 2 of an input's screen: what feeds it, without its name again (the receivers' is their stream, set by renderRx). */
  private renderWhat(): void {
    this.renderInPicks();
    INPUTS.forEach((_, r) => {
      if (isRxRow(r)) return;
      // receiving: the RX-8 line's name
      if (ROW_RX[r] !== undefined) { const l = this.rxLines().find(([n]) => n === ROW_RX[r]); this.setWhat(r, `RX ${ROW_RX[r] + 1} ${l?.[2] ?? ''}`.trim()); return; }
      if (r === IN_TAB) { this.setWhat(r, this.tabInfo?.title || 'nothing shared'); return; }
      const what = this.sourceName(r);
      const name = INPUTS[r].name;
      this.setWhat(r, r === IN_SOUNDCARD && what === name ? 'Default input' : what.startsWith(name) ? what.slice(name.length).trim() || '—' : what);
    });
  }

  /** Put `text` on input `row`'s second line (the M498's screen). */
  private setWhat(row: number, text: string): void {
    setWhat(this.container, row, text);
  }

  // ───────────────────────────── markup ─────────────────────────────

  private renderHtml(): string {
    // two racks (user, 2026-12-08: "X 2", "but with 8 inputs total", "each module chooses one of those 8"): each the
    // M498 (the same eight inputs: the second a mirror, picked and named on either) and eight output modules, one
    // output each, its meter on top; the second rack starts a tab of its own (ROUTER 2), in APK.audio the rack under
    // the first. A key per input in each module, one lit, in the input's resistor colour.
    const part = (n: 1 | 2, outs: number[]) => {
      const cols = `<colgroup><col class="wr-col-inn"><col class="wr-col-inm">${outs.map((i) => `<col class="wr-col-s${i >= OUT_CUE ? ' wr-tap-only' : ''}">`).join('')}</colgroup>`;
      const top = `<tr class="wr-mod-top" aria-hidden="true">${M498_TOP}${outs.map((a) => outputTop(a)).join('')}</tr>`;
      const foot = `<tr class="wr-mod-foot">${M498_FOOT}${outs.map((a) => outputFoot(a, this.pod33LowHz)).join('')}</tr>`;
      const heads = `<tr>
              <th class="wr-grid-corner wr-grid-inn" aria-label="Inputs down, outputs across"></th><th class="wr-grid-corner wr-grid-inm"></th>
              ${outs.map((a) => this.renderOutputCell(OUTPUTS[a], a)).join('')}
            </tr>`;
      const body = INPUTS.map((c, k) => this.renderInputRow(c, k, outs, n === 2)).join('');
      return `
          <div class="wr-wire-wrap wr-part-${n}"${n === 2 ? ' data-rack-break="page"' : ''} style="--wr-n:${INPUTS.length};--wr-n-off:${IN_POD33}">
          <svg class="wr-wires" aria-hidden="true"></svg><svg class="wr-wires wr-fans" aria-hidden="true"></svg>
          <table class="wr-matrix-table wr-grid" aria-label="Crosspoint matrix rack ${n}: inputs down, outputs across">
            ${cols}<thead>${top}${heads}</thead><tbody>${body}</tbody><tfoot>${foot}</tfoot>
          </table>
          </div>`;
    };
    return `
      <div class="wr-rack">
        <div class="wr-grid-card">
          ${part(1, RACK_COLS[0])}
          ${part(2, RACK_COLS[1])}
          <!-- The hardware outputs (hidden: every output has its M475A in the Monitoring rack) -->
          ${HW_OUT_MODULE}
        </div>

      </div>`;
  }

  /** Row header = the input strip: tag · name · level, VU pair, ENGAGE. The crosspoints follow. */
  private renderInputRow(c: RouterChannel, idx: number, outs: number[], mirror = false): string {
    // the second rack's M498 is the first's mirror: the same selectors (data-in-pick), its own needles (wrInM…)
    return `<tr class="wr-grid-row${idx >= IN_POD33 ? ' wr-tap-only' : ''}">
      ${m498Cells(c, idx, true, (tag) => this.meterPair(mirror ? 'wrInM' : 'wrIn', idx, tag, 'crop'))}${crosspointCells(c, idx, outs)}</tr>`;
  }

  /** A module's meter: the first output's tag above its VU at the top, the second's VU above its tag at the foot. */
  private renderOutputCell(c: RouterChannel, idx: number, cell: 'th' | 'td' = 'th'): string {
    return outputCell(c, idx, cell, this.pod33LowHz, (over) => this.meterPair('wrOut', idx, over, true));
  }

  /** A receiver row's bar per channel (5.1 / 7.1 named by speaker), shown only when its stream has more than two. */
  /** the channel-bar boxes, found again only when the router's markup changed (not every frame: 2026-12-10, a page
   *  too busy to read the TAP's flow) */
  private chBoxes: HTMLElement[] = [];
  /** the crosspoint keys, likewise */
  private xpKeys: HTMLElement[] = [];
  private chBars(): HTMLElement[] {
    if (!this.chBoxes.length || !this.chBoxes[0].isConnected || !this.chBoxes[this.chBoxes.length - 1].isConnected)
      this.chBoxes = [...this.container.querySelectorAll<HTMLElement>('[data-chbars],[data-outch]')];
    return this.chBoxes;
  }
  private drawChannelBars(): void {
    this.chBars().forEach((box) => {
      const dbs = box.dataset.outch !== undefined ? this.outCh[+box.dataset.outch] : this.srcCh[+box.dataset.chbars!];
      box.hidden = !dbs;
      if (!dbs) return;
      if (box.childElementCount !== dbs.length) {
        const names = SPEAKERS[dbs.length];
        box.innerHTML = dbs.map((_, c) => `<i title="${names?.[c] ?? `CH ${c + 1}`}"></i>`).join('');
      }
      // VU (0 = -18 dBFS) over -40 … +3
      // only a changed height is written: an unchanged one still costs a style recalculation
      dbs.forEach((v, c) => {
        const el = box.children[c] as HTMLElement, h = `${Math.max(0, Math.min(100, ((v + 40) / 43) * 100)).toFixed(0)}%`;
        if (el.dataset.h !== h) { el.dataset.h = h; el.style.setProperty('--h', h); }
      });
    });
  }

  /**
   * A stereo VU of POD-33 reference tone `n` (0-3) drawn into `host` (the Ref Tones page): the same
   * meter as its router strip, at the level the tone is set to while the POD-33 runs. Returns the
   * per-frame redraw.
   */
  refToneMeter(host: HTMLElement, n: number): () => void {
    let l: Element | null = null, r: Element | null = null, p: Element | null = null;
    return () => {
      if (!host.firstElementChild) {
        installKnobDefs();
        host.innerHTML = this.meterPair('wrRef', n);
        l = host.querySelector(`#wrRefNeedleL${n}`);
        r = host.querySelector(`#wrRefNeedleR${n}`);
        p = host.querySelector(`#wrRefNeedleP${n}`);
      }
      const db: [number, number] = this.pod33On[n] ? this.pod33Db(n) : [-60, -60];
      this.setMeter(l ?? undefined, r ?? undefined, clampDb(db[0]), clampDb(db[1]), p, this.rowPhase(IN_POD33 + n, db, null));
    };
  }

  /** The strip's meter: the small square VU, `tag` on the black of its case. */
  private meterPair(prefix: string, idx: number, tag = '', short: boolean | 'crop' = false): string {
    return renderSquareMeterPair(prefix, idx, tag, short);
  }

  // ───────────────────────────── events ─────────────────────────────

  private attachEvents(): void {
    const root = this.container;
    // One delegated listener: every control carries a data-* attribute.
    root.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset?.outLevel !== undefined) this.setSpeakerLevel(parseFloat(t.value));
    });
    // a piece of masking tape on an output meter's black (output-module.ts outTapes)
    root.addEventListener('click', (e) => { chinClick(e, outTapes); }, true);
    // Ctrl+Z (⌘Z): the last route a hand changed, back (not while typing in a field)
    document.addEventListener('keydown', (e) => {
      if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if ((e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
      if (!root.getClientRects().length && !document.querySelector('#monitorStage .wr-hp-mod')?.getClientRects().length) return;
      if (this.undoRoute()) e.preventDefault();
    });
    root.addEventListener('keydown', (e) => {
      const al = (e.target as HTMLElement).closest<HTMLElement>('[data-in-alias]');
      if (!al || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      this.renameInput(+al.dataset.inAlias!);
    });
    root.addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement;
      // "More: n MXL flows…": every picker lists them from now on (the AES67 / SAP streams first)
      if (t.value === '__more') {
        if (t.dataset?.rxPick !== undefined) showMoreStreams(t, this.rxChoice[+t.dataset.rxPick] ?? '', () => { this.rxKey = ''; this.renderRx(); });
        else if (t.dataset?.inPick !== undefined) {
          const r = +t.dataset.inPick;
          showMoreStreams(t, ROW_RX[r] !== undefined ? `rx8:${ROW_RX[r]}` : '', () => { this.inPickKey = ''; this.renderInPicks(); });
        }
        return;
      }
      if (t.dataset?.rxPick !== undefined) this.setReceiver(+t.dataset.rxPick, t.value);
      // any input receives (user, 2026-12-09: "i want to be able to rx anything"): an RX-8 line or a stream
      if (t.dataset?.inPick !== undefined && t.dataset.rxPick === undefined && /^rx[8s]:/.test(t.value)) { this.receiveOn(+t.dataset.inPick, t.value); return; }
      if (t.dataset?.inPick !== undefined && ROW_RX[+t.dataset.inPick] !== undefined) { delete ROW_RX[+t.dataset.inPick]; saveRowRx(); this.inPickKey = ''; }
      if (t.dataset?.scPick !== undefined) { this.setSoundCard(t.value); this.renderWhat(); }
      else if (t.dataset?.inPick !== undefined && t.dataset.rxPick === undefined) this.pickInput(+t.dataset.inPick, t.value);
    });
    root.addEventListener('click', (e) => {
      const el = e.target as HTMLElement;
      if (el.closest('[data-rx-open]')) { this.onOpenReceivers?.(); return; }
      const al = el.closest<HTMLElement>('[data-in-alias]');
      if (al && root.contains(al)) { this.renameInput(+al.dataset.inAlias!); return; }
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
      if (d.fbRow !== undefined) return this.toggleFallback(+d.fbRow, +d.fbCol!);
      // a lit crosspoint pressed again does nothing (product review S10, XTM#51: one click emptied a route): OFF empties it
      if (d.row !== undefined) {
        const row = +d.row, col = +(d.col ?? 0);
        if (this.matrix[row]?.[col]) return;
        this.onFb.delete(col); this.remember(col); return this.toggleCrosspoint(row, col);
      }
      if (d.offCol !== undefined) return this.outputOff(+d.offCol);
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
        return { ...local(control, value, `the router's crosspoint grid: ${OUTPUTS[col].tag} is the meter's INPUT ${col + 1} key, in this page; not on the TAP`, 'one input per output; OFF empties it'),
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
        module: 'POD-33 Reference Tone', does: c.sub, control: `${c.tag} ${c.name}`, value: this.pod33On[n] ? 'playing' : 'off',
        range: 'restart: true plays it, false stops; channel stereo | left | right | invert',
        method: 'POST', path: '/api/test_tone', body: { ref: n, ...this.toneBody({ ...this.pod33Config, ...this.pod33Outputs[n] }), restart: true },
        read: `/api/test_tone → refs[${n}].active, freq, level_db (its flow ${refFlow(n)})`,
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
      ? "plays the shared tab in this page's Web Audio (getDisplayMedia); shared, the page sends it to the TAP (POST /api/ingest/browser-tab, flow wbs-flow-browser-tab)"
      : "plays the sound card input in this page's Web Audio (getUserMedia); not on the TAP");
  }

  /** A receiver row: the stream it listens to (POST /api/receiver). */
  private rxApi(idx: number, ref: string, control = 'STREAM'): ApiTarget {
    const c = INPUTS[idx], slot = RECEIVERS[idx].slot, st = this.rxStatus[idx];
    const cur = this.rxChoice[idx] ?? '';
    return {
      module: `${c.tag} ${c.name} receiver`, does: c.sub, control,
      value: st?.active ? this.rxName(cur) || cur || 'listening' : 'nothing',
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
    return amsApiOf(h, idx, this.ams81[RECEIVERS[idx].slot]);
  }

  // ───────────────────────────── routing ─────────────────────────────

  /** The transmitters' names and routed-from, one POST at a time (user, 2026-12-09: "no tap for a few seconds"): each
   *  re-announces its SDP (~0.2 s in the TAP), and twenty at once held all six of the page's connections to the TAP */
  private aesChain: Promise<unknown> = Promise.resolve();
  private postAes(body: unknown): void {
    this.aesChain = this.aesChain.then(() => fetch(`${this.daemonUrl}/api/aes67`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).catch(() => {}));
  }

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
      INPUTS.some((_, r) => isPod33Row(r) && this.pod33On[r - IN_POD33] && this.matrix[r][OUT_SPEAKERS]) ||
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
        // each REF against the TAP's: on / off, listened to, its setting
        const refs: Record<string, unknown>[] = st?.test_tone?.refs ?? [];
        this.pod33Outputs.forEach((_, n) => {
          const t = refs[n], c = { ...this.pod33Config, ...this.pod33Outputs[n] };
          if (!t) return;
          const wrong = !!t.active !== this.pod33On[n] || !!t.listen !== this.listening(n) || (this.pod33On[n] && (
            t.freq !== c.freq || (t.freq_r ?? null) !== (c.freqR ?? null) || t.level_db !== c.levelDb || t.channel !== c.channelMode
            || t.beep_hz !== (c.beep ?? 0) || !!t.beep_left !== !!c.beepLeft || (t.pps ?? 0) !== (c.pps ?? 0)));
          if (wrong) { console.info(`[router] POD-33 REF ${n + 1} out of step with the TAP: re-sent`); this.sendRef(n); }
        });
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
    const ref = isPod33Row(this.activeInput) ? this.activeInput - IN_POD33 : -1;
    const flow = this.bitBuddyEngaged && (this.activeInput === IN_BITBUDDY || ref < 0)
      ? FLOW_BITS
      : ref >= 0 && this.pod33On[ref] ? refFlow(ref) : FLOW_MASTER;
    this.onFlowHint?.(flow);
  }

  // ── FALL BACK WHEN SILENT (user, 2026-12-09): per output a second input, taken while its own is silent ──────────
  /** output → its fall-back input (kept in this browser) */
  private fallback: Record<number, number> = (() => { try { return JSON.parse(localStorage.getItem('wr.fallback') || '{}'); } catch { return {}; } })();
  /** the router's picks and names changed in another window (the statebase): read again, drawn again */
  private stateHooked = onState((k) => k.startsWith('wr.') || k.startsWith('xtm.router'), () => {
    refill(this.fallback as Record<string, unknown>, 'wr.fallback');
    if (this.built) this.refresh();
  });
  /** output → the input it fell back from (on its fall-back now) */
  private onFb = new Map<number, number>();
  /** output → since when its input has been silent (or, on fall-back, back) */
  private fbSince = new Map<number, number>();

  toggleFallback(row: number, col: number): void {
    if (this.fallback[col] === row) { delete this.fallback[col]; if (this.onFb.has(col)) { const m = this.onFb.get(col)!; this.onFb.delete(col); this.toggleCrosspoint(m, col); } }
    else this.fallback[col] = row;
    try { localStorage.setItem('wr.fallback', JSON.stringify(this.fallback)); } catch { /* none */ }
    this.paintFallback();
  }

  private paintFallback(): void {
    this.container.querySelectorAll<HTMLElement>('.wr-fb-btn[data-fb-row]').forEach((b) => {
      const r = +b.dataset.fbRow!, c = +b.dataset.fbCol!;
      const set = this.fallback[c] === r;
      b.classList.toggle('set', set);
      b.classList.toggle('taken', set && this.onFb.has(c));
      // its state for a screen reader (product review S12, XTM#52); written only when it changes
      if (b.getAttribute('aria-pressed') !== String(set)) b.setAttribute('aria-pressed', String(set));
    });
  }

  /** Each frame: an output whose input has been silent (below −60 dBFS) 3 s takes its fall-back (if that has
   *  signal); on its fall-back, its own input back for 1 s returns it. */
  private fallbackTick(rowDb: [number, number][]): void {
    const now = performance.now(), loud = (r: number) => Math.max(...(rowDb[r] ?? [-120, -120])) > -60;
    for (const [k, fb] of Object.entries(this.fallback)) {
      const col = +k;
      const back = this.onFb.get(col);
      if (back !== undefined) {
        if (!loud(back)) { this.fbSince.delete(col); continue; }
        if (!this.fbSince.has(col)) this.fbSince.set(col, now);
        if (now - this.fbSince.get(col)! >= 1000) { this.onFb.delete(col); this.fbSince.delete(col); if (!this.matrix[back][col]) this.toggleCrosspoint(back, col); this.paintFallback(); }
        continue;
      }
      const main = this.matrix.findIndex((r) => r[col]);
      if (main < 0 || main === fb || loud(main) || !loud(fb) || !this.canRoute(fb, col)) { this.fbSince.delete(col); continue; }
      if (!this.fbSince.has(col)) this.fbSince.set(col, now);
      if (now - this.fbSince.get(col)! >= 3000) { this.fbSince.delete(col); this.toggleCrosspoint(fb, col); this.onFb.set(col, main); this.paintFallback(); }
    }
  }

  /** One step back (product audit 2026-12-10: a lit crosspoint pressed by mistake emptied a route, no way back): the
   *  output last changed by a hand and what fed it before. Ctrl+Z (⌘Z) while the router or the monitors show. */
  private undoStep: { col: number; row: number } | null = null;
  private remember(col: number): void {
    this.undoStep = { col, row: this.matrix.findIndex((r) => r[col]) };
  }

  /** Undo the last crosspoint or output source a hand changed (one step); false when there is none. */
  undoRoute(): boolean {
    const u = this.undoStep;
    if (!u) return false;
    this.undoStep = null;
    const cur = this.matrix.findIndex((r) => r[u.col]);
    if (cur === u.row) return false;
    this.toggleCrosspoint(u.row >= 0 ? u.row : cur, u.col);
    return true;
  }

  /** OFF under an output's crosspoints: the input on it taken off (Ctrl+Z puts it back). */
  outputOff(col: number): void {
    const cur = this.matrix.findIndex((r) => r[col]);
    if (cur < 0) return;
    this.onFb.delete(col);
    this.remember(col);
    this.toggleCrosspoint(cur, col);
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
    // a router output: the TAP patches the input in at once (sample for sample, at its own timestamp)
    if (isRouterCol(col)) this.sendRouter(col);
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
    // One input at a time for the Bit Spitter; the POD-33's REFs each run on their own (only the one picked is listened to)
    const was = this.activeInput;
    this.activeInput = idx;
    this.inputIsFlow = false;
    const audio = this.audio;
    this.resumeAudio();
    if (idx !== IN_BITBUDDY && this.bitBuddyEngaged) this.setBitBuddy(false, false);
    const rxFlow = ROW_RX[idx] !== undefined ? ROW_FLOW(idx) : null;
    if (rxFlow) { this.inputIsFlow = true; this.onPlayFlow?.(rxFlow); this.onFlowHint?.(rxFlow); }
    else if (isPod33Row(idx)) {
      this.usePod33Output(idx - IN_POD33);
      this.pod33On[idx - IN_POD33] = true; // picked: it plays
      try { localStorage.setItem(POD_ON_KEY, JSON.stringify(this.pod33On)); } catch { /* private window */ }
    }
    else if (idx === IN_BITBUDDY) this.setBitBuddy(true, false);
    else if (isRxRow(idx)) this.startReceiver(idx);
    else if (audio) {
      if (idx === IN_SOUNDCARD) Promise.resolve(audio.connectSoundCard(this.scDevice || null)).catch(() => {}); // refused: the input's own lamp says so, not an uncaught error
      else if (idx === 1) audio.connectSystemAudio('browser');
    }
    // the REF left and the REF picked: listened to or not (the TAP's input bus), the page's own copy
    for (const r of new Set([was, idx])) if (isPod33Row(r)) this.sendRef(r - IN_POD33);
    if (isPod33Row(idx) || isPod33Row(was)) this.playLocal();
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
    this.container.querySelectorAll<HTMLSelectElement>('[data-sc-pick]').forEach((sel) => this.fillScPick(sel));
  }

  /** One CH 1 selector (both racks' M498s): the sound cards. */
  private fillScPick(sel: HTMLSelectElement): void {
    if (document.activeElement === sel) return;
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
      + (outs.length ? `<optgroup label="Outputs (tap what a card plays)">${outs.map((d) => opt(d, '▶ ' + d.label.replace(/^monitor of /i, ''))).join('')}</optgroup>` : '')
      + this.rxOptions(IN_SOUNDCARD);
    sel.value = ROW_RX[IN_SOUNDCARD] !== undefined ? `rx8:${ROW_RX[IN_SOUNDCARD]}` : this.scDevice;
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
    const label = this.rxName(ref)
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
    renderAms81(this.rxEl, this.ams81, this.rxStatus, this.amsMem);
  }

  /** Receiver rows: the stream list and what the TAP says about each one. */
  private renderRx(): void {
    if (!this.built) return;
    // The data tab's marks: ● METER = on the meters (test point), ⇄ ROUTED = the other receiver listens to it
    const pointOf = (id: string) => (id.startsWith('mxl:') ? `mxl|${id.slice(4)}` : `aoip|${id}`);
    const live = Object.keys(RECEIVERS).filter((k) => this.rxStatus[+k]?.active && this.rxStatus[+k]?.ref).map((k) => [+k, this.rxStatus[+k].ref!] as const);
    const marks = (idx: number, id: string) => [pointOf(id) === this.meterPoint ? '● METER' : '', live.some(([r, ref]) => r !== idx && ref === id) ? '⇄ ROUTED' : ''].filter(Boolean).join(' ');
    const all = this.rxAll();
    const picks = this.rx8?.picks() ?? [];
    const key = JSON.stringify([all, this.rxChoice, this.meterPoint, live, picks]);
    const fresh = key !== this.rxKey;
    this.rxKey = key;
    this.rx8?.render();
    for (const k of Object.keys(RECEIVERS)) {
      const idx = +k;
      const cur = this.rxChoice[idx] ?? '';
      // the receivers tab's picker and the router row's (the M498's input selector)
      for (const sel of [this.rxEl, this.container].flatMap((r) => [...(r?.querySelectorAll<HTMLSelectElement>(`[data-rx-pick="${idx}"]`) ?? [])])) {
      if (sel && fresh && document.activeElement !== sel) {
        // the receivers tab's AMS-81s list the RX-8's lines by their aliases; the router's own row keeps every stream
        if (this.rxEl?.contains(sel)) {
          const esc = (v: string) => v.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
          const opts = picks.map((p) => `<option value="${esc(p.ref)}">RX ${p.n + 1} ${esc(p.name)}</option>`);
          if (cur && !picks.some((p) => p.ref === cur)) opts.unshift(`<option value="${esc(cur)}">${esc(this.rxName(cur) ?? cur)}</option>`);
          sel.innerHTML = `<option value="">RX —</option>${opts.join('')}`;
        } else {
          // the router row: the RX-8's lines by alias first, then every stream
          const esc = (v: string) => v.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
          const rx = picks.length ? `<optgroup label="RX-8">${picks.map((p) => `<option value="${esc(p.ref)}">RX ${p.n + 1} ${esc(p.name)}</option>`).join('')}</optgroup>` : '';
          sel.innerHTML = rxPickerHtml(all, this.rxStreams, this.rxMxl, cur, (id) => marks(idx, id)).replace(/(<option value="">[^<]*<\/option>)/, `$1${rx}`);
        }
        sel.value = cur;
      }
      }
      const st = this.rxStatus[idx];
      // a fault on the router row: the input's alias blinks the yellow alarm (the dot alarm rule)
      this.container.querySelectorAll(`[data-in-alias="${idx}"]`).forEach((a) => renderAlias(a, this.inAlias[idx] ?? '', st?.active ? st.error : null));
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
        const said = inTab ? state : (this.rxName(cur) ?? cur) || 'no flow';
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
      inputs: () => INPUTS.map((_, row) => ({ row, label: this.inputName(row), ok: this.canRoute(row, col) })),
      selected: cur,
      select: (row) => {
        const was = cur();
        if (was !== row) this.remember(col);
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

  /** The POD-33 the old way (one unit): every REF on or off together. */
  setPod33(on: boolean, sync = true): void {
    this.pod33On.forEach((_, n) => this.setPod33Ref(n, on, false));
    if (sync) { this.syncMonitor(); this.hintFlow(); this.refresh(); }
  }

  /** REF n on or off by itself (the others untouched): its own flow on the TAP, its own scope and VU. */
  setPod33Ref(n: number, on: boolean, sync = true): void {
    if (n < 0 || n >= POD33_OUTS) return;
    this.pod33On[n] = on;
    try { localStorage.setItem(POD_ON_KEY, JSON.stringify(this.pod33On)); } catch { /* private window */ }
    this.sendRef(n);
    this.playLocal();
    this.restartSpitterIfExt();
    if (sync) { this.syncMonitor(); this.hintFlow(); this.refresh(); }
    this.kick();
  }

  /** The input picked is REF n: the TAP plays it into the input bus too (the others only on their flows). */
  private listening(n: number): boolean {
    return this.activeInput === IN_POD33 + n && this.pod33On[n];
  }

  /** REF n as this page has it, to the TAP. */
  private sendRef(n: number): void {
    this.post('/api/test_tone', { ref: n, ...this.toneBody({ ...this.pod33Config, ...this.pod33Outputs[n] }), restart: this.pod33On[n], listen: this.listening(n) });
  }

  /** Every REF to the TAP (it came back, or a reload). */
  /** On connecting: only the REFs the TAP has differently (reconcile compares each), never all four again (user,
   *  2026-12-09: "no tap for a few seconds": four POSTs that each restarted the tones held the page's connections) */
  private pushRefs(): void {
    void this.reconcile();
  }

  /** The browser's own copy plays the REF picked as the input (while on), nothing else. */
  private playLocal(): void {
    const n = this.activeInput - IN_POD33;
    if (isPod33Row(this.activeInput) && this.pod33On[n]) this.audio?.startPod33Generator({ ...this.pod33Config, ...this.pod33Outputs[n] });
    else this.audio?.stopPod33Generator();
  }

  /** Another input took over (the meter keys): the POD-33's REFs keep running, only nothing listens to them here. */
  quietPod33(): void {
    this.audio?.stopPod33Generator();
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
    this.setPod33Ref(n, true);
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
    if (n === this.pod33Out) Object.assign(this.pod33Config, patch);
    if (this.pod33On[n]) this.sendRef(n);
    if (this.activeInput === IN_POD33 + n) this.playLocal();
    this.refresh();
  }

  /** Update POD-33 settings (restarts the generator if it is running). Frequency, level and
   *  channel apply to the output being played; the reference lock to the whole unit. */
  setPod33Config(patch: Partial<Pod33Config>): void {
    const { refClock: _ref, ...perOut } = patch;
    Object.assign(this.pod33Outputs[this.pod33Out], perOut);
    Object.assign(this.pod33Config, patch);
    if (this.pod33On[this.pod33Out]) this.sendRef(this.pod33Out);
    this.playLocal();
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
    return (i === this.activeInput && !this.externalSource) || (isPod33Row(i) && this.pod33On[i - IN_POD33]) || (i === IN_BITBUDDY && this.bitBuddyEngaged);
  }

  /** Sync every button/LED/class to current state. Cheap; called after each change. */
  refresh(): void {
    const root = this.container;
    // Only a possible route is a button; without the TAP only the tab and sound card remain
    root.classList.toggle('wr-tap-off', !this.daemonOnline);
    this.paintFallback();
    root.querySelectorAll<HTMLButtonElement>('.wr-matrix-btn[data-row]').forEach((b) => {
      const ok = this.canRoute(+b.dataset.row!, +b.dataset.col!);
      b.classList.toggle('wr-na', !ok);
      b.disabled = !ok;
      const on = ok && this.matrix[+b.dataset.row!][+b.dataset.col!];
      b.classList.toggle('connected', on);
      // a lit crosspoint is pressed for a screen reader too (product review S12, XTM#52); written only when it changes
      if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
    });
    // each output's OFF: pressable only while something is on it (XTM#51)
    root.querySelectorAll<HTMLButtonElement>('.wr-off-btn[data-off-col]').forEach((b) => {
      const col = +b.dataset.offCol!;
      const empty = !this.matrix.some((r, i) => r[col] && this.canRoute(i, col));
      if (b.disabled !== empty) b.disabled = empty;
    });
    INPUTS.forEach((_, i) => {
      const live = this.isInputLive(i);
      // both racks' M498s
      root.querySelectorAll(`[id="wrInStrip${i}"]`).forEach((e) => { e.classList.toggle('selected', live); e.closest('tr')?.classList.toggle('live', live); });
      root.querySelectorAll(`[id="wrInMeter${i}"]`).forEach((e) => e.classList.toggle('selected', live));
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
    // each part its own wires (ROUTER 1 / 2): a route crossing from one part to the other runs to that part's edge
    // and on from the other's
    this.container.querySelectorAll<HTMLElement>('.wr-wire-wrap').forEach((wrap) => this.drawPartWires(wrap));
  }

  private drawPartWires(wrap: HTMLElement): void {
    const svg = wrap.querySelector<SVGSVGElement>(':scope > .wr-wires:not(.wr-fans)');
    if (!svg) return;
    const box = wrap.getBoundingClientRect();
    if (!box.width) return; // hidden: drawn again when shown
    // both layers sized at once, before anything is measured against them (a write between reads is a forced layout)
    const W = wrap.scrollWidth, H = wrap.scrollHeight;
    const fans = wrap.querySelector<SVGSVGElement>(':scope > .wr-fans');
    for (const l of fans ? [svg, fans] : [svg]) {
      if (l.getAttribute('width') !== String(W)) l.setAttribute('width', String(W));
      if (l.getAttribute('height') !== String(H)) l.setAttribute('height', String(H));
    }
    // The Rack zooms its modules (CSS zoom): the screen boxes are zoomed, the SVG's own units are not
    const z = (wrap as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1;
    // from where the wires' layer sits (inside a border: APK.audio's band over part 2)
    const o = svg.getBoundingClientRect();
    const rel = (r: DOMRect) => ({ l: (r.left - o.left) / z, r: (r.right - o.left) / z, t: (r.top - o.top) / z, b: (r.bottom - o.top) / z });
    const btns = new Map<string, ReturnType<typeof rel>>();
    wrap.querySelectorAll<HTMLElement>('.wr-matrix-btn[data-row]').forEach((b) => btns.set(`${b.dataset.row},${b.dataset.col}`, rel(b.getBoundingClientRect())));
    const here = INPUTS.map((_, r) => !!wrap.querySelector(`#wrInStrip${r}`));
    const first = here.indexOf(true);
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
    if (fans) fans.innerHTML = fanScreens(wrap, rel, (r) => this.isInputLive(r)).join('');
    // an output's meter: in this part (its box), else past this part's top (a top meter) or foot (a bottom one)
    const head = (c: number) => {
      const h = wrap.querySelector(`#wrOutStrip${c}`);
      if (h) return rel(h.getBoundingClientRect());
      const y = PAIR_SIDE(c) === 'a' ? -2 : H + 2;
      return { l: 0, r: 0, t: y, b: y };
    };
    const colX = (c: number) => { for (const [k, b] of btns) if (k.endsWith(`,${c}`)) return (b.l + b.r) / 2; return null; };
    const colHoles = (c: number, except?: ReturnType<typeof rel>) =>
      [...btns].filter(([k, v]) => k.endsWith(`,${c}`) && v !== except).map(([, v]): [number, number] => [v.t, v.b]);
    const paths: string[] = [];
    INPUTS.forEach((_, r) => {
      const strip = wrap.querySelector(`#wrInStrip${r}`);
      const tag = strip?.querySelector('.wr-strip-tag');
      if (!strip || !tag) return;
      const colour = getComputedStyle(tag).backgroundColor;
      const live = this.isInputLive(r);
      const cls = `wr-wire${live ? ' live' : ''}`;
      const routed = GRID_COLS.filter((c) => this.matrix[r][c] && this.canRoute(r, c));
      // an input of the other part: only the runs up or down its columns that cross this one
      if (!here[r]) {
        const y = r < first ? -2 : H + 2;
        let d = '';
        for (const c of routed) {
          const x = colX(c), hr = head(c);
          if (x === null) continue;
          if (hr.t > y) d += run(x, Math.max(0, y), hr.t, colHoles(c), false);
          else if (hr.b < y) d += run(x, hr.b, Math.min(H, y), colHoles(c), false);
        }
        if (d) paths.push(`<path d="${d}" stroke="${colour}" class="${cls}"/>`);
        return;
      }
      // from the meters module's edge (the names module is left of it): the VU stands where the MP8 fans it, so its
      // wire leaves the VU's face and curves to its own row at the module's edge
      const cellEl = wrap.querySelector(`#wrInMeter${r}`)?.closest('td') ?? strip;
      const s0 = rel(cellEl.getBoundingClientRect());
      const face = meterFace(wrap, r, rel);
      const cols = routed.filter((c) => btns.has(`${r},${c}`));
      const rowBtns = OUTPUTS.map((_, c) => btns.get(`${r},${c}`)!).filter(Boolean);
      if (!rowBtns.length) return;
      // the row's own centre: its two columns of buttons sit 5 px up and 5 px down of it
      const y = rowBtns.reduce((a, b) => a + (b.t + b.b) / 2, 0) / rowBtns.length;
      const fy = face ? (face.t + face.b) / 2 : y;
      // the curve lands on the row a little into the matrix's first column (a VU right against the edge still bends)
      const lx = face ? Math.max(s0.r, Math.min(Math.min(...rowBtns.map((b) => b.l)) - GAP - 2, s0.r + 28)) : s0.r;
      const mx = face ? (face.r + lx) / 2 : 0;
      const lead = face ? `M${(face.r + 2).toFixed(1)},${fy.toFixed(1)}C${mx.toFixed(1)},${fy.toFixed(1)} ${mx.toFixed(1)},${y.toFixed(1)} ${lx.toFixed(1)},${y.toFixed(1)}` : '';
      // every input's snake to the router (user, 2026-12-06: "snakes to the router"): from its VU to the matrix's
      // edge, dim until it makes a crosspoint
      if (!cols.length) {
        const edge = Math.min(...rowBtns.map((b) => b.l));
        const m = rel((wrap.querySelector('.wr-mod-top > .wr-grid-inm') ?? strip).getBoundingClientRect());
        paths.push(`<path d="${lead}M${lx},${y}H${Math.max(lx, Math.min(edge - GAP, m.r + 6))}" stroke="${colour}" class="wr-wire wr-snake${live ? ' live' : ''}"/>`);
        return;
      }
      const far = btns.get(`${r},${Math.max(...cols)}`)!;
      // Along the row: from the strip to the last crosspoint it makes
      let d = lead + run(y, lx, far.l - GAP, rowBtns.filter((b) => b !== far).map((b) => [b.l, b.r]), true);
      for (const c of cols) {
        const b = btns.get(`${r},${c}`)!;
        const x = (b.l + b.r) / 2;
        const hr = head(c);
        const holes = colHoles(c, b);
        // Up the column to a top meter, down it to a bottom one (the second output of a module)
        if (hr.t > b.b) d += run(x, b.b + GAP, Math.min(H, hr.t), holes, false);
        else d += run(x, Math.max(0, hr.b), b.t - GAP, holes, false);
      }
      paths.push(`<path d="${d}" stroke="${colour}" class="${cls}"/>`);
    });
    svg.innerHTML = paths.join('');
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
    const ang = (db: number) => sqAngle(db).toFixed(1);
    const [xl, y] = SQ_PIVOT;
    l?.setAttribute('transform', `rotate(${ang(dbL)} ${xl} ${y})`);
    r?.setAttribute('transform', `rotate(${ang(dbR)} ${xl} ${y})`);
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
      this.container.querySelectorAll<HTMLElement>(`[id="wrInStrip${IN_TAB}"]`).forEach((strip) => { strip.title = t ? this.tabTooltip(t) : `${INPUTS[IN_TAB].name} — ${INPUTS[IN_TAB].sub}`; });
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
      // heads and peak / RMS only (full= names no flow): the levels are all this reads, and the 60 min/max bins of
      // every flow were 645 kB five times a second (2026-12-11 HAR); the same ask as the DATA view's, so one answer
      fetch(`${this.daemonUrl}/api/mxl/rings?bins=360&full=`, { cache: 'no-store' })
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
            const rows = [...(WebRouter.SRC_FLOWS[f.flow_id] ?? []).filter((r) => ROW_RX[r] === undefined),
              ...Object.keys(ROW_RX).map(Number).filter((r) => ROW_FLOW(r) === f.flow_id)];
            if (!rows.length) continue;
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
    const vuL = levels?.vuDb ? levels.vuDb[0] : -60;
    const vuR = levels?.vuDb ? levels.vuDb[1] : -60;
    const n = this.needles;
    if (this.externalSource !== this.wasExternal) { this.wasExternal = this.externalSource; this.refresh(); }
    // on screen as the IntersectionObserver says (no layout read: the frame's other meters write before this runs, so
    // an offsetWidth here forced a layout every frame; XTM#70, a trace 2026-12-11: 2 071 of them, 4.5 s)
    const mirrorShown = isShown(this.container.querySelector<HTMLElement>('.wr-part-2'));
    this.renderTabStrip(levels);

    // Each input's own level: generators from their settings, the playing source from the engine.
    this.listen();
    // Every input is always listening: its own level, whether it is playing or not.
    const rowDb = INPUTS.map((_, i): [number, number] => {
      // A POD-33 output has signal only while the POD-33 runs (if it glows it goes)
      if (ROW_RX[i] !== undefined) return this.srcDb[i] ?? [-60, -60];
      if (isPod33Row(i)) return this.pod33On[i - IN_POD33] ? this.pod33Db(i - IN_POD33) : [-60, -60];
      if (this.srcDb[i]) return this.srcDb[i];
      if (i === IN_BITBUDDY && this.bitBuddyEngaged) return this.bitBuddyDb();
      if (i === this.activeInput && !this.externalSource && (i !== IN_TAB || this.tabInfo)) return [vuL, vuR];
      return [-60, -60];
    });
    const corr = typeof levels?.phaseCorrelation === 'number' ? levels.phaseCorrelation : null;
    const rowP = rowDb.map((db, i) => this.rowPhase(i, db, i === this.activeInput ? corr : null));
    rowDb.forEach((db, i) => this.setMeter(n.inL[i], n.inR[i], db[0], db[1], n.inP[i], rowP[i]));
    // the mirror's needles only while the second rack shows (lazy)
    if (mirrorShown) rowDb.forEach((db, i) => this.setMeter(n.mL[i], n.mR[i], db[0], db[1], n.mP[i], rowP[i]));
    this.drawChannelBars();
    this.fallbackTick(rowDb);
    // A connected crosspoint's red LED glows while signal goes through it (if it glows it goes; user, 2026-12-03)
    if (!this.xpKeys.length || !this.xpKeys[0].isConnected || !this.xpKeys[this.xpKeys.length - 1].isConnected) this.xpKeys = [...this.container.querySelectorAll<HTMLElement>('.wr-matrix-btn[data-row]')];
    this.xpKeys.forEach((b) => {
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
        // MXL67-2 sends REF 1's own flow; MXL67-3 the low tone (always running)
        if (o === OUT_POD33 && this.pod33On[0]) db = this.pod33Db(0);
        else if (o === OUT_POD33_LOW) db = [0, 0];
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
