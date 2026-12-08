/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * An output module: two outputs to a module (user, 2026-12-03): the first's VU at the top, the second's at the
 * bottom, their crosspoints side by side (each a key column, staggered 5 px up / 5 px down); a wire runs up to
 * the first and down to the second. The router's grid holds them, one after the other.
 */

import type { RouterChannel } from './types';
import { chinHtml, tapeStore } from '../../src/modules/masking-tape';
import { GRID_COLS, OUTPUTS, OUT_CUE, OUT_POD33_LOW, PAIR_SIDE, SHORT_OUT } from './kit';

/** The module's head (first output `a`): a screw. */
/** (the switchers are the POD02, user, 2026-12-06: "called these switchers POD02 switchers") */
export const outputTop = (a: number): string => `<th colspan="2" class="wr-pair${a >= OUT_CUE ? ' wr-tap-only' : ''}"><div class="dv-m498-top"><span>WBS</span><i class="dv-screw"></i><span>POD02</span></div></th>`;

/** The module's foot (first output `a`): a screw. */
export const outputFoot = (a: number): string => `<td colspan="2" class="wr-out-foot wr-pair${a >= OUT_CUE ? ' wr-tap-only' : ''}"><i class="dv-screw"></i></td>`;

/** Input `idx`'s crosspoints, one per grid column. */
export function crosspointCells(c: RouterChannel, idx: number): string {
  return GRID_COLS.map((col) => [OUTPUTS[col], col] as const).map(([o, col]) => `
      <td class="wr-td-crosspoint wr-p${PAIR_SIDE(col)}${col >= OUT_CUE ? ' wr-tap-only' : ''}">
        <button type="button" class="wr-matrix-btn" data-row="${idx}" data-col="${col}" title="${c.name} → ${o.name}" aria-label="${c.name} to ${o.name}">
          <span class="wr-matrix-led"></span>
        </button>
      </td>`).join('');
}

/** An output's name, beside its meter's tag (the 400 Hz one switches 400 / 100 Hz, an MXL one opens its flow). */
export function outName(idx: number, pod33LowHz: 400 | 100): string {
  const c = OUTPUTS[idx];
  return idx === OUT_POD33_LOW
    ? `<button type="button" class="wr-strip-name wr-btn-hz" data-low-hz="1" id="wrLowHz" title="Switch POD-33 400 Hz / 100 Hz">${pod33LowHz} Hz</button>`
    : c.pill === 'mxl'
      ? `<button type="button" class="wr-strip-name wr-btn-open-flow" data-open-flow="${idx}" title="Open the ${c.name} MXL transmitter">${SHORT_OUT[idx]}</button>`
      : `<span class="wr-strip-name">${SHORT_OUT[idx]}</span>`;
}

/** The tapes on the output meters' black (user, 2026-12-08: "ditto this... masking tape"): a click on the black puts one on. */
export const outTapes = tapeStore('xtm.router');

/** A module's meter: each output's square VU with its tag and name on the case's black. */
export function outputCell(c: RouterChannel, idx: number, cell: 'th' | 'td', pod33LowHz: 400 | 100, meter: (overlay: string) => string): string {
  const tag = c.pill === 'mxl'
    ? `<button type="button" class="wr-strip-tag wr-pill-mxl wr-btn-open-flow" data-open-flow="${idx}" title="Open the ${c.name} MXL transmitter">${c.tag}</button>`
    : `<span class="wr-strip-tag wr-pill-${c.pill}">${c.tag}</span>`;
  return `
    <${cell} colspan="2" class="wr-grid-out-head wr-grid-out wr-pair${idx >= OUT_CUE ? ' wr-tap-only' : ''}"${cell === 'th' ? ' scope="colgroup"' : ''}>
      <div class="wr-strip wr-out-strip" id="wrOutStrip${idx}" title="${c.name} — ${c.sub}">
        <!-- the meter's label and its output's name on the black of its case (user, 2026-12-07: "put the DOTS over top of the black") -->
        ${meter(`<div class="wr-strip-top wr-out-tagrow">${tag}${outName(idx, pod33LowHz)}${chinHtml(outTapes, `out${idx}`)}</div>`)}
        ${c.pill === 'mxl' ? `<div class="wr-chbars" data-outch="${idx}" hidden title="Every channel it sends, shown when it has more than two"></div>` : ''}
      </div>
    </${cell}>`;
}
