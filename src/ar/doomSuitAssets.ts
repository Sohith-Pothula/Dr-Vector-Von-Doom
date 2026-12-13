/**
 * Loads the Cathedral Throne Room background texture for the AR environment shift.
 */

export interface DoomSuitAssets {
  ready: boolean;
  throneBg: HTMLCanvasElement;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return [c, ctx];
}

function buildThroneBackground(img6f4: HTMLImageElement, imgF6a: HTMLImageElement): HTMLCanvasElement {
  const w = 1280;
  const h = 720;
  const [c, ctx] = createCanvas(w, h);

  const scale = Math.max(w / img6f4.width, h / img6f4.height);
  const dw = img6f4.width * scale;
  const dh = img6f4.height * scale;
  ctx.drawImage(img6f4, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);

  const throneMask = ctx.createRadialGradient(w * 0.5, h * 0.42, 10, w * 0.5, h * 0.44, 155);
  throneMask.addColorStop(0, 'rgba(6, 14, 10, 0.86)');
  throneMask.addColorStop(0.6, 'rgba(6, 14, 10, 0.45)');
  throneMask.addColorStop(1, 'rgba(6, 14, 10, 0)');
  ctx.fillStyle = throneMask;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.globalCompositeOperation = 'screen';
  ctx.drawImage(imgF6a, 0, imgF6a.height * 0.65, imgF6a.width, imgF6a.height * 0.35, 0, h * 0.62, w, h * 0.38);
  ctx.restore();

  return c;
}

let cachedAssets: DoomSuitAssets | null = null;
let loadingPromise: Promise<DoomSuitAssets> | null = null;

export async function loadDoomSuitAssets(): Promise<DoomSuitAssets> {
  if (cachedAssets) return cachedAssets;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    const [imgF6a, img6f4] = await Promise.all([
      loadImage('/assets/aistudio/image_f6a61071.png'),
      loadImage('/assets/aistudio/image_6f42dc0b.png'),
    ]);

    const assets: DoomSuitAssets = {
      ready: true,
      throneBg: buildThroneBackground(img6f4, imgF6a),
    };

    cachedAssets = assets;
    return assets;
  })();

  return loadingPromise;
}
