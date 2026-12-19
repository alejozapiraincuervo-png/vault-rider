# Vault Rider

A fast 2D arcade motocross game for the web. It has no dependencies and no build step, so it runs straight from GitHub Pages.

**Play:** open the Pages URL for this repository, or open `index.html` in a browser.

## Gameplay

- Ride from the start line to the checkered finish line as fast as you can.
- 5 levels: Rookie Run, Dust Bowl, Canyon Dash, Ridge Runner, Vault Master.
- Your best time for each level is saved in the browser (`localStorage`).
- Lean in the air to match the landing slope. Touch your helmet to the ground and you crash.

## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Gas | Right arrow / D / Space | GAS |
| Brake / reverse | Left arrow / A | BRAKE |
| Lean back (wheelie, backflip) | Up arrow / W | LEAN BACK |
| Lean forward (front flip) | Down arrow / S | LEAN FWD |
| Restart level | R | overlay button |
| Start / next level | Enter | overlay button |
| Sound on / off | M | - |

## Run locally

It is all static files. Serve the folder with any web server:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## Publish on GitHub Pages

1. Push this repository to GitHub.
2. Open **Settings -> Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**.
4. Select branch **main** and folder **/ (root)**, then click **Save**.
5. After a minute the game is live at `https://<user>.github.io/<repo>/`.

## How it is built

- `index.html` - page shell, HUD, touch buttons and the overlay card.
- `style.css` - responsive layout, touch controls and overlay styles.
- `js/levels.js` - terrain builder and the 5 level definitions. The terrain is baked into a `Float32Array` once per level, so height lookups are cheap.
- `js/physics.js` - rigid-body bike model with two wheel contacts, solved with impulses. It runs at a fixed 180 Hz step. It has no DOM code, so it can be tested in Node.
- `js/game.js` - fixed-step game loop, input, best-time storage, tiny WebAudio engine sound, camera, parallax background and Canvas 2D drawing.

Performance details:

- No external assets, fonts or libraries. The first load is about 50 KB of text.
- One Canvas 2D context and one `requestAnimationFrame` loop.
- Only the visible part of the terrain is drawn.
- Particles use a fixed pool (no garbage collection churn).
- The device pixel ratio is capped at 2, and draw order is kept simple for smooth frames on phones.
