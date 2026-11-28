# From 3D to coloured pencil: a field guide

An interactive survey of the common techniques used to make real-time 3D look like a 2D
(coloured-)pencil drawing. Every technique renders the **same still-life scene from the same
camera**, so you can see each one in isolation, see what it adds to a combined stack, and
provoke its known failure modes.

Built with React, Tailwind CSS, Three.js and Vite. MoMA · Project Manager UUID: A0A564B3-713D-4CBD-BA8C-280D8A607DE6

```bash
npm install
npm run dev      # http://localhost:5173
npm run build
```

## Two views

- **Gallery: all in isolation.** An 18-cell grid: the G-buffer input, every technique on
  its own, and two combined presets. All cells share one orbit camera (drag any cell).
- **Studio: inspect & combine.** Pick a technique to read how it works, where it is used,
  its strengths, failure points and references. Then:
  - *Isolated*: only that technique (plus the minimum it needs to be visible)
  - *Isolated vs baseline*: split view against plain Lambert
  - *Your stack*: tick any combination on the left, or start from a preset
  - *Stack ± this*: split view of your stack with and without the focused technique
  - *Buffer*: inspect intermediate buffers (normals, depth, tone, Sobel edges, line
    buffer, stroke buffer, Lu gradient/stroke/tone maps, paper height, wobble field…)
  - *Provoke a failure*: one-click camera/parameter setups that expose each weakness

## Techniques

| Category | Technique | Key reference |
| --- | --- | --- |
| Tone & colour | Lambert baseline | (reference) |
| | Toon / cel quantisation | Decaudin 1996; Lake et al. 2000 |
| | Gooch warm→cool shading | Gooch et al. 1998; Mitchell et al. 2007 (TF2) |
| | Limited pencil palette (OKLab nearest) | Heckbert 1982; Ottosson 2020 |
| Lines | Inverted hull outline | Raskar & Cohen 1999 |
| | Screen-space edge detection (depth/normal/ID Sobel) | Saito & Takahashi 1990 |
| | Geometric feature lines (GPU silhouette + crease extraction) | Markosian et al. 1997; Card & Mitchell 2002 |
| Strokes & texture | Screen-space hatching (+ Breslav 2D anchoring) | Lake et al. 2000; Breslav et al. 2007 |
| | Object-space hatching / tonal art maps (UV or triplanar) | Praun et al. 2001; Webb et al. 2002 |
| | Image-space pencil (sketch + tone) | Lu, Xu, Jia 2012 |
| | Stroke particles | Meier 1996 |
| Medium & motion | Paper grain & pigment deposit | Sousa & Buchanan 1999 |
| | Hand-drawn wobble (UV distortion) | Curtis 1998; Bousseau et al. 2006 |
| | Line boil (re-seeding on twos) | Bénard, Bousseau, Thollot 2011 |
| | Unfinished vignette | art-direction convention |

All implementations are deliberately compact, textbook versions meant to show the idea and
its characteristic artifacts. They are not tuned production renderers.

## Architecture

- `src/engine/Engine.ts`: one WebGL renderer behind the whole UI. Each `<Viewport>` is a DOM
  rectangle that the engine renders into with scissoring, so dozens of views share one
  context and one camera. Rendering is on demand: frames are only drawn when the camera,
  parameters or layout change, or when a boiling view's seed ticks over.
- Per view: shadow map → G-buffer (MRT: albedo/ID, normal/depth, N·L/shadow/object-hatch)
  → line pass (inverted hull + instanced edge quads, manually depth-tested against the
  G-buffer) → stroke-particle pass → optional gradient pass (Lu) → one composite shader
  in which every screen-space technique is a uniform toggle.
- `src/engine/shaders.ts`, `src/engine/glsl.ts`: all GLSL.
- `src/engine/scene.ts`: the procedural still life (teapot, books, cup, fruit, napkin),
  edge adjacency for the line pass, and surface sampling for the particles.
- `src/techniques.ts`: the technique catalogue: descriptions, strengths, failures,
  references, parameters, isolation configs and failure scenarios.
