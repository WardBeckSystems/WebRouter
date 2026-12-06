/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * RX-8: eight receivers on one module, first in the receivers tab (user, 2026-12-06: "a module that is 8 receivers.
 * slot 1. then each is a red drop down. then a button the button the puts the selected reciever onto an ams fold
 * down" … "8 inputs, 8 ams that are in the back ground" … "add a stereo VU meter to the output of the AMS8" … "this
 * means the selection of the input on the AMS8 can go" … "when a receiver has a fold down I would like a stereo tx
 * created of its mix").
 *
 * Each line: a red dot-matrix picker and a latching key. A stream picked = the TAP receives it on its slot rx1…rx8,
 * folds it to stereo with that slot's AMS-81 in the background (preset A, saved in the TAP) and sends the fold-down
 * as its own stereo AES67 transmitter (RX n fold-down, .23 … .30, its SDP i= naming the stream); nothing picked =
 * all three stop. The key puts the line's receiver onto the AMS-81 on the tab (the Network one; Shift + click: the
 * MoIP one), whose own stream picker is gone: lit = on an AMS-81. On top, the eight fold-downs' outputs on stereo
 * micro POD-22 bars (L R), numbered as the keys.
 */
import { rxPickerHtml, type RxStream } from './receiver';

export const RX8 = 8;
/** The TAP slot, its received flow and its AMS-81 fold-down, line `n` (0-7). */
export const rx8Slot = (n: number) => `rx${n + 1}`;
export const rx8Fold = (n: number) => `wbs-rx${n + 1}-ams81`;

const CHOICE_KEY = 'wr.rx8Choice';
const lines = [...Array(RX8).keys()];

/** The module (`meters`: the host fills the bars, data-rx-meters / data-meter-ch as the AMS-81s). */
export function rx8Module(meters: boolean): string {
  return `<section class="wbs-mod wr-rx8" aria-label="RX-8: eight receivers, each folded to stereo">
    <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>RX-8</span></div>
    ${meters ? `<div class="wr-rx8-meters">${lines.map((n) => `<div class="wr-rx8-vu" data-rx-meters="${rx8Fold(n)}" title="RX ${n + 1}: its AMS-81 fold-down, L R">
      <div class="wr-mix-meter" data-meter-ch="0"></div><div class="wr-mix-meter" data-meter-ch="1"></div></div>`).join('')}</div>` : ''}
    <div class="wr-rx8-lines">${lines.map((n) => `<div class="wr-rx8-line">
      <select class="wr-rx8-pick" data-rx8-pick="${n}" aria-label="RX ${n + 1} stream"><option value="">Choose a stream…</option></select>
      <button type="button" class="wbs-key" data-rx8-on="${n}" aria-pressed="false" title="RX ${n + 1}: onto the AMS-81 (Shift + click: the second one)">${n + 1}</button>
    </div>`).join('')}</div>
  </section>`;
}

/** What the RX-8 needs from the router. */
export interface Rx8Host {
  daemonUrl(): string;
  all(): RxStream[];
  streams(): RxStream[];
  mxl(): RxStream[];
  /** POST /api/receiver body for `ref` on `slot` */
  body(slot: string, ref: string): Record<string, unknown>;
  /** the stream on the tab's AMS-81s (0: Network, 1: MoIP) */
  amsRef(which: 0 | 1): string;
  /** put `ref` onto AMS-81 `which` ('' takes it off) */
  toAms(which: 0 | 1, ref: string): void;
}

interface LineState { active: boolean; ref?: string; error?: string | null; hint?: string | null; status?: string }

/** The RX-8's state: what each line is set to, whether it is on, and what the TAP says. */
export class Rx8 {
  private choice: string[] = Array(RX8).fill('');
  private st: LineState[] = lines.map(() => ({ active: false }));
  private startedAt: number[] = Array(RX8).fill(0);
  private key = '';

  constructor(private el: HTMLElement, private host: Rx8Host) {
    try {
      const c = JSON.parse(localStorage.getItem(CHOICE_KEY) || '[]');
      lines.forEach((n) => { if (typeof c[n] === 'string') this.choice[n] = c[n]; });
    } catch { /* ignore */ }
    el.addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement;
      if (t.dataset?.rx8Pick === undefined) return;
      const n = +t.dataset.rx8Pick;
      if (t.value === '__ip' || t.value === '__sdp') {
        // by hand: one line of text (address : port, or an SDP), as the big receivers take it
        const v = prompt(t.value === '__ip' ? 'Address : port (e.g. 239.1.2.3:5004/8ch/L24)' : 'Paste the SDP', '')?.trim();
        if (!v) { t.value = this.choice[n]; return; }
        this.choice[n] = v;
      } else this.choice[n] = t.value;
      // an AMS-81 carrying the old stream follows the line
      const was = this.st[n].ref;
      this.save();
      this.key = '';
      ([0, 1] as const).forEach((w) => { if (was && this.host.amsRef(w) === was) this.host.toAms(w, this.choice[n]); });
      if (this.choice[n]) this.start(n); else this.stop(n);
      this.render();
    });
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rx8-on]');
      if (!b) return;
      const n = +b.dataset.rx8On!;
      const w = (e as MouseEvent).shiftKey ? 1 : 0;
      const ref = this.choice[n];
      if (!ref) return;
      // the lit key again takes it off that AMS-81
      this.host.toAms(w, this.host.amsRef(w) === ref ? '' : ref);
      this.render();
    });
  }

  private save(): void {
    try { localStorage.setItem(CHOICE_KEY, JSON.stringify(this.choice)); } catch { /* ignore */ }
  }

  private post(path: string, body: Record<string, unknown>): Promise<any> {
    return fetch(`${this.host.daemonUrl()}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then((r) => (r.ok ? r.json() : Promise.reject()));
  }

  /** Receive, fold (the TAP's AMS-81 of the slot) and transmit the fold-down. */
  private start(n: number): void {
    this.startedAt[n] = Date.now();
    this.st[n] = { active: true, status: 'starting', ref: this.choice[n] };
    this.post('/api/receiver', this.host.body(rx8Slot(n), this.choice[n])).then((d) => this.status(d)).catch(() => {});
    this.post('/api/aes67', { flow_id: rx8Fold(n), enabled: true }).catch(() => {});
  }

  private stop(n: number): void {
    this.st[n] = { active: false };
    this.post('/api/receiver', { slot: rx8Slot(n), stop: true }).then((d) => this.status(d)).catch(() => {});
    this.post('/api/aes67', { flow_id: rx8Fold(n), enabled: false }).catch(() => {});
  }

  /** GET /api/receiver's reply: each line's state; a line with a stream that the TAP lost (restart) starts again. */
  status(d: any): void {
    if (!d || typeof d !== 'object') return;
    lines.forEach((n) => {
      const s = d[rx8Slot(n)];
      if (s === undefined) return; // a TAP without the RX-8's slots
      const pt = s.point;
      const ref = pt?.ref == null ? undefined : pt.kind === 'mxl' ? `mxl:${pt.ref}` : String(pt.ref);
      this.st[n] = { active: !!s.active, ref, error: pt?.error, hint: pt?.hint, status: pt?.status };
      if (this.choice[n] && (!s.active || ref !== this.choice[n]) && Date.now() - this.startedAt[n] > 10000) this.start(n);
    });
    this.render();
  }

  /** The pickers' lists (when the streams change) and the keys: lit = on an AMS-81; a fault in the key's title. */
  render(): void {
    const all = this.host.all();
    const key = JSON.stringify([all, this.choice]);
    const fresh = key !== this.key;
    this.key = key;
    lines.forEach((n) => {
      const sel = this.el.querySelector<HTMLSelectElement>(`[data-rx8-pick="${n}"]`);
      if (sel && fresh && document.activeElement !== sel) {
        sel.innerHTML = rxPickerHtml(all, this.host.streams(), this.host.mxl(), this.choice[n], () => '');
        sel.value = this.choice[n];
      }
      const b = this.el.querySelector<HTMLButtonElement>(`[data-rx8-on="${n}"]`);
      if (!b) return;
      const st = this.st[n];
      const ref = this.choice[n];
      const on = ([0, 1] as const).filter((w) => !!ref && this.host.amsRef(w) === ref);
      b.classList.toggle('active', on.length > 0);
      b.classList.toggle('wr-rx8-fault', !!ref && !!st.error);
      b.setAttribute('aria-pressed', String(on.length > 0));
      b.disabled = !ref;
      const tip = `RX ${n + 1}: ${on.length ? `on the ${on.map((w) => (w ? 'MoIP' : 'Network')).join(' and ')} AMS-81` : 'onto the AMS-81 (Shift + click: the MoIP one)'}`;
      b.title = st.error ? `${tip} · ${st.error}` : st.hint ? `${tip} · ${st.hint}` : tip;
    });
  }
}
