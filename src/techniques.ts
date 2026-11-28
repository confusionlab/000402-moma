// Catalogue of the techniques surveyed in this demo. Each one gets: a description of how it
// works, where it is used, strengths, failure points, how to see it in isolation, and
// one-click "failure scenarios" that set the camera/params to provoke its weak spots.

export type TechniqueId =
  | 'lambert' | 'toon' | 'gooch' | 'palette'
  | 'hull' | 'sobel' | 'geom'
  | 'screenHatch' | 'objectHatch' | 'lu' | 'particles'
  | 'grain' | 'wobble' | 'boil' | 'vignette';

export type Category = 'Tone & colour' | 'Lines' | 'Strokes & texture' | 'Medium & motion';

export type ParamValue = number | boolean;
export type Params = Record<string, ParamValue>;

export interface ParamDef {
  key: string;
  label: string;
  type: 'range' | 'bool' | 'select';
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: number }[];
  default: ParamValue;
}

export type CameraPose = 'default' | 'close' | 'books' | 'appleTop' | 'grazing' | 'far' | 'teapot';

export interface Scenario {
  label: string;
  note: string;
  params?: Params;
  camera?: CameraPose;
  orbit?: boolean;
  view?: ViewMode;
}

export type ViewMode = 'solo' | 'stack' | 'ablate' | 'soloVsBase';

export interface Technique {
  id: TechniqueId;
  name: string;
  category: Category;
  short: string;
  how: string;
  usedIn: string;
  strengths: string[];
  failures: string[];
  refs: string[];
  /** Techniques enabled when this one is shown "in isolation". */
  solo: TechniqueId[];
  soloNote?: string;
  params: ParamDef[];
  scenarios: Scenario[];
  debugView?: number;
}

export const GLOBAL_PARAMS: ParamDef[] = [
  { key: 'lightAz', label: 'Light azimuth', type: 'range', min: 0, max: 360, step: 1, default: 345 },
  { key: 'lightEl', label: 'Light elevation', type: 'range', min: 5, max: 85, step: 1, default: 42 },
  { key: 'ambient', label: 'Ambient', type: 'range', min: 0, max: 0.6, step: 0.01, default: 0.3 },
  { key: 'lowPoly', label: 'Low-poly meshes', type: 'bool', default: false },
  { key: 'underFill', label: 'Base layer under strokes', type: 'range', min: 0, max: 1, step: 0.01, default: 0.35 },
  { key: 'lineOpacity', label: 'Line opacity', type: 'range', min: 0, max: 1, step: 0.01, default: 0.9 },
  { key: 'hatchOpacity', label: 'Hatch opacity', type: 'range', min: 0, max: 1, step: 0.01, default: 0.85 },
];

export const TECHNIQUES: Technique[] = [
  // ------------------------------------------------------------------ TONE
  {
    id: 'lambert',
    name: 'Lambert baseline',
    category: 'Tone & colour',
    short: 'Plain diffuse N·L lighting with a shadow map. Every other technique is measured against this.',
    how: 'Each pixel is lit by max(N·L, 0) × shadow + ambient and multiplied by the albedo. This is what every stylised pipeline starts from: the tone it produces drives toon bands, hatching density and stroke colour later on.',
    usedIn: 'Every real-time renderer. Here it is the reference point.',
    strengths: ['Correct, smooth tonal gradients that read the form well', 'Cheap and stable over time, so there is no flicker'],
    failures: ['Reads as a "3D render" straight away: perfect gradients, no marks, no medium', 'Shading is continuous and physically driven, where an artist would simplify it and push it for design'],
    refs: ['Lambert, Photometria (1760)'],
    solo: ['lambert'],
    params: [],
    scenarios: [
      { label: 'Low-poly faceting', note: 'Smooth shading hides tessellation fairly well. Compare with toon bands, which expose it.', params: { lowPoly: true }, camera: 'close' },
    ],
    debugView: 6,
  },
  {
    id: 'toon',
    name: 'Toon / cel quantisation',
    category: 'Tone & colour',
    short: 'Quantise the light term into a few flat bands, like cel animation or a marker drawing.',
    how: 'The continuous light value is snapped to N levels with a small smoothstep at each band edge (or looked up in a 1D ramp texture). It turns the infinite gradient into a few shapes an illustrator would actually draw.',
    usedIn: 'Jet Set Radio, Zelda: Wind Waker, Guilty Gear Xrd, Genshin Impact, most anime-style games.',
    strengths: ['Graphic, designed shadow shapes', 'Very cheap and fully stable over time', 'Band count and ramp give clear art-direction handles'],
    failures: ['The terminator follows the mesh tessellation, so you get stair-steps on low-poly geometry', 'Noisy normals give noisy, blobby shadow shapes (that is why Guilty Gear hand-edits normals)', 'On its own it still looks digital: flat vector fills, no pencil character'],
    refs: ['Decaudin, "Cartoon-looking rendering of 3D scenes" (INRIA TR 1996)', 'Lake et al., "Stylized rendering techniques for scalable real-time 3D animation" (NPAR 2000)', 'Motomura, "Guilty Gear Xrd\'s Art Style" (GDC 2015)'],
    solo: ['toon'],
    params: [
      { key: 'toonBands', label: 'Bands', type: 'range', min: 2, max: 6, step: 1, default: 3 },
      { key: 'toonSoft', label: 'Edge softness', type: 'range', min: 0, max: 0.3, step: 0.005, default: 0.04 },
    ],
    scenarios: [
      { label: 'Terminator stair-steps', note: 'With low-poly meshes and 2 hard bands, the shadow edge zig-zags along the triangles.', params: { lowPoly: true, toonBands: 2, toonSoft: 0 }, camera: 'close' },
      { label: 'Banding on gradients', note: 'Many hard bands just turn a smooth gradient into contour lines.', params: { toonBands: 6, toonSoft: 0 } },
    ],
    debugView: 6,
  },
  {
    id: 'gooch',
    name: 'Gooch warm→cool',
    category: 'Tone & colour',
    short: 'Shift hue instead of only darkening: cool, desaturated shadows and warm lights, as colour-pencil artists do.',
    how: 'Instead of albedo × light, the colour is lerped from k_cool = blue + α·albedo to k_warm = yellow + β·albedo by the light term. Darkening by hue rather than by black keeps shadows colourful. Valve\'s TF2 does the same idea with a warped diffuse ramp.',
    usedIn: 'Technical illustration, Team Fortress 2 (warped diffuse), many painterly shaders.',
    strengths: ['Shadows stay chromatic instead of muddy black, which suits coloured pencil', 'Form stays readable even in low contrast'],
    failures: ['Washes out the local colour: everything drifts toward blue/yellow', 'The warm/cool colours are global, so they rarely suit every material', 'Shadows can look "foggy" rather than dark'],
    refs: ['Gooch, Gooch, Shirley, Cohen, "A Non-Photorealistic Lighting Model for Automatic Technical Illustration" (SIGGRAPH 1998)', 'Mitchell, Francke, Eng, "Illustrative Rendering in Team Fortress 2" (NPAR 2007)'],
    solo: ['gooch'],
    params: [
      { key: 'goochK', label: 'Warm/cool strength', type: 'range', min: 0, max: 1, step: 0.01, default: 0.45 },
      { key: 'goochA', label: 'α (albedo in shadow)', type: 'range', min: 0, max: 1, step: 0.01, default: 0.45 },
      { key: 'goochB', label: 'β (albedo in light)', type: 'range', min: 0, max: 1.2, step: 0.01, default: 0.85 },
    ],
    scenarios: [
      { label: 'Washed-out local colour', note: 'Strong warm/cool terms overpower albedo, so the red apple and green pear converge.', params: { goochK: 1, goochA: 0.15, goochB: 0.4 } },
    ],
    debugView: 0,
  },
  {
    id: 'palette',
    name: 'Limited pencil palette',
    category: 'Tone & colour',
    short: 'Snap every colour to the nearest of N real pencil colours (nearest match in OKLab).',
    how: 'Each shaded colour is converted to OKLab and replaced with the closest entry from a fixed set of pencil colours. A real artist owns a finite box of pencils, so this enforces a coherent palette.',
    usedIn: 'Limited-palette post effects, pixel-art and 1-bit renderers (e.g. Return of the Obra Dinn uses an extreme version).',
    strengths: ['A coherent, "owned" palette', 'Colours look like pigment instead of RGB'],
    failures: ['Posterisation: smooth gradients become hard colour jumps', 'Hue shifts when the nearest swatch is a different hue', 'Real pencils mix optically by layering; nearest-colour cannot do that'],
    refs: ['Heckbert, "Color image quantization for frame buffer display" (SIGGRAPH 1982)', 'Ottosson, "A perceptual color space for image processing" (OKLab, 2020)'],
    solo: ['lambert', 'palette'],
    soloNote: 'Shown on top of the Lambert baseline, since the palette needs colours to quantise.',
    params: [
      { key: 'paletteSize', label: 'Pencils in the box', type: 'range', min: 4, max: 36, step: 1, default: 24 },
    ],
    scenarios: [
      { label: 'Posterised gradients', note: 'With 6 pencils the shading collapses into a few harsh blocks with hue jumps.', params: { paletteSize: 6 } },
    ],
    debugView: 0,
  },

  // ------------------------------------------------------------------ LINES
  {
    id: 'hull',
    name: 'Inverted hull outline',
    category: 'Lines',
    short: 'Render the back faces again, pushed out along the normals; they peek out around the silhouette as an outline.',
    how: 'A second copy of each mesh is drawn with front-face culling and its vertices extruded by w along the normal. Wherever the object meets the background or another object, the fattened back side shows as a dark rim. Width can be in world units or scaled by depth to stay constant on screen.',
    usedIn: 'Jet Set Radio, Guilty Gear Xrd, Genshin Impact, Borderlands-era characters, countless anime games.',
    strengths: ['Very cheap and robust, just one extra draw', 'Per-vertex width control (artists paint line thickness into vertex colours)', 'Works on the GPU with no edge extraction'],
    failures: ['Gaps and cracks at hard corners: split normals push faces apart (fixed with smoothed normals)', 'Silhouettes only. It misses interior creases and folds, and the pages of the books stay unlined', 'Fails on open or single-sided meshes. The napkin gets no outline', 'World-space width makes far objects thin and near ones fat'],
    refs: ['Raskar & Cohen, "Image Precision Silhouette Edges" (I3D 1999)', 'Motomura, GDC 2015 (Guilty Gear Xrd)'],
    solo: ['hull'],
    params: [
      { key: 'hullWidth', label: 'Width', type: 'range', min: 0.002, max: 0.06, step: 0.001, default: 0.018 },
      { key: 'hullScreen', label: 'Screen-constant width', type: 'bool', default: true },
      { key: 'hullSmooth', label: 'Extrude along smoothed normals', type: 'bool', default: true },
    ],
    scenarios: [
      { label: 'Cracked corners', note: 'Extruding along the books\' split face normals pulls the faces apart, so the outline breaks at every corner.', params: { hullSmooth: false, hullWidth: 0.025, hullScreen: false }, camera: 'books' },
      { label: 'No interior lines', note: 'Only the silhouette is drawn. Book edges facing the camera, napkin folds and the teapot lid get nothing.', camera: 'default', view: 'solo' },
      { label: 'World-space width', note: 'With world units, line weight depends on distance rather than on design.', params: { hullScreen: false, hullWidth: 0.02 }, camera: 'far' },
    ],
    debugView: 9,
  },
  {
    id: 'sobel',
    name: 'Screen-space edge detection',
    category: 'Lines',
    short: 'Run a Sobel filter over the depth, normal (and object-ID) buffers; large discontinuities become lines.',
    how: 'After rendering a G-buffer, each pixel compares its neighbours. A big jump in depth (relative to distance) marks silhouettes and occlusion contours, a big jump in normal marks creases, and a change of object ID separates touching objects. The result is thresholded into a line mask.',
    usedIn: 'Borderlands, Mœbius-style shaders, most Unity/Unreal outline post-effects, Blender\'s "Freestyle-lite" compositor setups.',
    strengths: ['Catches silhouettes, creases and intersections uniformly, with no mesh preprocessing', 'Cost is independent of scene complexity', 'Lines are always where the image is'],
    failures: ['Grazing angles: a flat floor seen edge-on has steep depth gradients, so false lines flood the horizon', 'Uniform, mechanical, aliased width. There are no strokes to taper or stylise', 'Threshold fiddling: one value is too much on one object and too little on another', 'Pixel-level shimmer under motion'],
    refs: ['Saito & Takahashi, "Comprehensible Rendering of 3-D Shapes" (SIGGRAPH 1990)', 'Decaudin 1996'],
    solo: ['sobel'],
    params: [
      { key: 'sobelWidth', label: 'Sample offset (px)', type: 'range', min: 0.5, max: 3, step: 0.1, default: 1 },
      { key: 'sobelDepth', label: 'Depth threshold', type: 'range', min: 0.005, max: 0.5, step: 0.005, default: 0.12 },
      { key: 'sobelNormal', label: 'Normal threshold', type: 'range', min: 0.05, max: 1.5, step: 0.01, default: 0.45 },
      { key: 'sobelId', label: 'Use object IDs', type: 'bool', default: true },
    ],
    scenarios: [
      { label: 'Grazing-angle floods', note: 'A low depth threshold plus a low camera makes the table fill with false edges toward the horizon.', params: { sobelDepth: 0.01 }, camera: 'grazing' },
      { label: 'Threshold soup', note: 'A low normal threshold picks up every smooth curvature step: tessellation shows through as lines.', params: { sobelNormal: 0.08, lowPoly: true } },
      { label: 'Missed contacts without IDs', note: 'Without the ID channel, objects resting on each other (cup on book, fruit on napkin) can lose their separating line.', params: { sobelId: false, sobelDepth: 0.3 }, camera: 'books' },
    ],
    debugView: 8,
  },
  {
    id: 'geom',
    name: 'Geometric feature lines',
    category: 'Lines',
    short: 'Extract silhouette and crease edges from the mesh itself each frame and draw them as styleable strokes.',
    how: 'Every mesh edge stores its two adjacent face normals. Per frame, the vertex shader marks an edge as a silhouette when one face points toward the camera and the other away, or as a crease when the dihedral angle exceeds a threshold, and expands it into a screen-space quad. Edges that do not qualify collapse. Because lines are real geometry, they can overshoot, jitter and taper like pen strokes.',
    usedIn: 'Blender Freestyle / LineArt, Pencil+ for 3ds Max, Disney\'s Meander (Paperman), most offline line-art renderers.',
    strengths: ['Vector-like lines that can be styled: overshoot, jitter, taper, per-line width', 'Includes creases the hull misses, and is independent of shading', 'Lines are tied to geometry, so they are temporally coherent'],
    failures: ['Silhouettes of smooth surfaces come from the polygon approximation: zig-zags and broken loops on coarse meshes', 'No stroke chaining: per-edge taper turns a contour into a string of beads', 'Visibility needs a depth test with fiddly bias, so lines flicker or vanish where they touch surfaces', 'Needs clean, manifold topology. Crease thresholds trace tessellation on curved surfaces'],
    refs: ['Markosian et al., "Real-Time Nonphotorealistic Rendering" (SIGGRAPH 1997)', 'Card & Mitchell, "Non-Photorealistic Rendering with Pixel and Vertex Shaders" (ShaderX 2002)', 'Grabli et al., "Programmable rendering of line drawing from 3D scenes" (TOG 2010, Freestyle)', 'Bénard & Hertzmann, "Line Drawings from 3D Models: A Tutorial" (2019)'],
    solo: ['geom'],
    params: [
      { key: 'geomWidth', label: 'Width (px)', type: 'range', min: 0.5, max: 6, step: 0.1, default: 1.8 },
      { key: 'geomCrease', label: 'Crease angle (°)', type: 'range', min: 5, max: 120, step: 1, default: 40 },
      { key: 'geomSil', label: 'Silhouettes', type: 'bool', default: true },
      { key: 'geomOvershoot', label: 'Overshoot', type: 'range', min: 0, max: 1, step: 0.01, default: 0.15 },
      { key: 'geomJitter', label: 'Jitter', type: 'range', min: 0, max: 1, step: 0.01, default: 0.15 },
      { key: 'geomTaper', label: 'Per-edge taper', type: 'range', min: 0, max: 1, step: 0.01, default: 0 },
    ],
    scenarios: [
      { label: 'Zig-zag silhouettes', note: 'On coarse meshes the face-based silhouette jumps between edges, so contours become jagged and broken.', params: { lowPoly: true, geomWidth: 2.5 }, camera: 'close' },
      { label: 'Beaded strokes', note: 'Tapering each mesh edge separately (no chaining into long strokes) turns contours into dotted beads.', params: { geomTaper: 1, geomWidth: 3.5 }, camera: 'close' },
      { label: 'Tessellation creases', note: 'A low crease angle draws the polygon structure of curved surfaces.', params: { geomCrease: 8, lowPoly: true } },
    ],
    debugView: 9,
  },

  // ------------------------------------------------------------------ STROKES
  {
    id: 'screenHatch',
    name: 'Screen-space hatching',
    category: 'Strokes & texture',
    short: 'Overlay hatch layers in screen space and reveal more of them where tone is darker.',
    how: 'A tonal art map (several hatch layers at different angles) is evaluated in screen pixels. Layer k appears once tone passes a threshold, and its stroke width grows inside the layer. Cheap and very "2D": strokes stay a constant pixel size. Optional anchoring follows Breslav et al.: fit a 2D similarity transform to tracked 3D points each frame and move the pattern with it.',
    usedIn: 'Lake et al. 2000, countless "sketch" post-effects in Unity/Unreal, Mœbius/comic shaders.',
    strengths: ['Strokes have a constant on-screen size and density, which is exactly what a drawing has', 'No UVs or mesh requirements', 'Clean tone control: crosshatch only in the darks'],
    failures: ['The shower-door effect: when the camera moves the pattern stays glued to the screen and objects slide behind it', 'Strokes ignore form, so they never follow the curvature of the apple', 'Anchoring (2D similarity) only fixes the dominant motion; parallax and rotation still slide'],
    refs: ['Lake et al., NPAR 2000', 'Meier, "Painterly Rendering for Animation" (SIGGRAPH 1996), which names the shower-door effect', 'Breslav et al., "Dynamic 2D Patterns for Shading 3D Scenes" (SIGGRAPH 2007)'],
    solo: ['screenHatch'],
    params: [
      { key: 'shSpacing', label: 'Row spacing (px)', type: 'range', min: 3, max: 16, step: 0.5, default: 6 },
      { key: 'shAngle', label: 'Base angle (°)', type: 'range', min: 0, max: 180, step: 1, default: 40 },
      { key: 'shAnchor', label: 'Anchor to 3D motion (Breslav)', type: 'bool', default: false },
    ],
    scenarios: [
      { label: 'Shower-door effect', note: 'Auto-orbit is on: the hatching stays glued to the screen while the objects rotate underneath.', params: { shAnchor: false }, orbit: true },
      { label: 'Mitigation: 2D anchoring', note: 'The pattern now follows a similarity transform fitted to the moving geometry. Better, but the sides still slide.', params: { shAnchor: true }, orbit: true },
    ],
    debugView: 16,
  },
  {
    id: 'objectHatch',
    name: 'Object-space hatching (TAM)',
    category: 'Strokes & texture',
    short: 'Hatching textures attached to the surface (via UVs or triplanar projection), selected by tone.',
    how: 'Tonal Art Maps store hatch textures at increasing darkness. The pixel shader samples the surface parameterisation and blends the two layers bracketing the local tone. TAMs are also mip-mapped so stroke density stays roughly constant on screen. Here the "mips" are octave-blended procedural strokes. Triplanar projection removes the need for UVs.',
    usedIn: 'Praun et al. real-time hatching; hatching shaders across Unity/Unreal; many indie games\' "sketchbook" looks.',
    strengths: ['Strokes stick to the surface, so there is no shower-door effect', 'With UVs, strokes can follow the form (wrapping around the apple)', 'Mip density compensation keeps stroke size reasonable across distance'],
    failures: ['Needs a good parameterisation: UV poles pinch, seams show discontinuities, scale differs per object', 'Triplanar blending ghosts: two stroke directions cross-fade on diagonal surfaces', 'Mip blending causes "stroke doubling" (two densities overlaid) as you zoom', 'Looks printed or mechanical: every stroke has the same length and pressure'],
    refs: ['Praun, Hoppe, Webb, Finkelstein, "Real-Time Hatching" (SIGGRAPH 2001)', 'Webb, Praun, Finkelstein, Hoppe, "Fine Tone Control in Hardware Hatching" (NPAR 2002)'],
    solo: ['objectHatch'],
    params: [
      { key: 'ohDensity', label: 'Strokes per unit', type: 'range', min: 8, max: 120, step: 1, default: 48 },
      { key: 'ohMapping', label: 'Mapping', type: 'select', options: [{ label: 'Triplanar', value: 0 }, { label: 'Mesh UVs', value: 1 }], default: 0 },
      { key: 'ohMip', label: 'Mip density compensation', type: 'bool', default: true },
    ],
    scenarios: [
      { label: 'UV pole pinching', note: 'With mesh UVs, strokes converge into a star at the apple\'s and lemon\'s poles, and texel density differs per object.', params: { ohMapping: 1 }, camera: 'appleTop' },
      { label: 'Triplanar ghosting', note: 'On diagonal surfaces two projected patterns cross-fade into a muddy double pattern.', params: { ohMapping: 0, ohDensity: 30 }, camera: 'teapot' },
      { label: 'No mip compensation', note: 'Without density control, strokes shrink to aliased noise far away and become huge up close.', params: { ohMip: false }, camera: 'far' },
    ],
    debugView: 16,
  },
  {
    id: 'lu',
    name: 'Image-space pencil (Lu et al.)',
    category: 'Strokes & texture',
    short: 'Treat the render as a photo: turn gradients into directional pencil strokes, and tone into a pencil texture.',
    how: 'From a plain lit render: (1) compute the gradient map, (2) convolve it with line kernels in 8 directions and keep the strongest response, so edges become strokes that extend past corners like a sketch. (3) Map tone through a pencil texture H with T = H^β (β solved per pixel) for textured shading. Colour comes from replacing Y in YUV. This is a simplified real-time version of the published method.',
    usedIn: 'Image/photo "pencil sketch" filters; widely re-implemented as a post-process.',
    strengths: ['Very convincing, loose "sketchy" strokes that overshoot corners', 'Works on any image, so geometry is irrelevant', 'Tone texture gives a real graphite feel'],
    failures: ['Draws lines at every luminance edge, including shadow boundaries, texture stripes and toon bands', 'Strokes extend into the background and across occlusions (they do not know about depth)', 'Flickers and swims under camera motion because strokes are recomputed per frame', 'Expensive: 8 directions × kernel length samples per pixel'],
    refs: ['Lu, Xu, Jia, "Combining Sketch and Tone for Pencil Drawing Production" (NPAR 2012)', 'Mao, Nojima, Nakajima, "Automatic generation of pencil drawing using LIC" (2001)'],
    solo: ['lu'],
    params: [
      { key: 'luLen', label: 'Stroke length (px)', type: 'range', min: 2, max: 30, step: 1, default: 12 },
      { key: 'luStrength', label: 'Stroke strength', type: 'range', min: 0.2, max: 4, step: 0.05, default: 0.9 },
      { key: 'luTone', label: 'Pencil tone texture', type: 'bool', default: true },
    ],
    scenarios: [
      { label: 'Lines on everything', note: 'Napkin stripes, shadow edges and toon bands all become strokes, because the method only sees luminance.', params: { luStrength: 3, luLen: 16 }, camera: 'close' },
      { label: 'Swimming strokes', note: 'Orbit the camera: strokes are re-derived every frame, so they crawl over the surfaces.', orbit: true },
    ],
    debugView: 12,
  },
  {
    id: 'particles',
    name: 'Stroke particles (Meier)',
    category: 'Strokes & texture',
    short: 'Seed brush strokes on the 3D surface and render each as a textured screen-space quad.',
    how: 'Thousands of points are sampled on the surfaces (area-weighted). Each frame every point becomes a stroke quad oriented along a direction field (surface tangent or a fixed screen angle), coloured by the shading at that point, and depth-tested against the scene. Strokes stick to the object (no shower door) yet are drawn as 2D marks.',
    usedIn: 'Meier\'s painterly renderer, What Dreams May Come, Disney\'s Deep Canvas (Tarzan), many "painterly" games and tools.',
    strengths: ['Real, individual strokes with 2D character, coherent with the 3D motion', 'Easy to art-direct stroke size, orientation and texture', 'Strokes spill over silhouettes like real marks'],
    failures: ['Density depends on distance: gaps up close, clumping and overdraw far away (world-sized) or broken coverage (screen-sized)', 'Popping as points rotate past the silhouette and flip visibility', 'Order-dependent blending, plus cost: thousands of overlapping quads', 'Orientation fields are hard. A naive tangent field swirls oddly at poles'],
    refs: ['Meier, "Painterly Rendering for Animation" (SIGGRAPH 1996)', 'Daniels, "Deep Canvas in Disney\'s Tarzan" (SIGGRAPH 1999 sketch)'],
    solo: ['particles'],
    params: [
      { key: 'ptDensity', label: 'Density', type: 'range', min: 0.05, max: 1, step: 0.01, default: 0.7 },
      { key: 'ptSize', label: 'Stroke size', type: 'range', min: 0.3, max: 3, step: 0.05, default: 1 },
      { key: 'ptScreen', label: 'Screen-constant size', type: 'bool', default: false },
      { key: 'ptOrient', label: 'Orientation', type: 'select', options: [{ label: 'Surface tangent', value: 0 }, { label: 'Fixed screen angle', value: 1 }], default: 1 },
    ],
    scenarios: [
      { label: 'Gaps up close', note: 'World-sized strokes with fixed seeds leave holes when the camera approaches.', params: { ptDensity: 0.35, ptScreen: false }, camera: 'appleTop' },
      { label: 'Popping at silhouettes', note: 'Orbit: strokes snap on and off as their seed points cross the silhouette.', params: { ptSize: 1.6 }, orbit: true },
      { label: 'Swirly tangent field', note: 'A naive cross(normal, up) field spins around the poles and looks synthetic.', params: { ptOrient: 0 }, camera: 'appleTop' },
    ],
    debugView: 10,
  },

  // ------------------------------------------------------------------ MEDIUM
  {
    id: 'grain',
    name: 'Paper grain & pigment deposit',
    category: 'Medium & motion',
    short: 'A paper height field. Pigment only catches on the peaks unless pressure is high, which leaves white specks of tooth.',
    how: 'A procedural height map stands in for the paper\'s tooth. For every layer (fill, hatch, strokes, lines), coverage = smoothstep(1 − pressure, h). Light pressure only touches the peaks, heavy pressure fills the valleys. This is the single biggest cue that you are looking at pencil on paper.',
    usedIn: 'Sousa & Buchanan\'s graphite model, nearly every pencil/watercolour shader (paper textures), MNPR.',
    strengths: ['Instantly reads as a physical medium', 'Unifies all layers: lines, hatching and fill all break up the same way', 'Cheap'],
    failures: ['Shower-door again: the paper is fixed to the screen while the scene moves (arguably correct for paper, but the texture swims over objects)', 'Too strong, it reads as a noise filter; too uniform, it looks digital', 'A procedural noise rarely matches real paper texture; scanned papers look better'],
    refs: ['Sousa & Buchanan, "Computer-Generated Graphite Pencil Rendering of 3D Polygonal Models" (Eurographics 1999)', 'Bousseau et al., "Interactive watercolor rendering with temporal coherence and abstraction" (NPAR 2006)', 'Montesdeoca et al., "MNPR" (Expressive 2018)'],
    solo: ['lambert', 'grain'],
    soloNote: 'Shown on top of the Lambert fill, since grain only modulates other layers.',
    params: [
      { key: 'grainScale', label: 'Tooth scale', type: 'range', min: 0.4, max: 4, step: 0.05, default: 1.2 },
      { key: 'grainStrength', label: 'Strength', type: 'range', min: 0, max: 1, step: 0.01, default: 0.85 },
    ],
    scenarios: [
      { label: 'Noise-filter look', note: 'Too coarse and too strong: it reads as a Photoshop noise filter, not paper.', params: { grainScale: 3.5, grainStrength: 1 } },
      { label: 'Paper swims over objects', note: 'Orbit: the grain stays fixed to the screen while objects move through it.', orbit: true },
    ],
    debugView: 14,
  },
  {
    id: 'wobble',
    name: 'Hand-drawn wobble',
    category: 'Medium & motion',
    short: 'Distort the screen UVs with smooth noise before reading the buffers, so straight lines become hand-wavy.',
    how: 'A low-frequency 2D noise offsets every texture lookup in the composite (G-buffer, lines, strokes). Ruler-straight CG edges get the slight imprecision of a hand. It is used together with other layers, never on its own.',
    usedIn: 'Most "sketchy" post effects, MNPR\'s substrate distortion, Bousseau et al. watercolour.',
    strengths: ['Kills the ruler-perfect CG look with one cheap pass', 'Applies consistently to every layer'],
    failures: ['Static noise in screen space: when the camera moves, lines swim through the distortion field', 'High amplitude breaks closure: lines detach from the fills they bound', 'Distorts everything uniformly. A hand wobbles along strokes, not across the whole image'],
    refs: ['Curtis, "Loose and Sketchy Animation" (SIGGRAPH 1998 sketch)', 'Bousseau et al., NPAR 2006'],
    solo: ['lambert', 'sobel', 'wobble'],
    soloNote: 'Wobble only distorts other layers, so it is shown on Lambert + Sobel lines.',
    params: [
      { key: 'wobbleAmp', label: 'Amplitude (px)', type: 'range', min: 0, max: 10, step: 0.1, default: 2.2 },
      { key: 'wobbleFreq', label: 'Frequency', type: 'range', min: 0.2, max: 4, step: 0.05, default: 1 },
    ],
    scenarios: [
      { label: 'Fills detach', note: 'Large wobble breaks the registration between line and fill, and edges tear.', params: { wobbleAmp: 9, wobbleFreq: 2 } },
      { label: 'Swimming under motion', note: 'Orbit with boil off: lines slide through a fixed warp field.', orbit: true },
    ],
    debugView: 15,
  },
  {
    id: 'boil',
    name: 'Line boil (on twos)',
    category: 'Medium & motion',
    short: 'Re-seed all noise a few times per second, so the drawing "re-draws" itself like hand animation.',
    how: 'Every random seed (wobble field, hatch rows, stroke jitter, line overshoot) is taken from floor(time × fps). At 8–12 fps it imitates animation on twos/threes: each frame looks like a new drawing. It turns temporal incoherence from a bug into a style.',
    usedIn: 'Traditional "line boil", Spider-Verse (animated on twos), Arc System Works games (limited animation), sketchy AR filters.',
    strengths: ['Hides temporal artifacts (shower door, swimming) by making change intentional', 'Strong hand-made feel'],
    failures: ['Tiring flicker if too fast or too strong', 'Fights with readability for long viewing', 'Static frames still need to look good on their own'],
    refs: ['Bénard, Bousseau, Thollot, "State-of-the-Art Report on Temporal Coherence for Stylized Animations" (CGF 2011)', 'Kalnins et al., "Coherent Stylized Silhouettes" (SIGGRAPH 2003)'],
    solo: ['lambert', 'sobel', 'wobble', 'screenHatch', 'boil'],
    soloNote: 'Boil changes seeds of other layers. Shown on Lambert + Sobel + wobble + screen hatching.',
    params: [
      { key: 'boilFps', label: 'Redraw rate (fps)', type: 'range', min: 1, max: 30, step: 1, default: 8 },
    ],
    scenarios: [
      { label: 'Flicker fatigue', note: '24 fps boil with strong wobble is exhausting to look at.', params: { boilFps: 24, wobbleAmp: 5 } },
    ],
    debugView: 0,
  },
  {
    id: 'vignette',
    name: 'Unfinished vignette',
    category: 'Medium & motion',
    short: 'Let the drawing fade out to bare paper at the edges with a ragged boundary, like a sketchbook study.',
    how: 'A radial mask perturbed by noise (and by paper grain) blends back to the paper colour. It is an art-direction cue that says "this was drawn", and it hides the hard rectangle of a CG frame.',
    usedIn: 'Illustrative renders, concept art, book illustration. A common art-direction device with no single canonical paper.',
    strengths: ['Composition focus and "sketchbook" framing for almost no cost', 'Hides the ground plane\'s end and the CG frame'],
    failures: ['Screen-locked: crops the subject when the camera moves', 'A uniform radial fade looks like a photo vignette rather than strokes stopping'],
    refs: ['Art direction convention'],
    solo: ['lambert', 'vignette'],
    soloNote: 'Shown on Lambert, since the vignette fades other layers to paper.',
    params: [
      { key: 'vigRadius', label: 'Radius', type: 'range', min: 0.3, max: 1.6, step: 0.01, default: 0.95 },
      { key: 'vigRough', label: 'Raggedness', type: 'range', min: 0, max: 1.5, step: 0.01, default: 0.6 },
    ],
    scenarios: [
      { label: 'Crops the subject', note: 'Screen-locked mask: a close-up drops the teapot into the blank.', params: { vigRadius: 0.55 }, camera: 'close' },
    ],
    debugView: 17,
  },
];

export const TECH_BY_ID = Object.fromEntries(TECHNIQUES.map((t) => [t.id, t])) as Record<TechniqueId, Technique>;

export const CATEGORIES: Category[] = ['Tone & colour', 'Lines', 'Strokes & texture', 'Medium & motion'];

export function defaultParams(): Params {
  const p: Params = {};
  for (const d of GLOBAL_PARAMS) p[d.key] = d.default;
  for (const t of TECHNIQUES) for (const d of t.params) p[d.key] = d.default;
  return p;
}

export const PRESETS: { name: string; description: string; stack: TechniqueId[]; params?: Params }[] = [
  {
    name: 'Coloured pencil',
    description: 'Gooch fill under object-space hatching, geometric lines, paper grain, wobble, vignette.',
    stack: ['gooch', 'palette', 'geom', 'objectHatch', 'grain', 'wobble', 'vignette'],
  },
  {
    name: 'Graphite sketch',
    description: 'No colour: Lu-style sketch strokes plus geometric contours on toothy paper.',
    stack: ['lu', 'geom', 'grain', 'wobble', 'vignette'],
  },
  {
    name: 'Painterly strokes',
    description: 'Meier stroke particles over a light Gooch underlayer, with grain and hull outlines.',
    stack: ['gooch', 'particles', 'hull', 'grain', 'vignette'],
  },
  {
    name: 'Game cel-shade',
    description: 'What most stylised games ship: toon bands plus inverted-hull outline.',
    stack: ['toon', 'hull'],
  },
  {
    name: 'Animated sketch',
    description: 'Screen hatching, Sobel lines, wobble and boil at 8 fps. Incoherence turned into style.',
    stack: ['toon', 'screenHatch', 'sobel', 'grain', 'wobble', 'boil', 'vignette'],
  },
  {
    name: 'Everything',
    description: 'Every technique at once: useful for seeing how they interfere.',
    stack: TECHNIQUES.map((t) => t.id),
  },
];

export const DEBUG_VIEWS: { label: string; value: number }[] = [
  { label: 'Final', value: 0 },
  { label: 'Albedo', value: 1 },
  { label: 'View normals', value: 2 },
  { label: 'Linear depth', value: 3 },
  { label: 'N·L', value: 4 },
  { label: 'Shadow map', value: 5 },
  { label: 'Tone (light term)', value: 6 },
  { label: 'Object IDs', value: 7 },
  { label: 'Sobel edges', value: 8 },
  { label: 'Line buffer (hull red / geom purple)', value: 9 },
  { label: 'Stroke particle buffer', value: 10 },
  { label: 'Lu: gradient map', value: 11 },
  { label: 'Lu: stroke map', value: 12 },
  { label: 'Lu: pencil tone', value: 13 },
  { label: 'Paper height field', value: 14 },
  { label: 'Wobble offset field', value: 15 },
  { label: 'Hatch ink', value: 16 },
  { label: 'Vignette mask', value: 17 },
];

// Ordered so that any prefix spans the hue wheel reasonably (the slider takes the first N).
export const PENCIL_PALETTE = [
  '#f6d32d', '#d9442b', '#3b78c2', '#2f8f5b', '#8b5a2b', '#1f1f24', '#f3e9c6', '#e8702a', '#7bb661',
  '#1f6f78', '#b51f2e', '#9b4f96', '#7fb2df', '#c48a54', '#4a4a4f', '#c4d36a', '#f5a623', '#5b3f8c',
  '#9a9a9a', '#e88aa8', '#2c3e8f', '#3e5b2e', '#5a3a29', '#7c1f3b', '#f7c9a8', '#d4b483', '#a8c7b5',
  '#6d8fb3', '#c25b56', '#e3a857', '#4f7a3a', '#814c7a', '#b7c9e2', '#efe0a8', '#b05f3c', '#2b2b5a',
];
