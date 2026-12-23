// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

import type { WorkflowKind } from './workflow-settings';

const width = 144, height = 48;
const enableDuration = 760, disableDuration = 380;

export const workflowActivationColors = {
  director: { start: [23, 43, 70], end: [31, 60, 99], edge: [92, 174, 255], rim: [72, 166, 255], core: [235, 248, 255] },
  polisher: { start: [55, 26, 50], end: [75, 34, 67], edge: [235, 112, 176], rim: [242, 106, 178], core: [255, 240, 248] },
} as const;

function smoothstep(start: number, end: number, value: number) {
  const fraction = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return fraction * fraction * (3 - 2 * fraction);
}

// Values are constant at a given integer lattice point for the lifetime of a field.
// Keep native double precision so interpolation and the final Float32 field stay identical.
function noiseGrid(seed: number, minX: number, minY: number, maxX: number, maxY: number) {
  const left = Math.floor(minX), top = Math.floor(minY);
  const columns = Math.floor(maxX) - left + 2, rows = Math.floor(maxY) - top + 2;
  const hashes = new Float64Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const value = Math.sin((left + column) * 127.1 + (top + row) * 311.7 + seed * 74.7) * 43758.5453;
      hashes[row * columns + column] = value - Math.floor(value);
    }
  }
  return (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const index = (iy - top) * columns + ix - left;
    const dx = smoothstep(0, 1, x - ix), dy = smoothstep(0, 1, y - iy);
    return (hashes[index] * (1 - dx) + hashes[index + 1] * dx) * (1 - dy) +
      (hashes[index + columns] * (1 - dx) + hashes[index + columns + 1] * dx) * dy;
  };
}

function createField(seed: number) {
  const warpScale = .05, warpRange = 10, detailScale = .4;
  const maxX = (width - 1) * warpScale, maxY = (height - 1) * warpScale;
  const warpX = noiseGrid(seed, seed, 0, maxX + seed, maxY);
  const warpY = noiseGrid(seed, 0, seed, maxX, maxY + seed);
  const noise = noiseGrid(seed, 0, 0, (width - 1 + warpRange) * detailScale, (height - 1 + warpRange) * detailScale);
  const field = new Float32Array(width * height);
  let min = Infinity, max = -Infinity;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const wx = x + warpX(x * warpScale + seed, y * warpScale) * warpRange;
      const wy = y + warpY(x * warpScale, y * warpScale + seed) * warpRange;
      const value = noise(wx * .09, wy * .09) * .5 +
        noise(wx * .2, wy * .2) * .32 + noise(wx * detailScale, wy * detailScale) * .18;
      field[y * width + x] = value;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  return field.map(value => (value - min) / (max - min));
}

/** A single short-lived canvas layer. CSS owns the steady state and breathing. */
export function createWorkflowActivation(host: Window & typeof globalThis, kind: WorkflowKind,
  card: HTMLElement, badge: HTMLElement, canvas: HTMLCanvasElement, canAnimate: () => boolean) {
  canvas.width = width;
  canvas.height = height;
  const colors = workflowActivationColors[kind];
  const gradient = new Float32Array(width * height * 3);
  let context: CanvasRenderingContext2D | null | undefined, image: ImageData | undefined;
  let frame: number | undefined, resize: ResizeObserver | undefined;
  let target = 0, progress = 0, lastTime = 0;
  let seed = kind === 'director' ? 7 : 26, field: Float32Array | undefined;
  let metrics = { width: 0, height: 0, left: 0, top: 0, iconWidth: 0, iconHeight: 0, radius: 0 };

  function measure() {
    const surface = canvas.getBoundingClientRect(), icon = badge.getBoundingClientRect();
    const surfaceWidth = surface.width, surfaceHeight = surface.height;
    if (!surfaceWidth || !surfaceHeight) return;
    metrics = {
      width: surfaceWidth, height: surfaceHeight, left: icon.left - surface.left - 1, top: icon.top - surface.top - 1,
      iconWidth: icon.width + 2, iconHeight: icon.height + 2,
      radius: Number.parseFloat(host.getComputedStyle(badge).borderTopLeftRadius) + 1,
    };
    for (let i = 0; i < width * height; i++) {
      const distance = (((i % width) + .5) / width * surfaceWidth +
        (Math.floor(i / width) + .5) / height * surfaceHeight) / (surfaceWidth + surfaceHeight);
      for (let channel = 0; channel < 3; channel++)
        gradient[i * 3 + channel] = colors.start[channel] + (colors.end[channel] - colors.start[channel]) * distance;
    }
  }

  function draw(ctx: CanvasRenderingContext2D, buffer: ImageData, noise: Float32Array) {
    const step = progress < .14 ? progress / .14 * .07 : .07 + (progress - .14) / .86 * .93;
    const threshold = step * 1.16 - .08;
    const envelope = smoothstep(0, .08, progress) * (1 - smoothstep(.76, .88, progress)) * (target ? 1 : .72);
    const pixels = buffer.data;
    for (let i = 0; i < noise.length; i++) {
      const offset = i * 4, distance = noise[i] - threshold, square = distance * distance;
      const rim = envelope && Math.exp(-square / .0034) * envelope;
      const lit = distance < 0 ? 1 : 0;
      if (!lit && rim <= .02) {
        pixels[offset + 3] = 0;
        continue;
      }
      const core = envelope && Math.exp(-square / .00032) * envelope;
      for (let channel = 0; channel < 3; channel++)
        pixels[offset + channel] = gradient[i * 3 + channel] * lit + colors.rim[channel] * rim * 1.15 + colors.core[channel] * core;
      pixels[offset + 3] = Math.min(1, lit + rim * .92 + core) * 255;
    }
    ctx.putImageData(buffer, 0, 0);
    const cutout = 1 - smoothstep(.88, .98, progress);
    if (cutout > .01 && metrics.width && metrics.height) {
      const { left, top, iconWidth, iconHeight, radius } = metrics;
      ctx.save();
      ctx.scale(width / metrics.width, height / metrics.height);
      ctx.globalAlpha = cutout;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.shadowColor = '#000';
      ctx.shadowBlur = 2;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(left, top, iconWidth, iconHeight, radius);
      else ctx.rect(left, top, iconWidth, iconHeight);
      ctx.fill();
      ctx.restore();
    }
  }

  function settle() {
    if (frame !== undefined) {
      host.cancelAnimationFrame(frame);
      frame = undefined;
    }
    resize?.disconnect();
    resize = undefined;
    if (canvas.hidden) return;
    context?.clearRect(0, 0, width, height);
    canvas.hidden = true;
    delete card.dataset.charging;
    delete card.dataset.chargeRim;
    progress = target;
  }

  function play(active: boolean) {
    if (!canAnimate()) { settle(); return; }
    if (context === undefined) context = canvas.getContext('2d');
    if (!context) return;
    const ctx = context, buffer = image ??= ctx.createImageData(width, height);
    const wasRunning = frame !== undefined;
    target = active ? 1 : 0;
    if (!wasRunning) progress = 1 - target;
    if (wasRunning && progress === target) { settle(); return; }
    if (active && progress < .001) field = createField(seed += 13.7);
    const noise = field ??= createField(seed);

    function paint() {
      const rim = target === 1 && progress >= .65;
      if (card.hasAttribute('data-charge-rim') !== rim) card.toggleAttribute('data-charge-rim', rim);
      draw(ctx, buffer, noise);
    }
    function tick(now: number) {
      if (!canAnimate()) { settle(); return; }
      const elapsed = Math.max(0, Math.min(50, now - lastTime));
      lastTime = now;
      progress = target ? Math.min(1, progress + elapsed / enableDuration) : Math.max(0, progress - elapsed / disableDuration);
      if (progress === target) { settle(); return; }
      paint();
      frame = host.requestAnimationFrame(tick);
    }

    if (wasRunning) host.cancelAnimationFrame(frame!);
    else {
      canvas.hidden = false;
      card.dataset.charging = '';
      measure();
      if (host.ResizeObserver) {
        resize = new host.ResizeObserver(measure);
        resize.observe(canvas);
        resize.observe(badge);
      }
    }
    paint();
    lastTime = host.performance.now();
    frame = host.requestAnimationFrame(tick);
  }

  return { play, settle };
}
