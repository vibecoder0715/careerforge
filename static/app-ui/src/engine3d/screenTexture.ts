// Live screen textures (adapted from CareerSim scene/textures.ts drawPcMonitorScreen /
// drawSlideToCanvas): the active presenter slide or the workstation's current app is mirrored onto
// the cartridge's screenMountPropId every time it changes.

export type ScreenContent =
  | { kind: 'slide'; deckTitle: string; heading: string; bullets: string[]; index: number; total: number }
  | { kind: 'desktop'; skin: string; title: string; lines: string[] }
  | { kind: 'idle'; label: string };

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
  if (content.kind === 'slide') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, 10);
    ctx.fillStyle = '#66371F';
    ctx.font = '600 22px Inter, sans-serif';
    ctx.fillText(content.deckTitle.slice(0, 60), 56, 58);
    ctx.fillStyle = '#111111';
    ctx.font = '700 52px "Source Serif 4", Georgia, serif';
    let y = 140;
    for (const l of wrap(ctx, content.heading, W - 112).slice(0, 2)) {
      ctx.fillText(l, 56, y);
      y += 62;
    }
    ctx.font = '32px Inter, sans-serif';
    ctx.fillStyle = '#262626';
    y += 10;
    for (const b of content.bullets.slice(0, 5)) {
      const lines = wrap(ctx, b, W - 160);
      ctx.beginPath();
      ctx.arc(70, y - 11, 6, 0, Math.PI * 2);
      ctx.fill();
      for (const l of lines.slice(0, 2)) {
        ctx.fillText(l, 92, y);
        y += 42;
      }
      y += 10;
    }
    ctx.fillStyle = '#737373';
    ctx.font = '20px "JetBrains Mono", monospace';
    ctx.fillText(`${content.index + 1} / ${content.total}`, W - 110, H - 30);
    return;
  }
  if (content.kind === 'desktop') {
    const [a, b] = SKIN_BG[content.skin] ?? SKIN_BG.windows!;
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, a);
    g.addColorStop(1, b);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(250,250,252,0.96)';
    ctx.beginPath();
    ctx.roundRect(70, 60, W - 140, H - 150, 14);
    ctx.fill();
    ctx.fillStyle = '#e8eaef';
    ctx.fillRect(70, 60, W - 140, 46);
    ctx.fillStyle = '#111';
    ctx.font = '600 24px Inter, sans-serif';
    ctx.fillText(content.title.slice(0, 54), 96, 92);
    ctx.font = '22px "JetBrains Mono", monospace';
    ctx.fillStyle = '#333';
    let y = 150;
    for (const line of content.lines.slice(0, 9)) {
      ctx.fillText(line.slice(0, 64), 100, y);
      y += 34;
    }
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, H - 54, W, 54);
    return;
  }
  ctx.fillStyle = '#0b0d12';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#9ca3af';
  ctx.font = '600 30px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(content.label, W / 2, H / 2);
  ctx.textAlign = 'start';
}
