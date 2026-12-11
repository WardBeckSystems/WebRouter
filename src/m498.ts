/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The router's INPUTS (was the M498; user, 2026-12-08: "call this meter MP8", "the M498 should be a RX8"), two modules:
 * the RX-8 (screens) and the MP8 (meters) (user, 2026-12-04: "the M498 should be two modules... meters evenly spaced … then
 * DOT matrix two line to describe each source"): a two-line red dot-matrix screen per input, then its meters,
 * one VU a row. The router's grid puts each input's two cells at the head of its row of crosspoints.
 */

import type { RouterChannel } from './types';
import { FAN_COLS, IN_COLOURS, IN_SOUNDCARD, INPUTS, isRxRow } from './kit';
import { setDotName } from '../../src/views/xtm/lib/dot-name';
import { aliasHtml } from './rx8';

/** The heads (user, 2026-12-08: "call this meter MP8", "the M498 should be a RX8 … it's an 8 channel"): the screens
 *  module an RX-8 (eight inputs, picked and named as the receivers' RX-8), the meters module the MP8. */
export const M498_TOP = `<th class="wr-grid-inn"><div class="dv-m498-top"><span>WBS</span><i class="dv-screw"></i><span>RX-8</span></div></th>
                <th class="wr-grid-inm"><div class="dv-m498-top"><span>WBS</span><i class="dv-screw"></i><span>MP8</span></div></th>`;

/** The MP8's foot: INPUTS and the screws. */
export const M498_FOOT = `<td class="wr-grid-inn"><div class="wr-pair-names">INPUTS</div><i class="dv-screw"></i></td><td class="wr-grid-inm"><i class="dv-screw"></i></td>`;

/**
 * Input `idx`'s two cells: its screen and its meter (`meter`, the VU's markup, given what goes on its bezel: the
 * yellow alias, user 2026-12-08: "the Dot Matrix that is yellow should be on top of the meter bezel"). The screen is an input selector, as
 * the RX-8's lines (user, 2026-12-06: "these shall now become input selector" … "just like the receivers"): the red
 * picker (what feeds the input: the sound card, the tab shared, the tone, the pattern, the stream) and under it the
 * yellow alias, 8 characters on the dot keyboard, the input's name everywhere (router, M475A keys, transmitters,
 * the meter's INPUT captions). The tag and name stay in the markup, hidden, for the code that writes them.
 */
export function m498Cells(c: RouterChannel, idx: number, _art: boolean, meter: (tag: string) => string): string {
  const who = `${c.tag} ${c.name}`;
  const pick = isRxRow(idx)
    ? `<select class="wr-in-pick" data-rx-pick="${idx}" data-in-pick="${idx}" aria-label="${who}: the stream it receives"><option value="">${c.name}</option></select>`
    : idx === IN_SOUNDCARD
      ? `<select class="wr-in-pick" data-sc-pick data-in-pick="${idx}" aria-label="${who}: the device"><option value="">Default input</option></select>`
      : `<select class="wr-in-pick" data-in-pick="${idx}" aria-label="${who}: what feeds it"><option value="">${c.name}</option></select>`;
  return `<th class="wr-grid-inn wr-grid-two" scope="row">
        <div class="wr-strip wr-in-strip wr-in-sel" id="wrInStrip${idx}" data-in-idx="${idx}" style="--in-c:${IN_COLOURS[idx] ?? '#888'}" title="${c.name} — ${c.sub}\nAlways listening: its meter shows the source. Click to play it.">
          <div class="wr-strip-top" hidden>
            <span class="wr-strip-tag wr-pill-${c.pill}" style="background-color:${IN_COLOURS[idx] ?? ''}">${c.tag}</span>
            <span class="wr-strip-name" id="wrInName${idx}">${c.name}</span>
          </div>
          ${pick}
          <div class="wr-chbars" data-chbars="${idx}" hidden title="${isRxRow(idx) ? "Every channel received (the VU shows the AMS-81's fold, what routes)" : 'Every channel of this input (shown when it has more than two)'}"></div>
        </div>
      </th>
      <td class="wr-grid-inm wr-grid-two"><div class="wr-in-meter" id="wrInMeter${idx}" data-in-idx="${idx}" title="${c.name}: its meter. Click to play it.">${meter('')}</div></td>`;
}

/** Put `text` on input `row`'s second line (a soundcard's picker stays over it, invisible, to choose the device). */
export function setWhat(container: HTMLElement, row: number, text: string): void {
  const el = container.querySelector<HTMLElement>('#wrInWhat' + row);
  if (!el) return;
  let scr = el.querySelector<HTMLElement>(':scope > .wr-what-dm');
  if (!scr) { scr = document.createElement('span'); scr.className = 'wr-what-dm'; el.prepend(scr); }
  setDotName(scr, text, FAN_COLS);
}

/**
 * The MP8's screens and meters fanned out (user, 2026-12-05: "the text here can fan out and have a line fanning to the
 * vu meter"; 2026-12-08: "the inputs and meters spaced out", "larger meters"): each input's screen and its VU side by
 * side, spread evenly down the whole module, from under its head to above its foot; each VU as tall as the spacing
 * allows (--wr-fan-h). The VU's wire then curves back to its own row of crosspoints (drawPartWires). Returns the
 * screen → VU lines.
 */
export function fanScreens(container: HTMLElement, rel: (r: DOMRect) => { l: number; r: number; t: number; b: number }, isLive: (row: number) => boolean): string[] {
  const top = container.querySelector('.wr-mod-top');
  const foot = container.querySelector('tfoot');
  if (!top || !foot) return [];
  const rows = INPUTS.map((_, r) => r).filter((r) => (container.querySelector(`#wrInStrip${r}`)?.closest('tr') as HTMLElement | null)?.offsetHeight);
  // the last VU down to the MP8's foot screw (user, 2026-12-09: "move them all down so the bottom meter kisses the screw")
  const screw = foot.querySelector('.wr-grid-inm .dv-screw');
  const a = rel(top.getBoundingClientRect()).b + 2, b = screw ? rel(screw.getBoundingClientRect()).t - 1 : rel(foot.getBoundingClientRect()).t - 2;
  const n = Math.max(1, rows.length);
  // the VUs as big as the module allows (user, 2026-12-08: "larger and overlapping … as close to the screw as
  // needed"): first under the head's screw, last over the foot's, in a zigzag (left, right, left …) so each overlaps
  // its neighbours top to bottom, side by side (no face hides another); in each side by OVER of their height
  // no name box on the VU (user, 2026-12-09: "delete the overly on the meter"): meter('') above
  // one straight column, none overlapping (user, 2026-12-09: "make this a single row"; was a zigzag)
  const firstCell = container.querySelector<HTMLElement>(`#wrInMeter${rows[0]}`)?.closest('td') as HTMLElement | null;
  // as wide as the MP8 module allows (user, 2026-12-09: "bigger meters"), not its narrower cell: the VU centred on the
  // cell, spilling past it (web-router.css)
  const wide = (firstCell ? firstCell.clientWidth : 175) - 4;
  // the short VU (4:3, cropped: user, 2026-12-09 "can we crop these an redice the padding"): as tall as the spacing
  const h = Math.max(24, Math.min(150, wide * 0.7, (b - a) / n - 2));
  const step = n > 1 ? (b - a - h) / (n - 1) : 0;
  const swing = 0;
  if (container.style.getPropertyValue('--wr-fan-h') !== `${h.toFixed(0)}px`) container.style.setProperty('--wr-fan-h', `${h.toFixed(0)}px`);
  // three passes, not a forced layout per row and per write (XTM#67, a trace 2026-12-11: ~0.7 s a router redraw):
  // 1. read: each row's header cell and its meter's cell (neither moves: only what is inside them is translated)
  const at = rows.map((r) => {
    const strip = container.querySelector<HTMLElement>(`#wrInStrip${r}`)!;
    const meter = container.querySelector<HTMLElement>(`#wrInMeter${r}`);
    const mc = meter?.closest('td');
    return { r, strip, meter, cell: rel(strip.closest('th')!.getBoundingClientRect()), mcell: meter && mc ? rel(mc.getBoundingClientRect()) : null, want: 0 };
  });
  // 2. write: each screen and its VU to its place
  // room to spare (a few inputs, the VU at its biggest): each beside its own row of crosspoints, not spread to the
  // head and the foot (user, 2026-12-09: "when it's just the two of them the top meter does not need to be spaced up there")
  const spare = (b - a) / n - 2 > h;
  at.forEach((x, i) => {
    const { cell, mcell } = x;
    x.want = spare ? Math.max(a + h / 2, Math.min(b - h / 2, (cell.t + cell.b) / 2)) : a + h / 2 + i * step;
    x.strip.style.transform = `translateY(${(x.want - (cell.t + cell.b) / 2).toFixed(1)}px)`;
    if (x.meter && mcell) {
      x.meter.style.transform = `translate(${(i % 2 ? swing : -swing).toFixed(1)}px, ${(x.want - (mcell.t + mcell.b) / 2).toFixed(1)}px)`;
      // the upper over the lower: its bezel (the yellow alias) on top
      x.meter.style.zIndex = String(3 + n - i);
    }
  });
  // 3. read: where each screen and VU face now stand, and the line between them
  const lines: string[] = [];
  for (const { r, strip, want } of at) {
    const m = meterFace(container, r, rel);
    if (!m) continue;
    const s = rel(strip.getBoundingClientRect());
    const x0 = s.r, y0 = want, x1 = m.l - 2, y1 = (m.t + m.b) / 2, mx = (x0 + x1) / 2;
    lines.push(`<path class="wr-fan${isLive(r) ? ' live' : ''}" style="stroke:${IN_COLOURS[r] ?? '#888'}" d="M${x0.toFixed(1)},${y0.toFixed(1)}C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}"/>`);
  }
  return lines;
}

/** Input `r`'s VU face (the drawn meter, not the box it is centred in: its SVG spans the box at its viewBox's shape). */
export function meterFace(container: HTMLElement, r: number, rel: (r: DOMRect) => { l: number; r: number; t: number; b: number }) {
  const svg = [...container.querySelectorAll<SVGSVGElement>(`#wrInMeter${r} svg`)].find((e) => e.getBoundingClientRect().width > 4);
  if (!svg) return null;
  const box = svg.getBoundingClientRect(), vb = svg.viewBox?.baseVal;
  const fw = vb?.width && vb.height ? Math.min(box.width, (box.height * vb.width) / vb.height) : box.width;
  return rel(new DOMRect(box.left + (box.width - fw) / 2, box.top, fw, box.height));
}
