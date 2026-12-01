/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.com - Ward-Beck.ca). All rights reserved. */
/**
 * The headphones, an M475A stereo monitor module at the end of the routing bay: the input selector
 * (five interlocked keys: what the headphones hear), the headphones the TAP found (Bluetooth, the wired
 * jack) lit while it feeds them, the level wheel, MUTE and MONO, and the CEILING the TAP's limiter never
 * lets them pass. The TAP does the work (apps/hardware/src/headphones.rs, /api/headphones): it follows
 * the headphones, fades every new pair in from -40 dB, cuts the feed the moment they go (never onto the
 * speakers) and limits at the ceiling. Markup follows the WBS module contract (XTM docs/MODULE-CONTRACT.md).
 *
 * The same module, given a `sink`, is that hardware output's own M475A (the TAP's `outputs` in
 * /api/headphones): no HEADPHONES list, its INPUT starts off and a lit key pressed again lets go.
 * M475aBank (m475a-bank.ts) stands one in the bay for every hardware output the TAP has.
 */

interface HpState {
  level: number; ceiling_db: number; mute: boolean; mono: boolean; source: string; peak_db: number;
  sources: { bus: string; label: string }[];
  headphones: { sink: string; label: string; kind: 'bluetooth' | 'wired'; feeding: boolean; ramping: boolean }[];
  /** every other hardware output's M475A (the TAP's `outputs`) */
  outputs?: HwOutState[];
  /** this module's designation (white strip) */
  name?: string;
}
export interface HwOutState {
  sink: string; label: string; card: string; card_name: string; level: number; ceiling_db: number; source: string;
  mute: boolean; mono: boolean; hears: string[]; feeding: boolean; ramping: boolean; peak_db: number;
}

/** "GP104 High Definition Audio Controller Digital Stereo (HDMI 2)" → "HDMI 2"; the output that HW 1 reaches is the Speakers. */
export const outputName = (o: HwOutState): string =>
  o.hears.includes('wbs_hw1') || o.source === 'wbs_hw1' ? 'Speakers' : o.label.match(/\(([^)]+)\)\s*$/)?.[1] ?? (o.card_name || o.label || o.sink);

/**
 * The router's side of an M475A (the Speakers and Cue/HP: their grid columns are gone, their M475As
 * choose the input): the router's inputs as INPUT keys, one at a time. `level` / `muted` given: the
 * wheel and MUTE are the router's too (the Speakers' monitor level), not the TAP's.
 */
export interface RouterLink {
  inputs(): { row: number; label: string; ok: boolean }[];
  /** the input on it (-1: none) */
  selected(): number;
  /** put `row` on it (-1: off) */
  select(row: number): void;
  level?(): number;
  setLevel?(v: number): void;
  muted?(): boolean;
  setMute?(m: boolean): void;
  onChange(cb: () => void): () => void;
}

/** One GET /api/headphones shared by every M475A in the bay (and the bank), at most one a second. */
const polls = new Map<string, { t: number; p: Promise<HpState | null> }>();
export function hpStatus(daemonUrl: string): Promise<HpState | null> {
  const c = polls.get(daemonUrl);
  if (c && Date.now() - c.t < 800) return c.p;
  const p = fetch(`${daemonUrl}/api/headphones`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  polls.set(daemonUrl, { t: Date.now(), p });
  return p;
}

const SOURCES: [string, string][] = [['wbs_hw2', 'Cue/HP'], ['wbs_hw1', 'Speakers'], ['wbs_input_bus', 'To Tap'], ['wbs_meter_tap', 'Meter'], ['wbs_test_point', 'Test point']];
/** Short keys (the engraving says dBFS once) */
const CEILINGS: [number, string][] = [[-6, '-6'], [-12, '-12'], [-18, '-18'], [-24, '-24']];
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** A headphone, drawn: Bluetooth gets the rune beside it. */
const ICON = (kind: string) => `<svg viewBox="0 0 34 14" aria-hidden="true"><path d="M3 11V8a6 6 0 0 1 12 0v3" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="2" y="8.5" width="3" height="5" rx="1" fill="currentColor"/><rect x="13" y="8.5" width="3" height="5" rx="1" fill="currentColor"/>${kind === 'bluetooth'
  ? '<path d="M22 4l6 5-3 2.5V1.5l3 2.5-6 5" fill="none" stroke="currentColor" stroke-width="1.4"/>' : '<path d="M20 11h8M28 9v4" stroke="currentColor" stroke-width="1.6"/>'}</svg>`;

/** The level wheel, like the Renaissance console's monitor wheel: endless, ten turns from silence to full,
 *  faster the faster it is spun. */
const TURNS = 10;
/** Speed (turns a second, smoothed) → how far a turn goes: up to a turn a second exactly ten turns end to
 *  end (user: "ten turns = full range"; slow hands make slow changes), faster flicks up to eight times. */
const accel = (speed: number) => Math.min(8, Math.max(1, speed * speed));
/** The LED ring: 25 lamps over 270° (7 o'clock to 5 o'clock), lit up to the level. */
const LEDS = 25;
const ledAngle = (i: number) => -135 + (270 * i) / (LEDS - 1);
const pt = (r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return `${(r * Math.cos(a)).toFixed(2)},${(r * Math.sin(a)).toFixed(2)}`;
};
/** A knurled rim: `ribs` grooves round a wheel of radius r. */
const knurl = (r: number, depth: number, ribs: number) => {
  let d = '';
  for (let i = 0; i <= ribs * 8; i++) {
    const t = (i / (ribs * 8)) * Math.PI * 2;
    const rr = r - depth * (0.5 - 0.5 * Math.cos(ribs * t));
    d += `${i ? 'L' : 'M'}${(rr * Math.sin(t)).toFixed(2)} ${(-rr * Math.cos(t)).toFixed(2)}`;
  }
  return `${d}Z`;
};
/** The wheel's drawing; `id` keeps each module's gradients its own (there is an M475A per output). */
let wheels = 0;
const wheelArt = (id = `wrHp${++wheels}`) => `<svg class="wr-hp-wheel-art" viewBox="-50 -50 100 100" aria-hidden="true">
  <defs><radialGradient id="${id}Face" cx="40%" cy="32%" r="80%"><stop offset="0" stop-color="#4a4f55"/><stop offset="1" stop-color="#141618"/></radialGradient>
    <radialGradient id="${id}Dimple" cx="60%" cy="65%" r="70%"><stop offset="0" stop-color="#3a3f45"/><stop offset="1" stop-color="#0b0c0d"/></radialGradient></defs>
  <g class="wr-hp-leds">${Array.from({ length: LEDS }, (_, i) => { const [x, y] = pt(45, ledAngle(i)).split(','); return `<circle cx="${x}" cy="${y}" r="2.1"/>`; }).join('')}</g>
  <circle r="39" fill="#0b0c0d"/>
  <g class="wr-hp-rotor">
    <path d="${knurl(38, 2.2, 48)}" fill="#2b2f33" stroke="#0b0c0d" stroke-width="0.4"/>
    <circle r="33" fill="url(#${id}Face)" stroke="#5a6067" stroke-width="0.6"/>
    ${Array.from({ length: 12 }, (_, i) => `<line x1="0" y1="-31" x2="0" y2="-28" transform="rotate(${i * 30})" stroke="#7d848b" stroke-width="0.8"/>`).join('')}
    <circle cx="0" cy="-19" r="7.5" fill="url(#${id}Dimple)" stroke="#5a6067" stroke-width="0.5"/>
  </g>
</svg>`;

export class HeadphonesModule {
  private st: HpState | null = null;
  private timer = 0;
  private turnedAt = 0;
  private pending: Record<string, unknown> | null = null;
  private busy = false;
  /** The wheel's own angle (degrees): it turns with the hand, the level follows at the wheel's rate */
  private spin = 0;
  private level = -1; // not painted yet

  /** the router's inputs on this M475A (Speakers, Cue/HP), else the TAP's buses */
  private link: RouterLink | null = null;
  private unlink: (() => void) | null = null;

  /** `sink`: a hardware output's own M475A; none: the Cue/HP headphones */
  constructor(private el: HTMLElement, private daemonUrl: string, private sink = '') {}

  /** Give the INPUT keys to the router (the Speakers / Cue/HP) or back to the TAP's buses (null). */
  setLink(link: RouterLink | null): this {
    if (link === this.link) return this;
    this.unlink?.();
    this.link = link;
    this.unlink = link ? link.onChange(() => this.paint()) : null;
    const grp = this.el.querySelector<HTMLElement>('.wr-hp-inputs');
    if (grp) grp.innerHTML = this.inputKeys();
    this.paint();
    return this;
  }

  /** INPUT: the router's inputs (latching, one at a time) or the TAP buses. */
  private inputKeys(): string {
    const keys = this.link
      ? this.link.inputs().map(({ row, label }) => `<button type="button" class="wbs-sel" data-hp-row="${row}" title="${esc(label)} on ${this.sink ? 'the speakers' : 'Cue/HP'} (press again: off)"><span>${esc(label)}</span></button>`)
      : SOURCES.map(([b, l]) => `<button type="button" class="wbs-sel" data-hp-src="${b}" title="${this.sink ? `This output plays ${l} (press again: off)` : `The headphones hear ${l}`}"><span>${l}</span></button>`);
    return `<div class="wbs-sels" style="--wbs-keys:1" role="radiogroup" aria-label="${this.sink ? 'Output' : 'Headphones'} input">${keys.join('')}</div>`;
  }

  /** This module's slice of the TAP's status (an output's M475A in the Cue/HP shape). */
  private view(d: HpState | null): HpState | null {
    if (!d || !this.sink) return d && { ...d, name: 'Cue/HP' };
    const o = d.outputs?.find((x) => x.sink === this.sink);
    if (!o) return null;
    const l = this.link;
    return { ...o, sources: d.sources, headphones: [], name: outputName(o),
      ...(l?.level && l.muted ? { level: l.level(), mute: l.muted() } : {}) };
  }

  mount(): this {
    this.el.innerHTML = `
      <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>M475A</span></div>
      <div class="wbs-mod-label wr-hp-name">${this.sink ? '' : 'Cue/HP'}</div>
      <div class="wbs-mod-grp wr-hp-inputs" data-title="INPUT">${this.inputKeys()}</div>
      ${this.sink ? '' : '<div class="wbs-mod-grp" data-title="HEADPHONES"><div class="wbs-sels wr-hp-list" aria-live="polite"></div></div>'}
      <div class="wr-hp-wheel" role="slider" tabindex="0" aria-label="${this.sink ? 'Output' : 'Headphone'} level" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"
        title="${this.sink ? 'Output' : 'Headphone'} level: spin the wheel (ten turns end to end; spin faster for bigger steps), or scroll; double-click: half">${wheelArt()}</div>
      <div class="wbs-mod-grp"><div class="wbs-keys" style="--wbs-keys:2">
        <button type="button" class="wbs-key wr-hp-mute" data-hp-key="mute" title="Mute the headphones">MUTE</button>
        <button type="button" class="wbs-key" data-hp-key="mono" title="L + R in both ears">MONO</button></div></div>
      <div class="wbs-mod-grp" data-title="CEILING dBFS"><div class="wbs-keys" style="--wbs-keys:2" role="radiogroup" aria-label="Loudest the headphones may ever get">${CEILINGS.map(([v, l]) =>
        `<button type="button" class="wbs-key" data-hp-ceil="${v}" title="Never louder than ${l} dBFS peak${v === -12 ? ' (normal)' : ''}">${l}</button>`).join('')}</div></div>`;
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!b || !this.st) return;
      const d = b.dataset;
      if (d.hpRow !== undefined && this.link) {
        const row = +d.hpRow;
        this.link.select(this.link.selected() === row ? -1 : row);
        // Cue/HP: the headphones hear the Cue/HP bus the router feeds
        if (!this.sink && this.st.source !== 'wbs_hw2') this.send({ source: 'wbs_hw2' });
        this.paint();
        return;
      }
      if (d.hpKey === 'mute' && this.link?.setMute && this.link.muted) {
        this.link.setMute(!this.link.muted());
        this.paint();
        return;
      }
      // an output's M475A lets go when its lit key is pressed again (Cue/HP always listens)
      if (d.hpSrc) this.send({ source: this.sink && this.st.source === d.hpSrc ? '' : d.hpSrc });
      else if (d.hpCeil) this.send({ ceiling_db: +d.hpCeil });
      else if (d.hpKey === 'mute' || d.hpKey === 'mono') this.send({ [d.hpKey]: !this.st[d.hpKey] });
    });
    this.bindWheel(this.el.querySelector<HTMLElement>('.wr-hp-wheel')!);
    window.clearInterval(this.timer);
    const tick = () => { if (!this.el.isConnected) return window.clearInterval(this.timer); if (this.el.offsetParent !== null) void this.poll(); };
    this.timer = window.setInterval(tick, 1000);
    void this.poll();
    return this;
  }

  private async poll(): Promise<void> {
    try {
      this.st = this.view(await hpStatus(this.daemonUrl));
    } catch { this.st = null; }
    this.paint();
  }

  /** Latest wins: one request in flight, the newest change waiting behind it. */
  private send(body: Record<string, unknown>): void {
    if (this.st) Object.assign(this.st, body);
    // The Speakers' level is the router's (its monitor gain), not the TAP's
    if (this.link?.setLevel && typeof body.level === 'number') {
      this.link.setLevel(body.level);
      const { level: _l, ...rest } = body;
      body = rest;
      if (!Object.keys(body).length) { this.paint(); return; }
    }
    this.paint();
    this.pending = { ...(this.pending ?? {}), ...body };
    if (this.busy) return;
    const go = () => {
      const b = this.pending;
      if (!b) { this.busy = false; return; }
      this.pending = null;
      this.busy = true;
      fetch(`${this.daemonUrl}/api/headphones`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(this.sink ? { ...b, sink: this.sink } : b) })
        .then((r) => (r.ok ? r.json() : null)).then((d) => { if (d && !this.pending) { this.st = this.view(d); this.paint(); } })
        .catch(() => {}).finally(go);
    };
    go();
  }

  /** Spin the wheel by `turns` (hand or scroll) at `speed` turns a second: the level moves a tenth of
   *  the range a turn, times the speed's acceleration. */
  private turn(turns: number, speed: number): void {
    this.spin += turns * 360;
    const v = Math.max(0, Math.min(1, this.level + (turns / TURNS) * accel(speed)));
    this.turnedAt = Date.now();
    this.paintKnob(v);
    const sent = Math.round(v * 1000) / 1000;
    if (this.st && sent === this.st.level) return;
    this.send({ level: sent });
  }

  private bindWheel(w: HTMLElement): void {
    let drag: { id: number; cx: number; cy: number; a: number; t: number; speed: number } | null = null;
    const angle = (e: PointerEvent, d: { cx: number; cy: number }) => Math.atan2(e.clientY - d.cy, e.clientX - d.cx);
    w.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const r = w.getBoundingClientRect();
      const c = { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      drag = { id: e.pointerId, ...c, a: angle(e, c), t: e.timeStamp, speed: 0 };
      w.classList.add('is-turning');
      w.focus({ preventScroll: true });
      try { w.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    });
    w.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      // too near the hub the angle jumps about: wait for the hand to move out
      if (Math.hypot(e.clientX - drag.cx, e.clientY - drag.cy) < 8) return;
      const a = angle(e, drag);
      let da = a - drag.a;
      if (da > Math.PI) da -= 2 * Math.PI; else if (da < -Math.PI) da += 2 * Math.PI;
      const turns = da / (2 * Math.PI); // clockwise = up
      const dt = Math.max(1, e.timeStamp - drag.t) / 1000;
      drag.speed = 0.7 * drag.speed + 0.3 * (Math.abs(turns) / dt);
      drag.a = a;
      drag.t = e.timeStamp;
      this.turn(turns, drag.speed);
    });
    const end = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      w.classList.remove('is-turning');
    };
    w.addEventListener('pointerup', end);
    w.addEventListener('pointercancel', end);
    // A scroll notch is a sixteenth of a turn; quick notches spin it faster
    let wheelT = 0, wheelSpeed = 0;
    w.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (!e.deltaY) return;
      const notches = Math.max(-4, Math.min(4, e.deltaMode ? e.deltaY / 3 : e.deltaY / 100));
      const turns = -notches / 16;
      const dt = Math.max(16, Math.min(1000, e.timeStamp - wheelT)) / 1000;
      wheelSpeed = e.timeStamp - wheelT > 400 ? 0 : 0.6 * wheelSpeed + 0.4 * (Math.abs(turns) / dt);
      wheelT = e.timeStamp;
      this.turn(turns, wheelSpeed);
    }, { passive: false });
    w.addEventListener('dblclick', () => { this.turnedAt = Date.now(); this.paintKnob(0.5); this.send({ level: 0.5 }); });
    w.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.1 : 1; // a tenth of a turn, or a whole turn (a tenth of the range)
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') this.turn(step, 0.7);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') this.turn(-step, 0.7);
      else return;
      e.preventDefault();
    });
  }

  /** The wheel turned to its angle, the LED ring lit up to the level. */
  private paintKnob(v: number): void {
    this.level = v;
    const w = this.el.querySelector<HTMLElement>('.wr-hp-wheel');
    if (!w) return;
    w.querySelector('.wr-hp-rotor')?.setAttribute('transform', `rotate(${(this.spin % 360).toFixed(1)})`);
    const lit = Math.round(v * (LEDS - 1));
    w.querySelectorAll('.wr-hp-leds circle').forEach((c, i) => c.classList.toggle('lit', v > 0 && i <= lit));
    const pct = Math.round(v * 100);
    w.setAttribute('aria-valuenow', String(pct));
    w.setAttribute('aria-valuetext', `${pct}%`);
  }

  private paint(): void {
    const s = this.st;
    this.el.classList.toggle('wr-hp-off', !s);
    if (!s) return;
    const name = this.el.querySelector<HTMLElement>('.wr-hp-name');
    if (name && s.name && name.textContent !== s.name) name.textContent = s.name;
    if (this.link) {
      const on = this.link.selected();
      const ok = new Map(this.link.inputs().map((i) => [i.row, i.ok]));
      this.el.querySelectorAll<HTMLButtonElement>('[data-hp-row]').forEach((b) => {
        b.classList.toggle('active', +b.dataset.hpRow! === on);
        b.disabled = ok.get(+b.dataset.hpRow!) === false;
      });
      if (this.link.muted) {
        s.mute = this.link.muted();
        if (this.link.level && Date.now() - this.turnedAt > 1500) s.level = this.link.level();
      }
    }
    this.el.querySelectorAll<HTMLElement>('[data-hp-src]').forEach((b) => b.classList.toggle('active', b.dataset.hpSrc === s.source));
    this.el.querySelectorAll<HTMLElement>('[data-hp-ceil]').forEach((b) => b.classList.toggle('active', +b.dataset.hpCeil! === s.ceiling_db));
    this.el.querySelector('[data-hp-key="mute"]')?.classList.toggle('active', s.mute);
    this.el.querySelector('[data-hp-key="mono"]')?.classList.toggle('active', s.mono);
    if (Date.now() - this.turnedAt > 1500 && s.level !== this.level) {
      // turned from elsewhere: the wheel shows it spinning by as many turns
      if (this.level >= 0) this.spin += (s.level - this.level) * TURNS * 360;
      this.paintKnob(s.level);
    }
    const list = this.el.querySelector<HTMLElement>('.wr-hp-list');
    if (!list) return;
    const key = JSON.stringify(s.headphones);
    if (list.dataset.key !== key) {
      list.dataset.key = key;
      // lit = the TAP is feeding them (if it glows it goes); none = Cue/HP is silent
      list.innerHTML = s.headphones.length
        ? s.headphones.map((h) => `<div class="wbs-sel wr-hp-phone${h.feeding ? ' active' : ''}${h.ramping ? ' wr-hp-ramp' : ''}" title="${esc(h.label)} (${h.kind})${h.ramping ? ': fading in' : ''}">${ICON(h.kind)}<span>${esc(h.label)}</span></div>`).join('')
        : '<div class="wr-hp-none">none connected</div>';
    }
  }
}
