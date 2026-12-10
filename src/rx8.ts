/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (1@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * RX-8: eight receivers on one module, first in the receivers tab (user, 2026-12-06: "a module that is 8 receivers.
 * slot 1. then each is a red drop down" … "8 inputs, 8 ams that are in the back ground" … "when a receiver has a fold
 * down I would like a stereo tx created of its mix" … "r8 is just selectors and renamers. so receive name, then new
 * alias").
 *
 * Each line: the red picker (the stream received, by its received name) and under it the yellow alias (8 characters,
 * typed on the dot keyboard). A stream picked = the TAP receives it on its slot rx1…rx8, folds it to stereo with that
 * slot's AMS-81 in the background (preset A, saved in the TAP) and sends the fold-down as its own stereo AES67
 * transmitter (.23 … .30), named by the alias (s=) and saying what it carries (i=); nothing picked = all three stop.
 * The alias is the receiver's name everywhere it shows: the AMS-81s' pickers (which list the eight lines), the
 * router, the transmitter.
 *
 * Two racks of receivers after it (user, 2026-12-08: "I would like 2 racks of recievers", "16... so 8 and 8", "they
 * should have red drop down selectors, then a vu meter set then a AMS button"): RX 1 … RX 16, a module each (rxModules):
 * the red picker (lines 1-8 the RX-8's own, the same choice), the stream's micro POD-22 bars, and the AMS key that
 * puts the line on CH 8, the AMS-81 and its faders in the first rack (lit while it is there, one line at a time).
 * The TAP receives sixteen (rx1 … rx16), each folded and sent (.23 … .30, .45 … .52).
 */
import { rxPickerHtml, showMoreStreams, type RxStream } from './receiver';
import { setDotName, setDotAlarm, clearDotAlarm } from '../../src/views/xtm/lib/dot-name';
import { openDotKeyboard } from '../../src/views/xtm/lib/dot-keyboard';

/** the RX-8 module's lines; every line, the two racks' */
export const RX8 = 8;
export const RX_LINES = 16;
/** The TAP slot, its received flow and its AMS-81 fold-down, line `n` (0-7). */
export const rx8Slot = (n: number) => `rx${n + 1}`;
export const rx8Fold = (n: number) => `wbs-rx${n + 1}-ams81`;

const CHOICE_KEY = 'wr.rx8Choice';
const ALIAS_KEY = 'wr.rx8Alias';
/** a user's name for a line: 8 characters of yellow dot matrix (shared with the M498's inputs) */
export const ALIAS_COLS = 8;
const lines = [...Array(RX_LINES).keys()];
const rx8Lines = [...Array(RX8).keys()];

/** A yellow alias screen (`attr` its data attribute, line `n`, `who` for its labels): the RX-8's and the M498's. */
export function aliasHtml(attr: string, n: number, who: string): string {
  return `<span class="wr-rx8-alias dm-name" ${attr}="${n}" role="button" tabindex="0" aria-label="${who} alias" title="${who}: its name everywhere (click to type it)"></span>`;
}

/** Draw an alias screen: the name in yellow, or a fault as the yellow dot alarm (its message the tooltip). */
export function renderAlias(el: Element | null, alias: string, error?: string | null): void {
  if (error) setDotAlarm(el, error, ALIAS_COLS);
  else { clearDotAlarm(el); setDotName(el, alias, ALIAS_COLS, 'yellow'); }
}

/** Type a new alias on the dot keyboard (`others`: the names already given, offered as words). */
export function askAlias(title: string, value: string, others: string[], done: (v: string) => void): void {
  openDotKeyboard({ title, value, max: ALIAS_COLS, words: others.filter(Boolean), done });
}

/** The module: a red picker and a yellow alias a line. */
export function rx8Module(): string {
  return `<section class="wbs-mod wr-rx8" aria-label="RX-8: eight receivers, each folded to stereo and sent">
    <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>RX-8</span></div>
    <div class="wr-rx8-lines">${rx8Lines.map((n) => `<div class="wr-rx8-line">
      <select class="wr-rx8-pick" data-rx8-pick="${n}" aria-label="RX ${n + 1} stream"><option value="">Choose a stream…</option></select>
      <div class="wr-rx8-row">${aliasHtml('data-rx8-alias', n, `RX ${n + 1}`)}<button type="button" class="wr-rx8-ch" data-rx8-ch="${n}" aria-label="RX ${n + 1}: the router channel that listens to it" title="RX ${n + 1} on the router: CH 8 (the AMS-81) or none">–</button></div>
    </div>`).join('')}</div>
  </section>`;
}

/** The two racks: RX 1 … RX 16, each a red picker, its stream's bars (`data-rx-meters`, filled by the host) and its
 *  AMS key. The first of each eight starts a rack of its own (rack-ratio.ts). */
export function rxModules(): string {
  return lines.map((n) => `<section class="wbs-mod wr-rxl"${n % 8 ? '' : ' data-rack-break="rack"'} aria-label="RX ${n + 1}: its stream, its meters, the AMS-81">
    <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>RX-${n + 1}</span></div>
    <select class="wr-rx8-pick wr-rxl-pick" data-rx8-pick="${n}" aria-label="RX ${n + 1} stream"><option value="">Choose a stream…</option></select>
    <div class="wr-rxl-meters" data-rx-meters="wbs-rx${n + 1}" title="RX ${n + 1}: every channel it receives, in pairs">${[...Array(8).keys()].map((c) => `<i data-meter-ch="${c}"></i>`).join('')}</div>
    <button type="button" class="wbs-key wr-rxl-ams" data-rx8-ams="${n}" aria-pressed="false" title="RX ${n + 1} to the AMS-81 and its faders (CH 8): POST /api/receiver {slot: network, …its stream}">AMS</button>
  </section>`).join('');
}

/** What the RX-8 needs from the router. */
export interface Rx8Host {
  daemonUrl(): string;
  all(): RxStream[];
  streams(): RxStream[];
  mxl(): RxStream[];
  /** POST /api/receiver body for `ref` on `slot` (label = what the TAP calls it) */
  body(slot: string, ref: string, label: string): Record<string, unknown>;
  /** the lines changed (names, streams): the router redraws what shows them */
  changed(): void;
  /** the router's receiver rows (7 = CH 8) listening to stream `ref` */
  channels(ref: string): number[];
  /** set receiver row `idx` to stream `ref` ('' = off) */
  assign(idx: number, ref: string): void;
}

interface LineState { active: boolean; ref?: string; error?: string | null; hint?: string | null; status?: string }

/** The RX-8's state: each line's stream and alias, and what the TAP says. */
export class Rx8 {
  private choice: string[] = Array(RX_LINES).fill('');
  private alias: string[] = Array(RX_LINES).fill('');
  private st: LineState[] = lines.map(() => ({ active: false }));
  private startedAt: number[] = Array(RX_LINES).fill(0);
  private key = '';

  constructor(private el: HTMLElement, private host: Rx8Host) {
    try {
      const c = JSON.parse(localStorage.getItem(CHOICE_KEY) || '[]');
      const a = JSON.parse(localStorage.getItem(ALIAS_KEY) || '[]');
      lines.forEach((n) => { if (typeof c[n] === 'string') this.choice[n] = c[n]; if (typeof a[n] === 'string') this.alias[n] = a[n]; });
    } catch { /* ignore */ }
    el.addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement;
      if (t.dataset?.rx8Pick === undefined) return;
      const n = +t.dataset.rx8Pick;
      if (t.value === '__more') { showMoreStreams(t, this.choice[n], () => { this.key = ''; this.render(); }); return; }
      if (t.value === '__ip' || t.value === '__sdp') {
        // by hand: one line of text (address : port, or an SDP), as the big receivers took it
        const v = prompt(t.value === '__ip' ? 'Address : port (e.g. 239.1.2.3:5004/8ch/L24)' : 'Paste the SDP', '')?.trim();
        if (!v) { t.value = this.choice[n]; return; }
        this.choice[n] = v;
      } else this.choice[n] = t.value;
      this.save();
      this.key = '';
      if (this.choice[n]) this.start(n); else this.stop(n);
      this.render();
      this.host.changed();
    });
    const rename = (e: Event) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-rx8-alias]');
      if (!a) return;
      if (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      const n = +a.dataset.rx8Alias!;
      askAlias(`RX ${n + 1}`, this.alias[n], this.alias, (v) => {
        this.alias[n] = v;
        this.save();
        this.tx(n, !!this.choice[n]);
        this.render();
        this.host.changed();
      });
    };
    // the CH key beside the alias: CH 8 takes this line (the AMS-81), or none
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rx8-ch]');
      if (!b) return;
      const n = +b.dataset.rx8Ch!, ref = this.choice[n];
      if (!ref) return;
      const on = this.host.channels(ref);
      const next = on.includes(7) ? -1 : 7; // CH 8 only: CH 9 (MoIP) left the router (2026-12-08)
      for (const idx of on) this.host.assign(idx, '');
      if (next > 0) this.host.assign(next, ref);
      this.host.changed();
    });
    // a receiver's AMS key: its line on CH 8 (the AMS-81 and its faders), pressed again off; CH 8 takes one stream,
    // so one key lit
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rx8-ams]');
      if (!b) return;
      const ref = this.choice[+b.dataset.rx8Ams!];
      if (!ref) return;
      const on = this.host.channels(ref).includes(7);
      this.host.assign(7, on ? '' : ref);
      this.host.changed();
    });
    el.addEventListener('click', rename);
    el.addEventListener('keydown', rename);
  }

  private save(): void {
    try { localStorage.setItem(CHOICE_KEY, JSON.stringify(this.choice)); localStorage.setItem(ALIAS_KEY, JSON.stringify(this.alias)); } catch { /* ignore */ }
  }

  private post(path: string, body: Record<string, unknown>): Promise<any> {
    return fetch(`${this.host.daemonUrl()}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then((r) => (r.ok ? r.json() : Promise.reject()));
  }

  /** The received name of line `n`'s stream (the announced session, the MXL flow, what was typed). */
  private received(n: number): string {
    const ref = this.choice[n];
    return this.host.all().find((s) => s.id === ref)?.name ?? (ref.startsWith('mxl:') ? ref.slice(4) : ref.startsWith('v=') ? /^s=(.*)$/m.exec(ref)?.[1]?.trim() || 'custom SDP' : ref.split('/')[0]);
  }

  /** Line `n`'s name: its alias, else what it receives. */
  name(n: number): string {
    return this.alias[n] || (this.choice[n] ? this.received(n) : `RX ${n + 1}`);
  }

  /** The alias of the line receiving `ref` (none: '') — the router names that stream by it. */
  aliasOf(ref: string): string {
    const n = lines.find((k) => this.choice[k] && this.choice[k] === ref && this.alias[k]);
    return n === undefined ? '' : this.alias[n];
  }

  /** Line n receives `ref` (a router input picked a stream: the RX-8 line under it takes it). */
  assign(n: number, ref: string): void {
    if (this.choice[n] === ref) return;
    this.choice[n] = ref;
    this.save();
    this.key = '';
    if (ref) this.start(n); else this.stop(n);
    this.render();
    this.host.changed();
  }

  /** Every line: its name and whether it receives (DISCOVERY's RX key). */
  lines(): { n: number; name: string; busy: boolean; ref: string }[] {
    return lines.map((n) => ({ n, name: this.name(n), busy: !!this.choice[n], ref: this.choice[n] }));
  }

  /** The lines with a stream, for the AMS-81s' pickers: [stream ref, name]. */
  picks(): { ref: string; name: string; n: number }[] {
    return lines.filter((n) => this.choice[n]).map((n) => ({ ref: this.choice[n], name: this.name(n), n }));
  }

  /** The fold-down's transmitter: on / off, named by the alias (s=), what it carries in routed_from (i=). */
  private tx(n: number, on: boolean): void {
    const flow = rx8Fold(n);
    const body: Record<string, unknown> = { flow_id: flow, enabled: on, name: on ? this.name(n) : null };
    if (on) body.routed_from = { [flow]: [this.alias[n] ? `${this.alias[n]} (${this.received(n)})` : this.received(n)] };
    this.post('/api/aes67', body).catch(() => {});
  }

  /** Receive, fold (the TAP's AMS-81 of the slot) and transmit the fold-down. */
  private start(n: number): void {
    this.startedAt[n] = Date.now();
    this.st[n] = { active: true, status: 'starting', ref: this.choice[n] };
    this.post('/api/receiver', this.host.body(rx8Slot(n), this.choice[n], this.name(n))).then((d) => this.status(d)).catch(() => {});
    this.tx(n, true);
  }

  private stop(n: number): void {
    this.st[n] = { active: false };
    this.post('/api/receiver', { slot: rx8Slot(n), stop: true }).then((d) => this.status(d)).catch(() => {});
    this.tx(n, false);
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

  /** The pickers' lists (when the streams change) and the aliases (yellow; blank = not named yet). */
  render(): void {
    const all = this.host.all();
    const key = JSON.stringify([all, this.choice]);
    const fresh = key !== this.key;
    this.key = key;
    lines.forEach((n) => {
      const st = this.st[n];
      this.el.querySelectorAll<HTMLSelectElement>(`[data-rx8-pick="${n}"]`).forEach((sel) => {
        if (fresh && document.activeElement !== sel) {
          sel.innerHTML = rxPickerHtml(all, this.host.streams(), this.host.mxl(), this.choice[n], () => '');
          sel.value = this.choice[n];
        }
        sel.title = st.error ? `RX ${n + 1}: ${st.error}` : st.hint ? `RX ${n + 1}: ${st.hint}` : `RX ${n + 1}: the stream it receives`;
      });
      const ams = this.el.querySelector<HTMLButtonElement>(`[data-rx8-ams="${n}"]`);
      if (ams) {
        const lit = !!this.choice[n] && this.host.channels(this.choice[n]).includes(7);
        ams.classList.toggle('on', lit);
        ams.setAttribute('aria-pressed', String(lit));
        ams.disabled = !this.choice[n];
        ams.closest('.wr-rxl')?.classList.toggle('wr-rxl-live', !!this.choice[n] && st.active);
      }
      // a fault: the alias screen blinks the yellow alarm, the message its tooltip (the dot alarm rule)
      const al = this.el.querySelector(`[data-rx8-alias="${n}"]`);
      renderAlias(al, this.alias[n], this.choice[n] ? st.error : null);
      const ch = this.el.querySelector<HTMLButtonElement>(`[data-rx8-ch="${n}"]`);
      if (ch) {
        const on = this.choice[n] ? this.host.channels(this.choice[n]) : [];
        ch.textContent = on.length ? on.map((i) => String(i + 1)).join(' ') : '–';
        ch.classList.toggle('on', on.length > 0);
        ch.disabled = !this.choice[n];
      }
    });
  }
}
