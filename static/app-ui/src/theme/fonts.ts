// Self-hosted open-source fonts (SIL OFL 1.1) from public/fonts, resolved against document.baseURI
// because Forge serves Custom UI from a sub-path. No proprietary fonts are bundled.
export const asset = (rel: string) => new URL(rel.replace(/^\//, './'), document.baseURI).href;

export function installFonts(): void {
  const faces: Array<[string, string, string]> = [
    ['Source Serif 4', 'fonts/SourceSerif4-Variable.woff2', '200 900'],
    ['Inter', 'fonts/Inter-Variable.woff2', '100 900'],
    ['JetBrains Mono', 'fonts/JetBrainsMono-Variable.woff2', '100 800'],
  ];
  const style = document.createElement('style');
  style.textContent = faces
    .map(([family, file, weight]) => `@font-face{font-family:'${family}';src:url('${asset(file)}') format('woff2');font-weight:${weight};font-style:normal;font-display:swap;}`)
    .join('\n');
  document.head.appendChild(style);
}
