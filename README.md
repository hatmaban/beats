# Beats

A web app for making beats and EDM on a phone. A drum loop plays, you tap, hold and slide over it with several fingers, and recorded taps loop and stack up in layers.

- Run it: `npx http-server .` and open the address it prints.
- Test it: `npm test`
- There is no build step and no sound files: `js/engine.js` synthesises everything. Saved beats stay in the browser.

`js/core.js` holds the presets, sounds and timing, `js/app.js` the screen.
