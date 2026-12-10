/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (1@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * A receiver (CH 8 Network) in the receivers tab: its module, the AMS-81 presets on top, its
 * eye, then (stuck to the foot) its name, the picker of the RX-8's lines (by their aliases; the RX-8, rx8.ts, picks
 * the streams) and what the TAP says, then the AMS-81 pair keys. The router keeps what each one listens to and calls these.
 */

import { INPUTS, RECEIVERS } from './kit';
import { AMS_PAIRS, AMS_PRESETS } from './ams81';

/** A stream the TAP heard announced (SAP), as offered in a receiver's picker. */
/** A stream a receiver can listen to: an announced AES67 session (id = session name, addr = multicast)
 *  or an MXL audio flow from any domain (id = `mxl:<flow_id>`, addr = the domain, age / active from the TAP). */
export interface RxStream { id: string; name: string; addr: string; mxl?: boolean; age?: string; idle?: boolean }

/** A writer's age, compactly: 45s · 29m · 12h · 3d. */
export const shortAge = (sec: number): string =>
  sec < 60 ? `${Math.floor(sec)}s` : sec < 3600 ? `${Math.floor(sec / 60)}m` : sec < 86400 ? `${Math.floor(sec / 3600)}h` : `${Math.floor(sec / 86400)}d`;

/** Receiver row `idx`'s module (`eye`: a radar screen the host draws the ring on). */
export function rxModule(idx: number, eye: boolean): string {
  const c = INPUTS[idx];
  return `<div class="wr-rx-top"><div class="wr-rx-left wbs-mod">
        <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span></span></div>
        <div class="wr-ams-btns wr-ams-top" role="group" aria-label="${c.name} AMS-81 presets">${[...AMS_PRESETS, 'LoRo'].map((v) => `<button type="button" class="wr-ams-btn${v === 'LoRo' ? '' : ' wr-ams-preset'}" data-ams-sel="${v}" aria-pressed="false"${v === 'LoRo' ? '' : ` title="Preset ${v}: tap to recall, hold to store the stream, faders, CH ONs and pans"`}><span>${v === 'LoRo' ? 'Lo/Ro' : v}</span></button>`).join('')}</div>
        ${eye ? `<span class="wr-rx-screen"><canvas class="wr-rx-eye wbs-radar" width="180" height="180" data-rx-eye="${RECEIVERS[idx].rx}" aria-label="${c.name} ring"></canvas></span>` : ''}
        <!-- the text sticks to the foot, over the pair keys, the scope under the preset keys (user, 2026-12-06: "the text can be sticky south") -->
        <div class="wr-rx-body">
          <div class="wr-rx-name"><span class="wr-strip-tag wr-pill-${c.pill}">${c.tag}</span> ${c.name}</div>
          <!-- the picker lists the RX-8's eight lines by their aliases (user, 2026-12-06: "r8 is just selectors and renamers") -->
          <select class="wr-rx-pick" data-rx-pick="${idx}" aria-label="${c.name}: which RX-8 receiver"><option value="">—</option></select>
          <div class="wr-rx-addr" data-rx-addr="${idx}"></div>
          <div class="wr-strip-info wr-rx-info" data-rx-info="${idx}"></div>
        </div>
        <!-- the AMS-81 pair keys, one row under the eye (user, 2026-12-03), not at the foot of each pair -->
        <div class="wr-ams-btns wr-ams-top wr-ams-pairkeys" role="group" aria-label="${c.name} AMS-81 pairs">${AMS_PAIRS.map((v) => `<button type="button" class="wr-ams-btn" data-ams-sel="${v}" aria-pressed="false"><span>${v}</span></button>`).join('')}</div>
        </div></div>`;
}

/** The receivers' stream pickers and hand-entered streams in the receivers tab `el`. */
export function wireReceivers(el: HTMLElement, host: { setReceiver(idx: number, streamId: string): void; relist(): void; current(idx: number): string }): void {
  el.addEventListener('change', (e) => {
    const t = e.target as HTMLSelectElement;
    if (t.dataset?.rxPick === undefined) return;
    const idx = +t.dataset.rxPick;
    if (t.value === '__more') { showMoreStreams(t, host.current(idx), () => host.relist()); return; }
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
    host.setReceiver(idx, t.value);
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
    host.relist();
    host.setReceiver(idx, ref);
  });
  el.addEventListener('input', (e) => (e.target as HTMLInputElement).setCustomValidity?.(''));
}

/** The MXL flows behind "More…" (product audit 2026-12-10: about 170 flows, some days old, buried the four AES67
 *  sessions): listed in every picker once asked for, until the page reloads. */
let mxlShown = false;
export const mxlListed = (): boolean => mxlShown;

/** "More…" picked on `sel`: every picker lists the MXL flows from now on (`redraw` fills them), `sel` back on `back`
 *  and opened again where the browser allows it. */
export function showMoreStreams(sel: HTMLSelectElement, back: string, redraw: () => void): void {
  mxlShown = true;
  sel.blur();
  redraw();
  sel.value = back;
  sel.focus();
  try { (sel as HTMLSelectElement & { showPicker?: () => void }).showPicker?.(); } catch { /* no gesture left: the next click opens it */ }
}

/** A receiver's picker: the announced AES67 / SAP streams first, under their heading; the MXL flows by domain behind
 *  "More…"; the current one if not heard; by hand. */
export function rxPickerHtml(all: RxStream[], streams: RxStream[], mxl: RxStream[], cur: string, marks: (id: string) => string): string {
  const curS = all.find((s) => s.id === cur);
  const known = !!curS;
  const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const opt = (s: RxStream) => {
    const m = marks(s.id);
    const cls = [s.idle ? 'wr-rx-idle' : '', m.includes('METER') ? 'wr-rx-meter' : m ? 'wr-rx-routed' : ''].filter(Boolean).join(' ');
    const tip = s.mxl ? `${s.id.slice(4)} · ${s.addr}${s.age ? ` · writing ${s.age}` : ''}${s.idle ? ' · writer stopped' : ''}` : s.addr;
    return `<option value="${esc(s.id)}"${cls ? ` class="${cls}"` : ''} title="${esc(tip)}">${esc([s.name, s.age, m].filter(Boolean).join(' · '))}</option>`;
  };
  const mxlDomains = [...new Set(mxl.map((s) => s.addr))];
  const custom = (r: string) => (r.startsWith('mxl:') ? `${r.slice(4)} (no MXL writer)` : r.startsWith('v=') ? `Custom SDP (${/^s=(.*)$/m.exec(r)?.[1]?.trim() || 'pasted'})` : /^\d+\.\d+\.\d+\.\d+:\d+/.test(r) ? r.replace(/\//g, ' · ') : `${r} (not heard)`);
  return `<option value="">${all.length ? 'Choose a stream…' : 'No streams announced'}</option>`
    + (cur && !known ? `<option value="${esc(cur)}">${esc(custom(cur))}</option>` : '')
    + (curS?.mxl && !mxlShown ? opt(curS) : '')
    + (streams.length ? `<optgroup label="AES67 / SAP">${streams.map((s) => opt(s)).join('')}</optgroup>` : '')
    + (mxlShown ? mxlDomains.map((dm) => `<optgroup label="MXL · ${esc(dm)}">${mxl.filter((s) => s.addr === dm).map((s) => opt(s)).join('')}</optgroup>`).join('')
      : mxl.length ? `<option value="__more">More: ${mxl.length} MXL flows…</option>` : '')
    + `<option value="__ip">Address : port…</option><option value="__sdp">Paste an SDP…</option>`;
}
