# Cubix — 3D, 4D & Non-Euclidean Twisty Puzzle Studio

An interactive WebGL twisty puzzle studio featuring **6,500+ playable puzzles** across 3D Euclidean space, 4D stereographic polychora, and non-Euclidean hyperbolic, toroidal, Klein-bottle, and projective surfaces — complete with dual articulated 2-bone IK hands (**Robot Claw**, **5-Finger Human**, **5-Finger Android**, and **5-Finger Skeleton**) that scramble and auto-solve puzzles live in the browser.

[**Play Live on GitHub Pages →**](https://taektiek.github.io/rubiks-cube/)

![Cubix Twisty Puzzle Studio Promo](./docs/cubix-promo.gif)

> **Made with Gemini Neon** — Designed, engineered, and iterated collaboratively with **Gemini Neon**.

---

## Attribution & Puzzle Design Origins

Cubix stands on the shoulders of generations of twisty-puzzle inventors, mathematicians, and open-source simulator authors. Every puzzle family in Cubix draws inspiration or puzzle geometry from the following creators and projects:

### Built With
- **Gemini Neon** — Architecture, 3D/4D/non-Euclidean puzzle engines, procedural 3D generator lab, articulated 2-bone IK hand rigs (Robot Claw, Human, Android, Skeleton), UI/UX, and static web pipeline built with **Gemini Neon**.

### Classic & Shapeshifting 3D Cubes
- **Rubik's Cube ($2\times 2$ – $32\times 32$)** — Invented by **Ernő Rubik** (1974).
- **Oskar's Mixup Cube** — Invented by **Oskar van Deventer**, featuring 45° middle-slice turns that interchange edge and center pieces and allow dramatic shapeshifting.
- **Bagua Cube** — Originated by **VeryPuzzle** / **MF8**, featuring 45° outer-face turns with split-corner and bandaged geometry.

### 6,383+ 3D Puzzle Catalog (`pCubes`)
- **pCubes** by **Boris Mouradov** ([github.com/BMouradov/pCubes](https://github.com/BMouradov/pCubes)) — Cubix's browsable 3D puzzle catalog is converted to static JSON from the open-source **pCubes** twisty-puzzle simulator library and Extra XML collections, created by Boris Mouradov and the global twisty-puzzle design community.
- **Procedural 3D Generator Lab** — Generates parametric cuboids, $N$-gon prisms, geodesic spheres, and classic polyhedral puzzle families inspired by **Uwe Mèffert** (Pyraminx / Megaminx), **Tony Durham** (Skewb), **Adam G. Cowan** (Helicopter Cube), and the Face-Turning Octahedron (FTO) community.

### 4D Polychora (92 Puzzles)
- **MagicCube4D** by **Don Hatch & Melinda Green** ([superliminal.com/cube](https://superliminal.com/cube/cube.htm)) — Pioneering 4D twisty puzzle simulator that inspired Cubix's 92 stereographically projected 4D puzzles: Regular Polychora ($2^4$–$5^4$ Tesseracts, 5-Cell Simplex $\{3,3,3\}$, 16-Cell $\{3,3,4\}$, 24-Cell $\{3,4,3\}$), 16 Hypercuboids (+ Custom 4D Lab), 16 Polyhedral Prisms, and 48 Duoprisms ($\{3\}\times\{3\}$ through $\{10\}\times\{10\}$).
- **Magic120Cell** by **Roice Nelson** ([gravitation3d.com/magic120cell](https://www.gravitation3d.com/magic120cell/)) — Inspiration for the 120-Cell $\{5,3,3\}$ 4D dodecahedral hyper-puzzle.

### Non-Euclidean Surfaces (42 Puzzles)
- **MagicTile** by **Roice Nelson** ([roice3.org/magictile](https://roice3.org/magictile/) · [github.com/roice3/MagicTile](https://github.com/roice3/MagicTile)) — Inspiration for Cubix's 42 non-Euclidean surface puzzles across:
  - **Hyperbolic Plane ($\mathbb{H}^2$)** — $\{p,3\}$ and $\{p,q\}$ tilings (including the Klein Quartic $\{7,3\}$ and Dyck's surface $\{8,3\}$) with Poincaré & Klein disk projections and interactive Möbius panning.
  - **Flat Tori ($\mathbb{T}^2$)** & **Klein Bottles ($\mathbb{K}^2$)** — Periodic hexagonal, square, and triangular quotient surfaces.
  - **Spherical ($\mathbb{S}^2$)** & **Real Projective Plane ($\mathbb{RP}^2$)** — Hemi-Cube, Hemi-Octahedron, Hemimegaminx ($\{5,3\}/2$), and Hemi-Icosahedron.

---

## Key Features

- **4 Articulated Hand Models** — Switch live between **Robot Claw**, **Human (5-Finger)**, **Android (5-Finger)**, and **Skeleton (5-Finger)** hands (or hide them), all driven by deterministic 2-bone IK choreography during scrambles and auto-solves.
- **Interactive 3D, 4D & Hyperbolic Puzzle Browser** — Paginated live-rendered puzzle cards where you can inspect and test-twist puzzles directly before loading them into the studio.
- **Pure Static Deployment** — All 6,383 `pCubes` definitions, 92 4D puzzles, and 42 MagicTile surfaces run 100% client-side in the browser with no backend required (ready for GitHub Pages).

---

## Development & Build

```bash
# Install dependencies
npm install

# Run local dev server
npm run dev

# Type-check and build production bundle (dist/)
npm run build

# Preview production build locally
npm run preview
```

## Tech Stack

- **React 19** & **TypeScript**
- **Three.js** (WebGL rendering, PBR materials, 2-bone IK hand rigs, 4D stereographic projection, hyperbolic disk rendering)
- **Vite** & **Lucide Icons**
