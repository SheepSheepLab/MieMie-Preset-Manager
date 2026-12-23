// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

// Optics from the Owner's Liquid Glass Lab preset 3 (暗夜黑曜 2.0).
const svgNamespace = 'http://www.w3.org/2000/svg';
const bezel = 14;
const rim = .66;
const refractionScales = [26, 28, 30.5];
const channels = ['R', 'G', 'B'];
const sampleCount = 256;

type OpticalMaps = { displacement: string; specular: string };
type DockSize = { width: number; height: number };

function snellDeflection() {
  const curve = new Float32Array(sampleCount);
  for (let sample = 0; sample < curve.length; sample++) {
    const t = Math.max(.008, sample / (curve.length - 1));
    const u = 1 - t;
    const slope = u ** 3 * Math.max(.0001, 1 - u ** 4) ** -.75;
    const incidence = Math.atan(Math.min(slope * 1.15, 6));
    const refracted = Math.asin(Math.sin(incidence) / 1.52);
    curve[sample] = Math.tan(incidence - refracted);
  }
  const maximum = Math.max(...curve);
  return curve.map(value => value / maximum);
}

function buildMaps(doc: Document, size: DockSize, deflection: Float32Array): OpticalMaps | undefined {
  const { width, height } = size;
  const canvas = doc.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return;
  const displacement = context.createImageData(width, height);
  const specular = context.createImageData(width, height);
  const radius = height / 2;
  const bevelWidth = Math.min(bezel, radius - 1);
  const halfSpine = Math.max(0, width / 2 - radius);

  // Between the two round caps dx is zero, so every pixel in this span has
  // the same displacement and highlight as the first pixel on its row.
  const straightStart = Math.ceil(width / 2 - halfSpine - .5);
  const straightEnd = width - straightStart;
  const displacementPixels = new Uint32Array(displacement.data.buffer);
  const specularPixels = new Uint32Array(specular.data.buffer);
  for (let y = 0; y < height; y++) {
    const dy = y + .5 - radius;
    for (let x = 0; x < width; x++) {
      if (x === straightStart + 1 && x < straightEnd) {
        const first = y * width + straightStart;
        const end = y * width + straightEnd;
        displacementPixels.fill(displacementPixels[first], first + 1, end);
        specularPixels.fill(specularPixels[first], first + 1, end);
        x = straightEnd - 1;
        continue;
      }
      const centeredX = x + .5 - width / 2;
      const dx = centeredX - Math.min(halfSpine, Math.max(-halfSpine, centeredX));
      const distance = Math.hypot(dx, dy);
      const fromEdge = radius - distance;
      const index = (y * width + x) * 4;
      displacement.data[index] = 128;
      displacement.data[index + 1] = 128;
      displacement.data[index + 2] = 128;
      displacement.data[index + 3] = 255;

      if (fromEdge <= 0 || fromEdge >= bevelWidth) continue;
      const t = fromEdge / bevelWidth;
      const magnitude = deflection[Math.floor(t * (sampleCount - 1))];
      const nx = dx / distance;
      const ny = dy / distance;
      displacement.data[index] = Math.round(128 - nx * magnitude * 127);
      displacement.data[index + 1] = Math.round(128 - ny * magnitude * 127);

      const key = Math.max(0, nx * -.62 + ny * -.78);
      const bounce = Math.max(0, nx * .56 + ny * .82);
      const highlight = (1 - t) ** 3.2 * (key ** 1.8 * .85 + bounce ** 2.2 * .45) * rim;
      const value = Math.round(highlight * 255);
      specular.data[index] = value;
      specular.data[index + 1] = Math.round(value * .98);
      specular.data[index + 2] = Math.round(value * 1.05);
      specular.data[index + 3] = Math.round(highlight * 185);
    }
  }

  context.putImageData(displacement, 0, 0);
  const displacementURL = canvas.toDataURL('image/png');
  context.putImageData(specular, 0, 0);
  return { displacement: displacementURL, specular: canvas.toDataURL('image/png') };
}

function svgNode<K extends keyof SVGElementTagNameMap>(
  doc: Document, tag: K, attributes: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = doc.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function createFilter(doc: Document, id: string) {
  const host = svgNode(doc, 'svg', { class: 'mm-dock-optics', width: 0, height: 0, 'aria-hidden': 'true' });
  const defs = svgNode(doc, 'defs', {});
  const filter = svgNode(doc, 'filter', {
    id, filterUnits: 'userSpaceOnUse', x: 0, y: 0, 'color-interpolation-filters': 'sRGB',
  });
  const displacement = svgNode(doc, 'feImage', { x: 0, y: 0, preserveAspectRatio: 'none', result: 'map' });
  const specular = svgNode(doc, 'feImage', { x: 0, y: 0, preserveAspectRatio: 'none', result: 'specular' });
  filter.append(displacement, specular);
  for (const [index, channel] of channels.entries()) {
    filter.append(svgNode(doc, 'feDisplacementMap', {
      in: 'SourceGraphic', in2: 'map', scale: refractionScales[index],
      xChannelSelector: 'R', yChannelSelector: 'G', result: 'bend',
    }));
    const rgbaMatrix = Array<number>(20).fill(0);
    rgbaMatrix[index * 6] = 1;
    rgbaMatrix[18] = 1;
    filter.append(svgNode(doc, 'feColorMatrix', {
      in: 'bend', type: 'matrix', values: rgbaMatrix.join(' '), result: channel,
    }));
  }
  filter.append(
    svgNode(doc, 'feBlend', { in: 'R', in2: 'G', mode: 'screen', result: 'RG' }),
    svgNode(doc, 'feBlend', { in: 'RG', in2: 'B', mode: 'screen', result: 'RGB' }),
    svgNode(doc, 'feBlend', { in: 'specular', in2: 'RGB', mode: 'screen' }),
  );
  defs.append(filter);
  host.append(defs);
  return {
    host,
    update(size: DockSize, maps: OpticalMaps) {
      for (const node of [filter, displacement, specular]) {
        node.setAttribute('width', String(size.width));
        node.setAttribute('height', String(size.height));
      }
      displacement.setAttribute('href', maps.displacement);
      specular.setAttribute('href', maps.specular);
    },
  };
}

type DockOptics = { id: string; size?: string; filter?: ReturnType<typeof createFilter> };

function createLensRenderer(doc: Document, view: Window & typeof globalThis) {
  const states = new WeakMap<HTMLElement, DockOptics>();
  const pending = new Map<HTMLElement, DockSize>();
  const cache = new Map<string, OpticalMaps>();
  let nextId = 0, frame: number | undefined, curve: Float32Array | undefined;

  function paint() {
    frame = undefined;
    for (const [dock, size] of pending) {
      if (!dock.isConnected) continue;
      const state = states.get(dock)!;
      const key = `${size.width}x${size.height}`;
      let maps = cache.get(key);
      if (!maps) {
        curve ??= snellDeflection();
        maps = buildMaps(doc, size, curve);
        if (!maps) continue;
        if (cache.size === 8) cache.delete(cache.keys().next().value!);
        cache.set(key, maps);
      }
      if (!state.filter) {
        state.filter = createFilter(doc, state.id);
        dock.append(state.filter.host);
      }
      state.filter.update(size, maps);
      dock.style.setProperty('--mm-obsidian-lens', `url("#${state.id}")`);
      state.size = key;
    }
    pending.clear();
  }

  const observer = new view.ResizeObserver(entries => {
    for (const entry of entries) {
      const dock = entry.target as HTMLElement;
      const state = states.get(dock)!;
      const { inlineSize, blockSize } = entry.borderBoxSize[0];
      const width = Math.round(inlineSize), height = Math.round(blockSize);
      pending.delete(dock);
      if (!width || !height) continue;
      if (state.size === `${width}x${height}`) {
        dock.style.setProperty('--mm-obsidian-lens', `url("#${state.id}")`);
      } else {
        dock.style.removeProperty('--mm-obsidian-lens');
        pending.set(dock, { width, height });
      }
    }
    if (pending.size && frame === undefined) frame = view.requestAnimationFrame(paint);
  });
  return {
    observe(dock: HTMLElement) {
      states.set(dock, { id: `mm-obsidian-lens-${++nextId}` });
      observer.observe(dock, { box: 'border-box' });
    },
    dispose() {
      observer.disconnect();
      if (frame !== undefined) view.cancelAnimationFrame(frame);
      pending.clear();
      cache.clear();
    },
  };
}

const renderers = new WeakMap<Document, ReturnType<typeof createLensRenderer>>();

export function disposeObsidianCapsules(doc: Document) {
  renderers.get(doc)?.dispose();
  renderers.delete(doc);
}

export function createObsidianCapsule(doc: Document): HTMLElement {
  const dock = doc.createElement('div');
  const view = doc.defaultView;
  // The Tavern page outlives its script iframes. Its custom-element registry must
  // never keep a constructor from one of them, including after a script update.
  if (view?.ResizeObserver && /(?:Chrome|Chromium|Edg)\//.test(view.navigator.userAgent) &&
      view.CSS?.supports('backdrop-filter', 'url("#mm-obsidian-lens")')) {
    let renderer = renderers.get(doc);
    if (!renderer) {
      renderer = createLensRenderer(doc, view);
      renderers.set(doc, renderer);
    }
    renderer.observe(dock);
  }
  return dock;
}
