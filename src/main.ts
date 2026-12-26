import { QinglanGameWorld } from './gameplay/gameWorld';

function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  if (!canvas) return;

  // Verify WebGL2 support with clear user fallback (DSH F3)
  const testGl = canvas.getContext('webgl2');
  if (!testGl) {
    document.body.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:center;height:100vh;background:#102433;color:#f5f2ea;padding:24px;text-align:center;font-family:sans-serif;">
        <div>
          <h1 style="margin-bottom:12px;">《青岚浮屿》需要 WebGL2 支持</h1>
          <p style="opacity:0.8;">请使用最新版本的 Chrome / Edge / Safari 浏览器打开本页面。</p>
        </div>
      </div>
    `;
    return;
  }

  new QinglanGameWorld(canvas);
}

bootstrap();
