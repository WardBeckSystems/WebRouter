/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The router's shared parts: its inputs and outputs, the receivers, the column and row numbers the modules
 * (M498, the output modules, the receivers and their AMS-81s) agree on.
 */

import { onState } from '../../src/state/statebase';
import { refill } from '../../src/modules/masking-tape';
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
  // Dedicated receivers: the TAP joins the stream (RTP from its SAP SDP) into its own MXL ring; named RECEIVERS, the
  // view's name (product review S5, XTM#59: it was "Network")
  { tag: 'CH 8', name: 'RECEIVERS', sub: 'AES67 / RAVENNA / SAP stream received by the TAP, folded to stereo by its AMS-81 (MXL flow wbs-network-ams81)', pill: 'net' },
  // eight inputs (user, 2026-12-08: "this should also be 8 inputs", "but with 8 inputs total"): CH 9 (MoIP) left the
  // router, its receiver slot stays in the TAP
];

/** The inputs' colours, the resistor code 1 … 8 (user, 2026-12-08: "brown red orange yellow green blue violet grey"):
 *  an input's tag, its wires and the key lit for it in every module. */
export const IN_COLOURS = ['#7b4a26', '#d32f2f', '#f57c00', '#fbc02d', '#2e9d44', '#1e6fd9', '#8e44c8', '#8d9196'];

/** Receiver rows: TAP receiver slot, the flow played and metered (its AMS-81 stereo fold-down)
 *  and the full multichannel flow it receives (the Receivers tab's ring eye). */
export const RECEIVERS: Record<number, { slot: 'network' | 'moip'; flow: string; rx: string }> = {
  7: { slot: 'network', flow: 'wbs-network-ams81', rx: 'wbs-network-rx' },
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
  { tag: 'MXL67-5', name: 'Network loop out', sub: 'MXL flow wbs-network-ams81 (CH 8 RECEIVERS, its AMS-81: the mix on L / R, Lo/Ro passes 5.1) → AES67', pill: 'mxl' },
  { tag: 'MXL67-6', name: 'MoIP loop out', sub: 'MXL flow wbs-moip-ams81 (the MoIP receiver, off the router since CH 8 took the receivers; its AMS-81: the mix on L / R, Lo/Ro passes 5.1) → AES67', pill: 'mxl' },
  // The router's own outputs (user, 2026-12-06: "more outputs"): the TAP's apps/router, each its MXL flow and AES67
  // transmitter, the input patched in at its own sample index (0 samples late: "as close to 0 latency … the in to the out")
  ...Array.from({ length: 12 }, (_, i): RouterChannel => ({
    tag: `RTR ${i + 1}`, name: `Router Out ${i + 1}`, pill: 'mxl',
    sub: `MXL flow wbs-router-out-${i + 1}: the input routed to it, sample for sample at its own timestamp (0 latency) → AES67 .${191 + i}`,
  })),
];
/** The first of the router's own outputs (RTR 1 … RTR 12, the TAP's /api/router; 11, 12 since 2026-12-08) */
export const OUT_ROUTER = 12;
export const ROUTER_OUTS = 12;
export const isRouterCol = (c: number) => c >= OUT_ROUTER && c < OUT_ROUTER + ROUTER_OUTS;
/** The tab's flow in the TAP (user, 2026-12-09: "i cant seem to route the browser to the other modules"): the page sends
 *  the shared tab's audio while it is shared (tab-uplink.ts → POST /api/ingest/browser-tab). */
export const TAB_FLOW = 'wbs-flow-browser-tab';
/** The MXL flow an input row is in the TAP (what a router output takes); null: none (the sound card, the browser's own) */
/** An input that receives (user, 2026-12-09: "i want to be able to rx anything"): row → the RX-8 line it plays (its
 *  AMS-81 fold, wbs-rx<n>-ams81), in place of what the row is by itself. Kept per browser (wr.rowRx). */
export const ROW_RX: Record<number, number> = (() => { try { return JSON.parse(localStorage.getItem('wr.rowRx') || '{}'); } catch { return {}; } })();
onState((k) => k === 'wr.rowRx', () => refill(ROW_RX as Record<string, unknown>, 'wr.rowRx'));
export const saveRowRx = (): void => { try { localStorage.setItem('wr.rowRx', JSON.stringify(ROW_RX)); } catch { /* ignore */ } };
export const ROW_FLOW = (row: number): string | null => ROW_RX[row] !== undefined ? `wbs-rx${ROW_RX[row] + 1}-ams81` :
  row === 0 ? 'wbs-flow-master-stereo' : row === IN_TAB ? TAB_FLOW : row <= 5 ? 'wbs-flow-ref-tone' : row === 6 ? 'wbs-flow-bit-spitter'
    : row === 7 ? 'wbs-network-ams81' : null;

export const SHORT_OUT = ['Input 1', 'Input 2', 'Input 3', 'Input 4', 'Speakers', 'Cue/HP', 'Repeater', '1 kHz', '400 Hz', 'Bit Spitter', 'Network out', 'MoIP out',
  ...Array.from({ length: 12 }, (_, i) => `Out ${i + 1}`)];

/** The MXL flow each transmitter column writes (MXL 3 follows its 400 / 100 Hz switch). */
/** Each transmitter column's MXL flow (exported: other racks offer the router's outputs by these names). */
export const MXL_FLOW: Record<number, string> = {
  6: 'wbs-flow-master-stereo',
  7: 'wbs-flow-ref-tone',
  8: 'wbs-flow-ref-tone-low', // 400 or 100 Hz (its switch)
  9: 'wbs-flow-bit-spitter',
  10: 'wbs-network-ams81',
  11: 'wbs-moip-ams81',
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [12 + i, `wbs-router-out-${i + 1}`])),
};

/** Column indices with special meaning. */
const OUT_ROUTER_0 = 12;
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
/**
 * Sixteen modules, one output each, its meter on top and a key per input, one lit (user, 2026-12-08: "16 buttons so 8
 * and 8", "X 2", "each module chooses one of those 8"): the first rack MTR 1 – 4 and RTR 1 – 4, the second RTR 5 – 12.
 * The fixed transmitters (MXL67-1 … 6: the repeater, the tones, the Bit Spitter, the loop outs) left the grid; they
 * send their own source, shown in the transmitters tab.
 */
export const GRID_COLS = [0, 1, 2, 3, ...Array.from({ length: 12 }, (_, i) => OUT_ROUTER_0 + i)];
/** The two racks' columns, eight each */
export const RACK_COLS: number[][] = [GRID_COLS.slice(0, 8), GRID_COLS.slice(8)];
/** Every output its own module now: the meter on top */
export const PAIR_SIDE = (_col: number): 'a' | 'b' => 'a';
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
