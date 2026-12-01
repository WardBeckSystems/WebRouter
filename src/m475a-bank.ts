/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.com - Ward-Beck.ca). All rights reserved. */
/**
 * The M475As at the end of the routing bay: the Cue/HP headphones' one, then one for every hardware
 * output the TAP has (GET /api/headphones `outputs`: the speakers, the loopback card, and any sound
 * card that is plugged in later), each with its own input, level, MUTE, MONO and CEILING. A module
 * comes when its output appears and goes when it goes. Every module is the same HeadphonesModule.
 * The Cue/HP M475A and the Speakers' one (the output HW 1 reaches) take the router's inputs as their
 * INPUT keys (`links`); the others keep the TAP's buses.
 */

import { HeadphonesModule, hpStatus, outputName, type RouterLink } from './headphones-module';

export class M475aBank {
  private timer = 0;
  private key = '';
  private mods = new Map<string, HeadphonesModule>();

  /** `host`: the bay; the modules stand in it just before `before` (the HW OUT module). */
  constructor(private host: HTMLElement, private before: HTMLElement | null, private daemonUrl: string,
    private links: { speakers?: RouterLink; cue?: RouterLink } = {}) {}

  mount(): this {
    this.add('');
    this.mods.get('')?.setLink(this.links.cue ?? null);
    const tick = () => {
      if (!this.host.isConnected) return window.clearInterval(this.timer);
      if (this.host.offsetParent !== null) void this.sync();
    };
    window.clearInterval(this.timer);
    this.timer = window.setInterval(tick, 2000);
    void this.sync();
    return this;
  }

  private add(sink: string): HTMLElement {
    const el = document.createElement('section');
    el.className = 'wbs-mod wr-hp-mod';
    el.dataset.hpSink = sink;
    el.setAttribute('aria-label', sink ? `Hardware output ${sink}` : 'Headphones');
    this.host.insertBefore(el, this.before);
    this.mods.set(sink, new HeadphonesModule(el, this.daemonUrl, sink).mount());
    return el;
  }

  /** One module per output the TAP lists, in its order; the ones gone are taken out. */
  private async sync(): Promise<void> {
    const st = await hpStatus(this.daemonUrl);
    if (!st) return; // TAP away: keep what stands (the modules dim themselves)
    const outs = st.outputs ?? [];
    const sinks = outs.map((o) => o.sink);
    const key = outs.map((o) => `${o.sink}\t${outputName(o)}`).join('\n');
    if (key === this.key) return;
    this.key = key;
    const have = new Map<string, HTMLElement>();
    this.host.querySelectorAll<HTMLElement>(':scope > .wr-hp-mod[data-hp-sink]').forEach((el) => {
      if (el.dataset.hpSink) have.set(el.dataset.hpSink, el);
    });
    for (const [sink, el] of have) if (!sinks.includes(sink)) { el.remove(); this.mods.get(sink)?.setLink(null); this.mods.delete(sink); }
    for (const o of outs) {
      const el = have.get(o.sink) ?? this.add(o.sink);
      this.host.insertBefore(el, this.before); // keep the TAP's order
      // the speakers (the output HW 1 reaches) choose from the router's inputs
      this.mods.get(o.sink)?.setLink(outputName(o) === 'Speakers' ? this.links.speakers ?? null : null);
    }
  }
}
