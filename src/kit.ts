/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * The router's shared parts: its inputs and outputs, the receivers, the column and row numbers the modules
 * (M498, the output modules, the receivers and their AMS-81s) agree on.
 */

import type { RouterChannel } from './types';

export const INPUTS: RouterChannel[] = [
  { tag: 'CH 1', name: 'Soundcard In', sub: 'Mic / Line In', pill: 'mic' },
  { tag: 'CH 2', name: 'Browser Tab', sub: 'Shared tab audio (getDisplayMedia)', pill: 'sys' },
  // POD-33: one unit, its four rear AES outputs (one ENGAGE powers all four)
  { tag: 'CH 3', name: 'POD-33 REF 1', sub: 'POD-33 reference tone 1 (align to a loudness standard)', pill: 'pod' },
  { tag: 'CH 4', name: 'POD-33 REF 2', sub: 'POD-33 reference tone 2 (align to a loudness standard)', pill: 'pod' },
  { tag: 'CH 5', name: 'POD-33 REF 3', sub: 'POD-33 reference tone 3 (align to a loudness standard)', pill: 'pod' },
  { tag: 'CH 6', name: 'POD-33 REF 4', sub: 'POD-33 reference tone 4 (align to a loudness standard)', pill: 'pod' },
  { tag: 'CH 7', name: 'Bit Buddy', sub: 'ABS-1 Bit Spitter', pill: 'abb' },
  // Dedicated receivers: the TAP joins the stream (RTP from its SAP SDP) into its own MXL ring
  { tag: 'CH 8', name: 'Network', sub: 'AES67 / RAVENNA / SAP stream received by the TAP, folded to stereo by its AMS-81 (MXL flow wbs-network-ams81)', pill: 'net' },
  { tag: 'CH 9', name: 'MoIP', sub: 'MoIP stream received by the TAP, folded to stereo by its AMS-81 (MXL flow wbs-moip-ams81)', pill: 'moip' },
];

/** Receiver rows: TAP receiver slot, the flow played and metered (its AMS-81 stereo fold-down)
 *  and the full multichannel flow it receives (the Receivers tab's ring eye). */
export const RECEIVERS: Record<number, { slot: 'network' | 'moip'; flow: string; rx: string }> = {
  7: { slot: 'network', flow: 'wbs-network-ams81', rx: 'wbs-network-rx' },
  8: { slot: 'moip', flow: 'wbs-moip-ams81', rx: 'wbs-moip-rx' },
};
export const isRxRow = (i: number) => RECEIVERS[i] !== undefined;

/**
 * Destinations, by what they really are: the meter's four INPUT buttons (MTR), the sound card
 * outputs (HW), and MXL flows written to /dev/shm (MXL: to disk, not an output).
 */
export const OUTPUTS: RouterChannel[] = [
  // The meter's four INPUT buttons: one source each
  { tag: 'MTR 1', name: 'Meter Input 1', sub: 'XTM-4 INPUT 1 button', pill: 'mtr' },
  { tag: 'MTR 2', name: 'Meter Input 2', sub: 'XTM-4 INPUT 2 button', pill: 'mtr' },
  { tag: 'MTR 3', name: 'Meter Input 3', sub: 'XTM-4 INPUT 3 button', pill: 'mtr' },
  { tag: 'MTR 4', name: 'Meter Input 4', sub: 'XTM-4 INPUT 4 button', pill: 'mtr' },
  { tag: 'HW 1', name: 'Monitor 1 / Speakers', sub: 'Sound card out (ALSA)', pill: 'hw' },
  { tag: 'HW 2', name: 'Studio Cue / HP', sub: 'Sound card out (control room listen)', pill: 'hw' },
  // The four Transmitters
  { tag: 'MXL67-1', name: 'Repeater', sub: 'MXL flow wbs-flow-master-stereo, 5.1 (the routed mix, L R C LFE Ls Rs) → /dev/shm/mxl', pill: 'mxl' },
  { tag: 'MXL67-2', name: 'POD-33 1 kHz', sub: 'MXL flow POD-33-1kHz-Reference, 5.1 (the line-up on all six) → /dev/shm/mxl', pill: 'mxl' },
  { tag: 'MXL67-3', name: 'POD-33 400 / 100 Hz', sub: 'MXL flow wbs-flow-ref-tone-low, 5.1, 400 or 100 Hz on all six (click the name to switch) → /dev/shm/mxl', pill: 'mxl' },
  { tag: 'MXL67-4', name: 'Bit Spitter', sub: 'MXL flow wbs-flow-bit-spitter, 5.1 (all six) → /dev/shm/mxl', pill: 'mxl' },
  // Loop outs: the receivers' stereo fold-downs sent on again
  { tag: 'MXL67-5', name: 'Network loop out', sub: 'MXL flow wbs-network-ams81 (CH 8 Network, its AMS-81: the mix on L / R, Lo/Ro passes 5.1) → AES67', pill: 'mxl' },
  { tag: 'MXL67-6', name: 'MoIP loop out', sub: 'MXL flow wbs-moip-ams81 (CH 9 MoIP, its AMS-81: the mix on L / R, Lo/Ro passes 5.1) → AES67', pill: 'mxl' },
  // The router's own outputs (user, 2026-12-06: "more outputs"): the TAP's apps/router, each its MXL flow and AES67
  // transmitter, the input patched in at its own sample index (0 samples late: "as close to 0 latency … the in to the out")
  ...Array.from({ length: 10 }, (_, i): RouterChannel => ({
    tag: `RTR ${i + 1}`, name: `Router Out ${i + 1}`, pill: 'mxl',
    sub: `MXL flow wbs-router-out-${i + 1}: the input routed to it, sample for sample at its own timestamp (0 latency) → AES67 .${191 + i}`,
  })),
];
/** The first of the router's own outputs (RTR 1 … RTR 10, the TAP's /api/router) */
export const OUT_ROUTER = 12;
export const ROUTER_OUTS = 10;
export const isRouterCol = (c: number) => c >= OUT_ROUTER && c < OUT_ROUTER + ROUTER_OUTS;
/** The MXL flow an input row is in the TAP (what a router output takes); null: the browser's own (the tab) */
export const ROW_FLOW = (row: number): string | null =>
  row === 0 ? 'wbs-flow-master-stereo' : row === 1 ? null : row <= 5 ? 'wbs-flow-ref-tone' : row === 6 ? 'wbs-flow-bit-spitter'
    : row === 7 ? 'wbs-network-ams81' : row === 8 ? 'wbs-moip-ams81' : null;

export const SHORT_OUT = ['Input 1', 'Input 2', 'Input 3', 'Input 4', 'Speakers', 'Cue/HP', 'Repeater', '1 kHz', '400 Hz', 'Bit Spitter', 'Network out', 'MoIP out',
  ...Array.from({ length: 10 }, (_, i) => `Out ${i + 1}`)];

/** The MXL flow each transmitter column writes (MXL 3 follows its 400 / 100 Hz switch). */
/** Each transmitter column's MXL flow (exported: other racks offer the router's outputs by these names). */
export const MXL_FLOW: Record<number, string> = {
  6: 'wbs-flow-master-stereo',
  7: 'wbs-flow-ref-tone',
  8: 'wbs-flow-ref-tone-low', // 400 or 100 Hz (its switch)
  9: 'wbs-flow-bit-spitter',
  10: 'wbs-network-ams81',
  11: 'wbs-moip-ams81',
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [12 + i, `wbs-router-out-${i + 1}`])),
};

/** Column indices with special meaning. */
export const METERS = 4; // columns 0-3: Meter Input 1-4
/** A name's screen: 16 characters (a longer one scrolls when its strip is selected); a channel's, 6. */
export const NAME_COLS = 16;
/** the M498's screens: fewer, bigger characters (user, 2026-12-05: "I want the text larger and easier to read"); longer scrolls */
export const FAN_COLS = 12;
/** a channel's label: 8 characters, yellow (user, 2026-12-05: "this is a label it should be larger 8 chars and yellow") */
export const CH_COLS = 8;
export const OUT_SPEAKERS = 4;
export const OUT_CUE = 5;
/** The grid's columns: the Speakers (HW 1) and Cue/HP (HW 2) are chosen on their M475As now (user,
 *  2026-12-01: "it should go via the knobs in the M475A"); their matrix columns stay underneath. */
export const GRID_COLS = OUTPUTS.map((_, i) => i).filter((i) => i !== OUT_SPEAKERS && i !== OUT_CUE);
/**
 * Two outputs to a module (user, 2026-12-03): the first's VU at the top, the second's at the bottom, their
 * crosspoints side by side; a wire runs up to the first and down to the second. Half as many modules.
 */
export const GRID_PAIRS: [number, number][] = GRID_COLS.reduce<[number, number][]>((a, c, i) => (i % 2 ? a : [...a, [c, GRID_COLS[i + 1] ?? -1]]), []);
/** Which half of its module an output's column is: 'a' (top meter, left keys) or 'b' (bottom meter, right keys). */
export const PAIR_SIDE = (col: number): 'a' | 'b' => (GRID_COLS.indexOf(col) % 2 ? 'b' : 'a');
export const OUT_REPEATER = 6;
export const OUT_POD33 = 7;
export const OUT_POD33_LOW = 8; // 400 / 100 Hz, switchable
export const OUT_BITS = 9;
export const OUT_NET_LOOP = 10;
export const OUT_MOIP_LOOP = 11;
export const IN_POD33 = 2; // POD-33 REF 1; REF 2-4 are the next three rows
export const POD33_OUTS = 4;
export const IN_BITBUDDY = IN_POD33 + POD33_OUTS;
export const IN_TAB = 1;
export const IN_SOUNDCARD = 0;
/** Channel names by layout: 5.1, 7.1, 7.1.4 (Atmos bed); other counts by number. */
export const SPEAKERS: Record<number, string[]> = {
  6: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'],
  8: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs', 'Lrs', 'Rrs'],
  12: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs', 'Lrs', 'Rrs', 'Ltf', 'Rtf', 'Ltr', 'Rtr'],
};
export const isPod33Row = (i: number) => i >= IN_POD33 && i < IN_POD33 + POD33_OUTS;
