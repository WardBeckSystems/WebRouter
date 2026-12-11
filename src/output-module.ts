/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * An output module (POD02): one output, its VU at the top and under it a key per input, one lit (user, 2026-12-08:
 * "each module chooses one of those 8"); a wire runs from the input up to the meter. Eight to a rack.
 */

import type { RouterChannel } from './types';
import { chinHtml, tapeStore } from '../../src/modules/masking-tape';
import { GRID_COLS, IN_COLOURS, OUTPUTS, OUT_CUE, OUT_POD33_LOW, SHORT_OUT } from './kit';

/** The module's head (first output `a`): a screw. */
/** (the switchers are the POD02, user, 2026-12-06: "called these switchers POD02 switchers") */
export const outputTop = (a: number): string => `<th class="wr-pair${a >= OUT_CUE ? ' wr-tap-only' : ''}"><div class="dv-m498-top"><span>WBS</span><i class="dv-screw"></i><span>POD02</span></div></th>`;

/** The module's foot (first output `a`): its OFF key, then a screw. */
export const outputFoot = (a: number, pod33LowHz: 400 | 100 = 400): string => `<td class="wr-out-foot wr-pair${a >= OUT_CUE ? ' wr-tap-only' : ''}">${offKey(a)}${outputTagRow(OUTPUTS[a], a, pod33LowHz)}<i class="dv-screw"></i></td>`;

/**
 * The output's OFF (product review S10, XTM#51): a lit crosspoint pressed again does nothing, so emptying an output is
 * this key, under the last crosspoint. Never lit (if it glows it goes); disabled while the output is already empty.
 */
export const offKey = (a: number): string =>
  `<button type="button" class="wr-matrix-btn wr-off-btn" data-off-col="${a}" disabled title="${OUTPUTS[a].name}: OFF (Ctrl+Z: the last route back)" aria-label="${OUTPUTS[a].name} off">OFF</button>`;

/**
 * An output's tag (MTR 1 … / RTR 1 …) and its name: at the module's foot (its tape is on the VU's black), between the last key and the
 * screw (user, 2026-12-08: "the MTR and RTR can be between the last button and the bottom screw"; was on the VU's black).
 */
export function outputTagRow(c: RouterChannel, idx: number, pod33LowHz: 400 | 100): string {
  const tag = c.pill === 'mxl'
    ? `<button type="button" class="wr-strip-tag wr-pill-mxl wr-btn-open-flow" data-open-flow="${idx}" title="Open the ${c.name} MXL transmitter">${c.tag}</button>`
    : `<span class="wr-strip-tag wr-pill-${c.pill}">${c.tag}</span>`;
  return `<div class="wr-out-footbar"><div class="wr-strip-top wr-out-tagrow">${tag}${outName(idx, pod33LowHz)}</div></div>`;
}

/** Input `idx`'s crosspoints, one per column of `cols` (a rack's eight), lit in the input's colour. */
export function crosspointCells(c: RouterChannel, idx: number, cols: number[] = GRID_COLS): string {
  return cols.map((col) => [OUTPUTS[col], col] as const).map(([o, col]) => `
      <td class="wr-td-crosspoint wr-p1${col >= OUT_CUE ? ' wr-tap-only' : ''}">
        <button type="button" class="wr-matrix-btn" data-row="${idx}" data-col="${col}" style="--in-c:${IN_COLOURS[idx] ?? '#888'}" title="${c.name} → ${o.name} (Ctrl+Z: the last route back)" aria-label="${c.name} to ${o.name}" aria-pressed="false">
          <span class="wr-matrix-led"></span>
        </button>
        <!-- FALL BACK WHEN SILENT, light grey to the right of the crosspoint (user, 2026-12-09: "a second row called
             fall back when silent", "to the right of the main button", "should be light grey") -->
        <button type="button" class="wr-fb-btn" data-fb-row="${idx}" data-fb-col="${col}" title="${c.name}: ${o.name}'s FALL BACK WHEN SILENT (its input quiet 3 s → this one, back when it returns)" aria-label="${c.name} as ${o.name}'s fall back when silent" aria-pressed="false"><span class="wr-matrix-led"></span></button>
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
export function outputCell(c: RouterChannel, idx: number, cell: 'th' | 'td', _pod33LowHz: 400 | 100, meter: (overlay: string) => string): string {
  return `
    <${cell} class="wr-grid-out-head wr-grid-out wr-pair${idx >= OUT_CUE ? ' wr-tap-only' : ''}"${cell === 'th' ? ' scope="colgroup"' : ''}>
      <div class="wr-strip wr-out-strip" id="wrOutStrip${idx}" title="${c.name} — ${c.sub}">
        <!-- its tag and name are at the module's foot (outputTagRow) -->
        <!-- its masking tape on the VU's black (user, 2026-12-09: "then masking tape on the VU") -->
        <!-- the tape starts with its tag written on (MTR 1 = the meter's INPUT 1, RTR 5 = router out 5; product audit
             2026-12-10: unnamed outputs had to be hovered); what a hand writes replaces it, written empty it comes back -->
        ${meter(chinHtml(outTapes, `out${idx}`, c.tag, '', true))}
        ${c.pill === 'mxl' ? `<div class="wr-chbars" data-outch="${idx}" hidden title="Every channel it sends, shown when it has more than two"></div>` : ''}
      </div>
    </${cell}>`;
}
