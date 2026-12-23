// Live screen textures (adapted from CareerSim scene/textures.ts drawPcMonitorScreen /
// drawSlideToCanvas): the active presenter slide or the workstation's current app is mirrored onto
// the cartridge's screenMountPropId every time it changes.

export type ScreenPalette = { primary: string; secondary: string; accent: string };

export type ScreenContent =
  | { kind: 'task'; title: string; instruction: string; station: string; done: number; total: number; palette: ScreenPalette }
  | { kind: 'slide'; deckTitle: string; heading: string; bullets: string[]; index: number; total: number; palette?: ScreenPalette }
  | { kind: 'desktop'; skin: string; title: string; lines: string[]; palette?: ScreenPalette }
  | { kind: 'idle'; label: string; palette?: ScreenPalette };

const SKIN_BG: Record<string, [string, string]> = {
  windows: ['#1e3a8a', '#0b1636'],
  macos: ['#a66fb5', '#161a3a'],
  ubuntu: ['#e95420', '#2c001e'],
};

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

export function drawScreen(canvas: HTMLCanvasElement, content: ScreenContent): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  const pal = content.palette ?? { primary: '#2563EB', secondary: '#059669', accent: '#EA580C' };
  if (content.kind === 'task') {
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, pal.primary);
    bg.addColorStop(1, pal.secondary);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(5, 16, 30, .64)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = pal.accent;
    ctx.fillRect(48, 52, 12, 36);
    ctx.fillStyle = '#fff';
    ctx.font = '700 32px Inter, sans-serif';
    ctx.fillText(content.station.toUpperCase(), 84, 82, 640);
    ctx.fillText(content.done + ' / ' + content.total, W - 184, 82);
    ctx.font = '700 58px Inter, sans-serif';
    const lines = wrap(ctx, content.title, W - 100);
    lines.slice(0, 3).forEach((line, i) => ctx.fillText(line, 48, 178 + i * 68, W - 96));
    ctx.font = '32px Inter, sans-serif';
    wrap(ctx, content.instruction, W - 100).slice(0, 3).forEach((line, i) => ctx.fillText(line, 48, 390 + i * 40, W - 96));
    ctx.fillStyle = '#ffffff40';
    ctx.fillRect(48, H - 58, W - 96, 12);
    ctx.fillStyle = pal.accent;
    ctx.fillRect(48, H - 58, (W - 96) * content.done / content.total, 12);
    return;
  }
  if (content.kind === 'slide') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = pal.primary;
    ctx.fillRect(0, 0, W, 16);
    ctx.fillStyle = pal.accent;
    ctx.fillRect(0, 16, W, 4);
    ctx.fillStyle = pal.primary;
    ctx.font = '700 22px Inter, sans-serif';
    ctx.fillText(content.deckTitle.slice(0, 60), 56, 62);
    ctx.fillStyle = '#111111';
    ctx.font = '700 52px "Source Serif 4", Georgia, serif';
    let y = 142;
    for (const l of wrap(ctx, content.heading, W - 112).slice(0, 2)) {
      ctx.fillText(l, 56, y);
      y += 62;
    }
    ctx.font = '32px Inter, sans-serif';
    y += 10;
    content.bullets.slice(0, 5).forEach((b, idx) => {
      const lines = wrap(ctx, b, W - 160);
      ctx.fillStyle = idx % 2 === 0 ? pal.secondary : pal.accent;
      ctx.beginPath();
      ctx.arc(70, y - 11, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1f2937';
      for (const l of lines.slice(0, 2)) {
        ctx.fillText(l, 92, y);
        y += 42;
      }
      y += 10;
    });
    ctx.fillStyle = pal.secondary;
    ctx.fillRect(0, H - 6, W, 6);
    ctx.fillStyle = pal.primary;
    ctx.font = '600 20px "JetBrains Mono", monospace';
    ctx.fillText(`${content.index + 1} / ${content.total}`, W - 110, H - 24);
    return;
  }
  if (content.kind === 'desktop') {
    const [a, b] = content.palette ? [pal.primary, pal.secondary] : SKIN_BG[content.skin] ?? [pal.primary, pal.secondary];
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, a);
    g.addColorStop(1, b);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(250,250,252,0.96)';
    ctx.beginPath();
    ctx.roundRect(70, 60, W - 140, H - 150, 14);
    ctx.fill();
    ctx.fillStyle = pal.primary;
    ctx.fillRect(70, 60, W - 140, 10);
    ctx.fillStyle = pal.accent;
    ctx.fillRect(70, 70, 10, H - 160);
    ctx.fillStyle = '#111';
    ctx.font = '600 24px Inter, sans-serif';
    ctx.fillText(content.title.slice(0, 54), 100, 106);
    ctx.font = '22px "JetBrains Mono", monospace';
    ctx.fillStyle = '#1f2937';
    let y = 158;
    for (const line of content.lines.slice(0, 9)) {
      ctx.fillText(line.slice(0, 64), 104, y);
      y += 34;
    }
    ctx.fillStyle = pal.primary;
    ctx.fillRect(0, H - 54, W, 54);
    return;
  }
  const ig = ctx.createLinearGradient(0, 0, W, H);
  ig.addColorStop(0, pal.primary);
  ig.addColorStop(0.55, '#0f172a');
  ig.addColorStop(1, pal.secondary);
  ctx.fillStyle = ig;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(11, 13, 18, 0.55)';
  ctx.fillRect(36, 36, W - 72, H - 72);
  ctx.fillStyle = pal.accent;
  ctx.fillRect(36, 36, W - 72, 10);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 34px Inter, sans-serif';
  ctx.textAlign = 'center';
  const idleLines = wrap(ctx, content.label, W - 140).slice(0, 3);
  const startY = H / 2 - ((idleLines.length - 1) * 44) / 2;
  idleLines.forEach((l, idx) => ctx.fillText(l, W / 2, startY + idx * 44));
  ctx.textAlign = 'start';
}
