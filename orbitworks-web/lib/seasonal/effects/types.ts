// Holiday UI effects: the shapes every theme's effects module fills in
// (lib/seasonal/effects/themes/<id>.ts). Units: CSS px and seconds.

export interface Sprite {
  img: CanvasImageSource;
  w: number;
  h: number;
}

export interface FxEnv {
  width: number; // banner canvas width (the dashboard column)
  bannerH: number; // the strip row
  spillH: number; // how far below the strip things may fall
  height: number; // bannerH + spillH (the banner canvas)
  screenW: number; // full-screen layer (only themes with `screen`)
  screenH: number;
  random: () => number;
  // Pre-rendered once per key at the screen's pixel ratio, then reused.
  sprite: (key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) => Sprite;
}

export interface FxLayer {
  update(dt: number, env: FxEnv): void;
  draw(g: CanvasRenderingContext2D, env: FxEnv): void;
}

// A special: runs 2-5 s, then sets done.
export interface FxSpecial extends FxLayer {
  done: boolean;
}

export interface FxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// The full-screen layer reports what it drew, so only that is cleared.
export interface FxScreenLayer extends FxLayer {
  bounds(): FxRect[];
}

export interface ThemeFx {
  normal: (env: FxEnv) => FxLayer; // always on, subtle, in the banner
  specials: ((env: FxEnv) => FxSpecial)[];
  screen?: (env: FxEnv) => FxScreenLayer;
}
