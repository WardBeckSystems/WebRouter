/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.com - Ward-Beck.ca). All rights reserved. */
/**
 * The headphones, an M475A stereo monitor module at the end of the routing bay: the input selector
 * (five interlocked keys: what the headphones hear), the headphones the TAP found (Bluetooth, the wired
 * jack) lit while it feeds them, the level knob, MUTE and MONO, and the CEILING the TAP's limiter never
 * lets them pass. The TAP does the work (apps/hardware/src/headphones.rs, /api/headphones): it follows
 * the headphones, fades every new pair in from -40 dB, cuts the feed the moment they go (never onto the
 * speakers) and limits at the ceiling. Markup follows the WBS module contract (XTM docs/MODULE-CONTRACT.md).
 */

interface HpState {
  level: number; ceiling_db: number; mute: boolean; mono: boolean; source: string; peak_db: number;
  sources: { bus: string; label: string }[];
  headphones: { sink: string; label: string; kind: 'bluetooth' | 'wired'; feeding: boolean; ramping: boolean }[];
}

const SOURCES: [string, string][] = [['wbs_hw2', 'Cue/HP'], ['wbs_hw1', 'Speakers'], ['wbs_input_bus', 'To Tap'], ['wbs_meter_tap', 'Meter'], ['wbs_test_point', 'Test point']];
const CEILINGS: [number, string][] = [[-6, '-6 dBFS'], [-12, '-12 dBFS'], [-18, '-18 dBFS'], [-24, '-24 dBFS']];
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** A headphone, drawn: Bluetooth gets the rune beside it. */
const ICON = (kind: string) => `<svg viewBox="0 0 34 14" aria-hidden="true"><path d="M3 11V8a6 6 0 0 1 12 0v3" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="2" y="8.5" width="3" height="5" rx="1" fill="currentColor"/><rect x="13" y="8.5" width="3" height="5" rx="1" fill="currentColor"/>${kind === 'bluetooth'
  ? '<path d="M22 4l6 5-3 2.5V1.5l3 2.5-6 5" fill="none" stroke="currentColor" stroke-width="1.4"/>' : '<path d="M20 11h8M28 9v4" stroke="currentColor" stroke-width="1.6"/>'}</svg>`;

export class HeadphonesModule {
  private st: HpState | null = null;
  private timer = 0;
  private turnedAt = 0;
  private pending: Record<string, unknown> | null = null;
  private busy = false;

  constructor(private el: HTMLElement, private daemonUrl: string, private knob: string) {}

  mount(): this {
    this.el.innerHTML = `
      <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>M475A</span></div>
      <div class="wbs-mod-grp" data-title="INPUT"><div class="wbs-sels" style="--wbs-keys:1" role="radiogroup" aria-label="Headphones input">${SOURCES.map(([b, l]) =>
        `<button type="button" class="wbs-sel" data-hp-src="${b}" title="The headphones hear ${l}"><span>${l}</span></button>`).join('')}</div></div>
      <div class="wbs-mod-grp" data-title="HEADPHONES"><div class="wr-hp-list" aria-live="polite"></div></div>
      <div class="wr-pan wr-hp-knob" style="--rot:0deg" title="Headphone level (drag up / down; double-click: half)">${this.knob}
        <input type="range" class="wr-hp-level" data-hp="level" min="0" max="1" step="0.01" value="0.5" aria-label="Headphone level"></div>
      <div class="wbs-mod-grp"><div class="wbs-keys" style="--wbs-keys:2">
        <button type="button" class="wbs-key wr-hp-mute" data-hp-key="mute" title="Mute the headphones">MUTE</button>
        <button type="button" class="wbs-key" data-hp-key="mono" title="L + R in both ears">MONO</button></div></div>
      <div class="wbs-mod-grp" data-title="CEILING"><div class="wbs-sels" role="radiogroup" aria-label="Loudest the headphones may ever get">${CEILINGS.map(([v, l]) =>
        `<button type="button" class="wbs-sel" data-hp-ceil="${v}" title="Never louder than ${l} peak${v === -12 ? ' (normal)' : ''}"><span>${l}</span></button>`).join('')}</div></div>`;
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!b || !this.st) return;
      const d = b.dataset;
      if (d.hpSrc) this.send({ source: d.hpSrc });
      else if (d.hpCeil) this.send({ ceiling_db: +d.hpCeil });
      else if (d.hpKey === 'mute' || d.hpKey === 'mono') this.send({ [d.hpKey]: !this.st[d.hpKey] });
    });
    const lvl = this.el.querySelector<HTMLInputElement>('[data-hp="level"]')!;
    lvl.addEventListener('input', () => { this.turnedAt = Date.now(); this.paintKnob(+lvl.value); this.send({ level: +lvl.value }); });
    lvl.addEventListener('dblclick', () => { lvl.value = '0.5'; lvl.dispatchEvent(new Event('input')); });
    window.clearInterval(this.timer);
    const tick = () => { if (!this.el.isConnected) return window.clearInterval(this.timer); if (this.el.offsetParent !== null) void this.poll(); };
    this.timer = window.setInterval(tick, 1000);
    void this.poll();
    return this;
  }

  private async poll(): Promise<void> {
    try {
      const r = await fetch(`${this.daemonUrl}/api/headphones`, { cache: 'no-store' });
      this.st = r.ok ? await r.json() : null;
    } catch { this.st = null; }
    this.paint();
  }

  /** Latest wins: one request in flight, the newest change waiting behind it. */
  private send(body: Record<string, unknown>): void {
    if (this.st) Object.assign(this.st, body);
    this.paint();
    this.pending = { ...(this.pending ?? {}), ...body };
    if (this.busy) return;
    const go = () => {
      const b = this.pending;
      if (!b) { this.busy = false; return; }
      this.pending = null;
      this.busy = true;
      fetch(`${this.daemonUrl}/api/headphones`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
        .then((r) => (r.ok ? r.json() : null)).then((d) => { if (d && !this.pending) { this.st = d; this.paint(); } })
        .catch(() => {}).finally(go);
    };
    go();
  }

  private paintKnob(v: number): void {
    (this.el.querySelector('.wr-hp-knob') as HTMLElement | null)?.style.setProperty('--rot', `${(v * 270 - 135).toFixed(0)}deg`);
  }

  private paint(): void {
    const s = this.st;
    this.el.classList.toggle('wr-hp-off', !s);
    if (!s) return;
    this.el.querySelectorAll<HTMLElement>('[data-hp-src]').forEach((b) => b.classList.toggle('active', b.dataset.hpSrc === s.source));
    this.el.querySelectorAll<HTMLElement>('[data-hp-ceil]').forEach((b) => b.classList.toggle('active', +b.dataset.hpCeil! === s.ceiling_db));
    this.el.querySelector('[data-hp-key="mute"]')?.classList.toggle('active', s.mute);
    this.el.querySelector('[data-hp-key="mono"]')?.classList.toggle('active', s.mono);
    if (Date.now() - this.turnedAt > 1500) {
      const lvl = this.el.querySelector<HTMLInputElement>('[data-hp="level"]');
      if (lvl) lvl.value = String(s.level);
      this.paintKnob(s.level);
    }
    const list = this.el.querySelector<HTMLElement>('.wr-hp-list')!;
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
