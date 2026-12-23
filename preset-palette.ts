// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

export const presetPalette = `
  --mm-bg:#12101b;
  --mm-chrome:#1b1728;
  --mm-panel:#1b1728;
  --mm-card:#1b1728;
  --mm-tonal:rgba(167,139,250,.14);
  --mm-line:rgba(196,170,255,.18);
  --mm-line-strong:rgba(196,170,255,.52);
  --mm-text:#fbf7ff;
  --mm-muted:#d1c0ea;
  --mm-accent:#a78bfa;
  --mm-primary:#8d5bd3;
  --mm-primary-end:#8050c2;
  --mm-primary-ink:#ffffff;
  --mm-bridge:#7656af;
  --mm-off:#655981;
  --mm-knob:#fdfbff;
  --mm-success:#98ffc1;
`;

/** Theme tokens used by both the preset-home entry and its settings layer. */
export const workflowPalettes = {
  director: `
    --mm-bg:#0e1522;
    --mm-chrome:#152033;
    --mm-panel:#152033;
    --mm-card:#152033;
    --mm-line:rgba(125,180,255,.20);
    --mm-line-strong:rgba(125,180,255,.52);
    --mm-accent:#60a5fa;
    --mm-tonal:rgba(96,165,250,.14);
    --mm-text:#edf4ff;
    --mm-muted:#b0c2de;
    --mm-off:#4b607c;
  `,
  polisher: `
    --mm-bg:#1b111a;
    --mm-chrome:#261824;
    --mm-panel:#261824;
    --mm-card:#261824;
    --mm-line:rgba(244,160,206,.20);
    --mm-line-strong:rgba(244,160,206,.52);
    --mm-accent:#f472b6;
    --mm-tonal:rgba(244,114,182,.14);
    --mm-text:#fff1f8;
    --mm-muted:#dfb9cc;
    --mm-off:#79586e;
  `,
};
