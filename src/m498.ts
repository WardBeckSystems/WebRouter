/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * M498 INPUTS, two modules (user, 2026-12-04: "the M498 should be two modules... meters evenly spaced … then
 * DOT matrix two line to describe each source"): a two-line red dot-matrix screen per input, then its meters,
 * one VU a row. The router's grid puts each input's two cells at the head of its row of crosspoints.
 */

import type { RouterChannel } from './types';
import { FAN_COLS, IN_COLOURS, IN_SOUNDCARD, INPUTS, isRxRow } from './kit';
import { setDotName } from '../../src/views/xtm/lib/dot-name';
import { aliasHtml } from './rx8';

/** The M498's head: WBS · screw · M498 over the screens, a screw over the meters. */
export const M498_TOP = `<th class="wr-grid-inn"><div class="dv-m498-top"><span>WBS</span><i class="dv-screw"></i><span>M498</span></div></th>
                <th class="wr-grid-inm"><i class="dv-screw"></i></th>`;

/** The M498's foot: INPUTS and the screws. */
export const M498_FOOT = `<td class="wr-grid-inn"><div class="wr-pair-names">INPUTS</div><i class="dv-screw"></i></td><td class="wr-grid-inm"><i class="dv-screw"></i></td>`;

/**
 * Input `idx`'s two cells: its screen and its meter (`meter`, the VU's markup). The screen is an input selector, as
 * the RX-8's lines (user, 2026-12-06: "these shall now become input selector" … "just like the receivers"): the red
 * picker (what feeds the input: the sound card, the tab shared, the tone, the pattern, the stream) and under it the
 * yellow alias, 8 characters on the dot keyboard, the input's name everywhere (router, M475A keys, transmitters,
 * the meter's INPUT captions). The tag and name stay in the markup, hidden, for the code that writes them.
 */
export function m498Cells(c: RouterChannel, idx: number, _art: boolean, meter: string): string {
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
          ${aliasHtml('data-in-alias', idx, who)}
          <div class="wr-chbars" data-chbars="${idx}" hidden title="${isRxRow(idx) ? "Every channel received (the VU shows the AMS-81's fold, what routes)" : 'Every channel of this input (shown when it has more than two)'}"></div>
        </div>
      </th>
      <td class="wr-grid-inm wr-grid-two"><div class="wr-in-meter" id="wrInMeter${idx}" data-in-idx="${idx}" title="${c.name}: its meter. Click to play it.">${meter}</div></td>`;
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
 * The M498's screens fanned out (user, 2026-12-05: "the text here can fan out and have a line fanning to the vu
 * meter"): the input screens spread evenly down the whole screens module, from under its head to above its foot,
 * each a line from its right edge to its own VU, which stays on its row of crosspoints. Returns the lines.
 */
export function fanScreens(container: HTMLElement, rel: (r: DOMRect) => { l: number; r: number; t: number; b: number }, isLive: (row: number) => boolean): string[] {
  // between the head and the foot (the output meters' rows too, wherever a part has them)
  const top = container.querySelector('thead');
  const foot = container.querySelector('tfoot');
  if (!top || !foot) return [];
  const rows = INPUTS.map((_, r) => r).filter((r) => (container.querySelector(`#wrInStrip${r}`)?.closest('tr') as HTMLElement | null)?.offsetHeight);
  const a = rel(top.getBoundingClientRect()).b + 4, b = rel(foot.getBoundingClientRect()).t - 4;
  const pitch = (b - a) / Math.max(1, rows.length);
  const lines: string[] = [];
  rows.forEach((r, i) => {
    const strip = container.querySelector<HTMLElement>(`#wrInStrip${r}`)!;
    const cell = rel(strip.closest('th')!.getBoundingClientRect());
    const want = a + (i + 0.5) * pitch;
    strip.style.transform = `translateY(${(want - (cell.t + cell.b) / 2).toFixed(1)}px)`;
    // the VU's own face: the drawn meter, not the cell it is centred in
    // (its SVG spans the cell; the face is centred in it at its viewBox's shape)
    const svg = [...container.querySelectorAll<SVGSVGElement>(`#wrInMeter${r} svg`)].find((e) => e.getBoundingClientRect().width > 4);
    if (!svg) return;
    const box = svg.getBoundingClientRect(), vb = svg.viewBox?.baseVal;
    const fw = vb?.width && vb.height ? Math.min(box.width, (box.height * vb.width) / vb.height) : box.width;
    const s = rel(strip.getBoundingClientRect()), m = rel(new DOMRect(box.left + (box.width - fw) / 2, box.top, fw, box.height));
    const x0 = s.r, y0 = want, x1 = m.l - 2, y1 = (m.t + m.b) / 2, mx = (x0 + x1) / 2;
    lines.push(`<path class="wr-fan${isLive(r) ? ' live' : ''}" d="M${x0.toFixed(1)},${y0.toFixed(1)}C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}"/>`);
  });
  return lines;
}
