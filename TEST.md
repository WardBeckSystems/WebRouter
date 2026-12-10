# Test: Web Router

The routing rack (inputs × outputs) and the two receivers with their AMS-81 fold-downs.

## Automated

From the XTM ([XTM.WBSps.ca](https://github.com/WardBeckSystems/XTM.WBSps.ca), where this repo is a submodule):

```sh
node tools/module-test.mjs WebRouter
```

It runs what [test/module-test.json](test/module-test.json) lists:

- links: every link in this repo's Markdown and HTML resolves, files tracked by git, `#anchors` on their headings
- browser: the XTM built and opened headless, INPUTS → ROUTING pressed: `.wr-td-crosspoint`, `.wr-matrix-btn`; no part spilling out of a module, no script error
- browser: the XTM built and opened headless, INPUTS → RECEIVERS pressed: at least 4 modules; RX-8, AMS-81 shown; no part spilling out of a module, no script error
- api (when the Tap answers on :8467, GET only): `/api/status`, `/api/receiver`, `/api/ams81`, `/api/hw`, `/api/testpoint`, `/api/aes67` answer 200 JSON with the listed keys

Exit 0: every part passed or was skipped. A failure says why under the summary table; the screenshot is in the scratch folder.

## By hand

Start the Audio Tap (`http://localhost:8467`) and open the XTM.

1. Open INPUTS → ROUTING. Each input has its RX-8 screen (name, then what feeds it) and its MP8 VU.
2. Click the crosspoint CH 1 × MTR 1: it lights, the meter's INPUT 1 now reads the sound card. Click it again: the output is empty.
3. Click a crosspoint on an output that already has a source: the old one goes dark, one input per output.
4. A crosspoint that cannot be made is a ghost and does nothing (e.g. a non-POD-33 row on MXL67-2).
5. Stop the Tap: only CH 1 / CH 2 to the meters and speakers remain. Start it again: the rest return.
6. Open INPUTS → RECEIVERS. Pick a stream on a receiver's screen: its eye and the AMS-81 bars move. A bad stream shows the yellow blinking alarm.
7. On an AMS-81 pair: move a fader, turn the pan, press CH ON; tap a preset A–D to recall it, hold it 0.7 s to store.

## Links

[.github/workflows/links.yml](.github/workflows/links.yml) checks every Markdown link on each push, pull request and weekly
(two at a time; a 429 counts as fine). Outside links from here: add `--external` to the command above.
