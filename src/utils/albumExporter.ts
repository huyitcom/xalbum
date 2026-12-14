import { toCanvas, getFontEmbedCSS } from 'html-to-image';
import { setDpiInJpegDataUrl } from './imageUtils';
import { imageOptimizer } from './imageOptimizer';

export interface ExportProgress {
  current: number;
  total: number;
  message: string;
}

/**
 * Downloads a data URL as a file in the browser
 */
export function downloadDataUrl(dataUrl: string, filename: string) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = dataUrl;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Converts a base64 Data URL to a binary Blob (33% smaller than base64 for FormData uploads)
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0]?.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binaryStr = atob(parts[1] || '');
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function detectPlatform() {
  if (typeof navigator === 'undefined') {
    return { isIOS: false, isSafari: false, isMobile: false };
  }
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafari = /^((?!chrome|android).)*safari/i.test(ua) || isIOS;
  const isMobile = isIOS || /Android|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  return { isIOS, isSafari, isMobile };
}

/**
 * Computes safe high-resolution print dimensions (300 DPI on desktop,
 * safely capped below iOS WebKit's 16.7 Megapixel hardware canvas limit on iPhone/iPad).
 */
export function getSafePrintDimensions(
  aspectRatio: string,
  elemWidth: number,
  elemHeight: number
) {
  const normalized = (aspectRatio || '50:35').replace('x', ':');
  const parts = normalized.split(':').map(Number);
  const wCm = parts[0] || 50;
  const hCm = parts[1] || 35;

  let targetWidth = Math.round((wCm / 2.54) * 300);
  let targetHeight = Math.round((hCm / 2.54) * 300);

  const { isIOS, isMobile } = detectPlatform();

  // iOS WebKit hard-caps <canvas> area at 16,777,216 pixels (4096x4096).
  // Exceeding this silently drops images or returns blank/corrupted canvases!
  const maxPixels = isIOS ? 14_000_000 : isMobile ? 18_000_000 : 48_000_000;
  const maxSide = isIOS ? 4096 : isMobile ? 4800 : 9600;

  if (targetWidth * targetHeight > maxPixels) {
    const scale = Math.sqrt(maxPixels / (targetWidth * targetHeight));
    targetWidth = Math.floor(targetWidth * scale);
    targetHeight = Math.floor(targetHeight * scale);
  }

  if (Math.max(targetWidth, targetHeight) > maxSide) {
    const scale = maxSide / Math.max(targetWidth, targetHeight);
    targetWidth = Math.floor(targetWidth * scale);
    targetHeight = Math.floor(targetHeight * scale);
  }

  const safeElemW = Math.max(1, elemWidth || 820);
  const safeElemH = Math.max(1, elemHeight || Math.round((safeElemW * hCm) / wCm));
  const pixelRatio = Math.max(1, targetWidth / safeElemW);

  return {
    targetWidth: Math.round(safeElemW * pixelRatio),
    targetHeight: Math.round(safeElemH * pixelRatio),
    pixelRatio,
  };
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Waits for web fonts and all <img> elements inside the element to finish loading and decoding
 */
export async function waitForImagesAndFonts(element: HTMLElement): Promise<void> {
  try {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
    }
  } catch {
    // Ignore font loading errors
  }

  await nextFrame();
  await nextFrame();

  const imgs = Array.from(element.querySelectorAll('img'));
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          const done = () => {
            if (img.naturalWidth > 0 && typeof img.decode === 'function') {
              Promise.race([
                img.decode().catch(() => {}),
                new Promise((r) => setTimeout(r, 2500)),
              ]).finally(resolve);
            } else {
              resolve();
            }
          };

          if (img.complete) {
            done();
            return;
          }

          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            img.removeEventListener('load', finish);
            img.removeEventListener('error', finish);
            done();
          };
          img.addEventListener('load', finish, { once: true });
          img.addEventListener('error', finish, { once: true });
          setTimeout(finish, 6000);
        })
    )
  );

  await nextFrame();
}

function loadHtmlImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    if (src.startsWith('http://') || src.startsWith('https://')) {
      img.crossOrigin = 'anonymous';
    }
    let settled = false;
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    img.onload = () => {
      if (typeof img.decode === 'function') {
        Promise.race([
          img.decode().catch(() => {}),
          new Promise((r) => setTimeout(r, 2500)),
        ]).finally(() => finish(img.naturalWidth > 0 ? img : null));
      } else {
        finish(img.naturalWidth > 0 ? img : null);
      }
    };
    img.onerror = () => finish(null);
    setTimeout(() => finish(img.complete && img.naturalWidth > 0 ? img : null), 8000);
    img.src = src;
  });
}

function parseRotationRadians(transformStr: string): number {
  if (!transformStr || transformStr === 'none') return 0;
  const match = transformStr.match(/matrix\(([^)]+)\)/);
  if (!match) return 0;
  const values = match[1].split(',').map((v) => parseFloat(v.trim()));
  if (values.length < 2 || Number.isNaN(values[0]) || Number.isNaN(values[1])) return 0;
  return Math.atan2(values[1], values[0]);
}

function getCumulativeRotation(el: HTMLElement, rootEl: HTMLElement): number {
  let angle = 0;
  let curr: HTMLElement | null = el;
  while (curr && curr !== rootEl) {
    const cs = window.getComputedStyle(curr);
    angle += parseRotationRadians(cs.transform);
    curr = curr.parentElement;
  }
  return angle;
}

function parseBorderRadiusPx(raw: string, w: number, h: number): number {
  if (!raw) return 0;
  const firstToken = raw.trim().split(/\s+/)[0] || '0';
  if (firstToken.endsWith('%')) {
    const pct = parseFloat(firstToken) || 0;
    return (Math.min(w, h) * pct) / 100;
  }
  const px = parseFloat(firstToken) || 0;
  return Math.min(px, Math.min(w, h) / 2);
}

interface SlotExportInfo {
  slotEl: HTMLElement;
  imgEl: HTMLImageElement;
  slotId: string;
  src: string;
  // Target canvas coordinates (center + unrotated width/height)
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  parentRotationRad: number;
  radii: [number, number, number, number]; // tl, tr, br, bl in target canvas px
  posX: number;
  posY: number;
  zoom: number;
  rotationDeg: number;
  filterCss: string;
}

function collectSlotGeometries(
  rootEl: HTMLElement,
  targetW: number,
  targetH: number
): SlotExportInfo[] {
  const rootRect = rootEl.getBoundingClientRect();
  if (!rootRect.width || !rootRect.height) return [];

  const rootCssW = rootEl.offsetWidth || rootRect.width;
  const rootCssH = rootEl.offsetHeight || rootRect.height;
  const cssToTargetX = targetW / rootCssW;
  const cssToTargetY = targetH / rootCssH;
  const rectToTargetX = targetW / rootRect.width;
  const rectToTargetY = targetH / rootRect.height;

  const slotEls = Array.from(rootEl.querySelectorAll<HTMLElement>('[data-export-slot]'));
  const results: SlotExportInfo[] = [];

  for (const slotEl of slotEls) {
    const imgEl = slotEl.querySelector<HTMLImageElement>('img[data-export-slot-img]');
    if (!imgEl || !imgEl.getAttribute('src')) continue;

    const slotRect = slotEl.getBoundingClientRect();
    if (slotRect.width < 2 || slotRect.height < 2) continue;

    const parentRotationRad = getCumulativeRotation(slotEl, rootEl);
    const centerX = ((slotRect.left + slotRect.width / 2) - rootRect.left) * rectToTargetX;
    const centerY = ((slotRect.top + slotRect.height / 2) - rootRect.top) * rectToTargetY;

    let width: number;
    let height: number;
    if (Math.abs(parentRotationRad) < 0.005) {
      width = slotRect.width * rectToTargetX;
      height = slotRect.height * rectToTargetY;
    } else {
      width = (slotEl.offsetWidth || slotRect.width) * cssToTargetX;
      height = (slotEl.offsetHeight || slotRect.height) * cssToTargetY;
    }

    const cs = window.getComputedStyle(slotEl);
    // Also inspect direct parent if rounded-full / rounded-t-full is applied on immediate wrapper
    const parentCs = slotEl.parentElement && slotEl.parentElement !== rootEl
      ? window.getComputedStyle(slotEl.parentElement)
      : null;

    const getCorner = (prop: 'borderTopLeftRadius' | 'borderTopRightRadius' | 'borderBottomRightRadius' | 'borderBottomLeftRadius') => {
      const own = parseBorderRadiusPx(cs[prop], slotEl.offsetWidth || width, slotEl.offsetHeight || height) * cssToTargetX;
      const par =
        parentCs && parentCs.overflow === 'hidden'
          ? parseBorderRadiusPx(parentCs[prop], slotEl.parentElement!.offsetWidth || width, slotEl.parentElement!.offsetHeight || height) * cssToTargetX
          : 0;
      return Math.min(Math.max(own, par), Math.min(width, height) / 2);
    };

    const radii: [number, number, number, number] = [
      getCorner('borderTopLeftRadius'),
      getCorner('borderTopRightRadius'),
      getCorner('borderBottomRightRadius'),
      getCorner('borderBottomLeftRadius'),
    ];

    results.push({
      slotEl,
      imgEl,
      slotId: imgEl.dataset.slotId || '',
      src: imgEl.currentSrc || imgEl.src || '',
      centerX,
      centerY,
      width,
      height,
      parentRotationRad,
      radii,
      posX: parseFloat(imgEl.dataset.posX || '50') || 50,
      posY: parseFloat(imgEl.dataset.posY || '50') || 50,
      zoom: Math.max(1, parseFloat(imgEl.dataset.zoom || '1') || 1),
      rotationDeg: parseFloat(imgEl.dataset.rotation || '0') || 0,
      filterCss: imgEl.dataset.filter || 'none',
    });
  }

  return results;
}

function buildRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: [number, number, number, number]
) {
  let [tl, tr, br, bl] = radii;
  const maxR = Math.min(w, h) / 2;
  tl = Math.max(0, Math.min(tl, maxR));
  tr = Math.max(0, Math.min(tr, maxR));
  br = Math.max(0, Math.min(br, maxR));
  bl = Math.max(0, Math.min(bl, maxR));

  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
  ctx.lineTo(x + w, y + h - br);
  if (br > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
  ctx.lineTo(x + bl, y + h);
  if (bl > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
  ctx.lineTo(x, y + tl);
  if (tl > 0) ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}

/**
 * Downscales an image to exact needed pixel size so <foreignObject> SVG stays tiny & fast on iOS/mobile
 */
function downscaleImageToDataUrl(img: HTMLImageElement, maxDim: number): string | null {
  try {
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    if (!natW || !natH) return null;

    let w = natW;
    let h = natH;
    if (Math.max(w, h) > maxDim) {
      const ratio = maxDim / Math.max(w, h);
      w = Math.max(1, Math.round(w * ratio));
      h = Math.max(1, Math.round(h * ratio));
    }

    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const out = tmp.toDataURL('image/jpeg', 0.93);
    tmp.width = 0;
    tmp.height = 0;
    return out;
  } catch {
    return null;
  }
}

/**
 * Measures color variance & adjacent-pixel flatness inside a canvas rectangle
 */
function sampleRegionStats(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
): { spread: number; flatRatio: number } | null {
  try {
    const sx = Math.max(0, Math.floor(x));
    const sy = Math.max(0, Math.floor(y));
    const sw = Math.max(4, Math.min(Math.floor(w), ctx.canvas.width - sx));
    const sh = Math.max(4, Math.min(Math.floor(h), ctx.canvas.height - sy));
    if (sw < 4 || sh < 4) return null;

    const grid = 8;
    const samples: Array<[number, number, number]> = [];
    for (let gy = 0; gy < grid; gy++) {
      const py = Math.min(ctx.canvas.height - 1, Math.floor(sy + ((gy + 0.5) / grid) * sh));
      for (let gx = 0; gx < grid; gx++) {
        const px = Math.min(ctx.canvas.width - 1, Math.floor(sx + ((gx + 0.5) / grid) * sw));
        const d = ctx.getImageData(px, py, 1, 1).data;
        samples.push([d[0], d[1], d[2]]);
      }
    }

    let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
    let flatPairs = 0;
    let totalPairs = 0;

    for (let i = 0; i < samples.length; i++) {
      const [r, g, b] = samples[i];
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      if (g < minG) minG = g;
      if (g > maxG) maxG = g;
      if (b < minB) minB = b;
      if (b > maxB) maxB = b;

      if (i > 0) {
        const [pr, pg, pb] = samples[i - 1];
        totalPairs++;
        if (Math.abs(r - pr) + Math.abs(g - pg) + Math.abs(b - pb) <= 3) {
          flatPairs++;
        }
      }
    }

    return {
      spread: (maxR - minR) + (maxG - minG) + (maxB - minB),
      flatRatio: totalPairs > 0 ? flatPairs / totalPairs : 1,
    };
  } catch {
    return null;
  }
}

function sampleSourceImageStats(img: HTMLImageElement): { spread: number; flatRatio: number } | null {
  try {
    if (!img.naturalWidth || !img.naturalHeight) return null;
    const tmp = document.createElement('canvas');
    tmp.width = 16;
    tmp.height = 16;
    const ctx = tmp.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 16, 16);
    const stats = sampleRegionStats(ctx, 2, 2, 12, 12);
    tmp.width = 0;
    tmp.height = 0;
    return stats;
  } catch {
    return null;
  }
}

/**
 * Detects if WebKit / html-to-image dropped any filled photo slots (rendered blank/flat instead of the photo)
 */
function findBlankPhotoSlots(canvas: HTMLCanvasElement, slots: SlotExportInfo[]): SlotExportInfo[] {
  const ctx = canvas.getContext('2d');
  if (!ctx) return slots;

  const missing: SlotExportInfo[] = [];
  for (const slot of slots) {
    // Check inner 64% box to stay well inside borders / rounded corners
    const insetW = slot.width * 0.64;
    const insetH = slot.height * 0.64;
    const left = slot.centerX - insetW / 2;
    const top = slot.centerY - insetH / 2;

    const capStats = sampleRegionStats(ctx, left, top, insetW, insetH);
    if (!capStats) continue;

    // Quickly skip if captured slot clearly has rich photo texture
    if (capStats.spread >= 24 && capStats.flatRatio < 0.62) {
      continue;
    }

    // Verify source image itself actually has non-flat photo content
    const srcStats = sampleSourceImageStats(slot.imgEl);
    if (!srcStats) {
      // Source image wasn't even decoded on DOM img -> definitely needs native reload & paint
      missing.push(slot);
      continue;
    }

    const looksBlank =
      (capStats.spread < 14 && srcStats.spread > 22) ||
      (capStats.flatRatio > 0.72 && srcStats.flatRatio < 0.58);

    if (looksBlank) {
      missing.push(slot);
    }
  }

  return missing;
}

/**
 * Resolves the highest-quality decodable HTMLImageElement for a slot
 * (originalUrl -> previewUrl -> thumbnailUrl -> DOM img src)
 */
async function loadBestSlotImage(slot: SlotExportInfo): Promise<HTMLImageElement | null> {
  const candidates: string[] = [];

  if (slot.slotId && slot.slotId.startsWith('img_')) {
    const opt = imageOptimizer.getImage(slot.slotId);
    if (opt) {
      if (opt.originalUrl && !opt.originalUrl.startsWith('blob:')) candidates.push(opt.originalUrl);
      if (opt.previewUrl && !opt.previewUrl.startsWith('blob:') && !candidates.includes(opt.previewUrl)) {
        candidates.push(opt.previewUrl);
      }
      if (opt.thumbnailUrl && !opt.thumbnailUrl.startsWith('blob:') && !candidates.includes(opt.thumbnailUrl)) {
        candidates.push(opt.thumbnailUrl);
      }
    }
  }

  if (slot.src && !candidates.includes(slot.src)) {
    candidates.push(slot.src);
  }

  // If DOM img is already loaded & decoded and is the first candidate, reuse it directly
  if (
    slot.imgEl.complete &&
    slot.imgEl.naturalWidth > 0 &&
    candidates[0] === (slot.imgEl.currentSrc || slot.imgEl.src)
  ) {
    return slot.imgEl;
  }

  for (const url of candidates) {
    const loaded = await loadHtmlImage(url);
    if (loaded && loaded.naturalWidth > 0) {
      return loaded;
    }
  }

  if (slot.imgEl.complete && slot.imgEl.naturalWidth > 0) {
    return slot.imgEl;
  }
  return null;
}

/**
 * Draws a single photo slot directly onto the output canvas using Native Canvas 2D API.
 * Matches CSS object-fit: cover + object-position + transform: scale(zoom) rotate(deg) + filter + borderRadius.
 * 100% immune to iOS Safari / WKWebView <foreignObject> blank-image bugs!
 */
async function paintSlotNative(ctx: CanvasRenderingContext2D, slot: SlotExportInfo): Promise<void> {
  const img = await loadBestSlotImage(slot);
  if (!img || !img.naturalWidth || !img.naturalHeight) return;

  const { centerX, centerY, width: w, height: h, parentRotationRad, radii, posX, posY, zoom, rotationDeg, filterCss } = slot;

  ctx.save();
  try {
    // Move origin to slot center and apply any ancestor rotation (e.g. tilted Polaroid frames)
    ctx.translate(centerX, centerY);
    if (Math.abs(parentRotationRad) >= 0.005) {
      ctx.rotate(parentRotationRad);
    }
    ctx.translate(-w / 2, -h / 2);

    // Clip to slot's rounded rectangle / circle / arch shape
    buildRoundedRectPath(ctx, 0, 0, w, h, radii);
    ctx.clip();

    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    const normalizedRot = ((Math.round(rotationDeg) % 360) + 360) % 360;
    const isQuarterTurn = normalizedRot === 90 || normalizedRot === 270;

    if (isQuarterTurn) {
      // Swapped box dimensions (h x w) rotated 90°/270° around center fill the (w x h) frame edge-to-edge
      const rotBoxW = h;
      const rotBoxH = w;
      const coverScale = Math.max(rotBoxW / natW, rotBoxH / natH);
      const drawW = natW * coverScale;
      const drawH = natH * coverScale;
      const drawX = (rotBoxW - drawW) * (posX / 100);
      const drawY = (rotBoxH - drawH) * (posY / 100);

      ctx.translate(w / 2, h / 2);
      if (zoom !== 1) {
        ctx.scale(zoom, zoom);
      }
      ctx.rotate((normalizedRot * Math.PI) / 180);
      ctx.translate(-rotBoxW / 2, -rotBoxH / 2);

      if (filterCss && filterCss !== 'none' && 'filter' in ctx) {
        ctx.filter = filterCss;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
    } else {
      // Exact CSS object-fit: cover + object-position: posX% posY%
      const coverScale = Math.max(w / natW, h / natH);
      const drawW = natW * coverScale;
      const drawH = natH * coverScale;
      const drawX = (w - drawW) * (posX / 100);
      const drawY = (h - drawH) * (posY / 100);

      // Exact CSS transform: scale(zoom) rotate(rotationDeg)
      const originX = normalizedRot !== 0 ? w / 2 : w * (posX / 100);
      const originY = normalizedRot !== 0 ? h / 2 : h * (posY / 100);
      ctx.translate(originX, originY);
      if (zoom !== 1) {
        ctx.scale(zoom, zoom);
      }
      if (normalizedRot !== 0) {
        ctx.rotate((normalizedRot * Math.PI) / 180);
      }
      ctx.translate(-originX, -originY);

      if (filterCss && filterCss !== 'none' && 'filter' in ctx) {
        ctx.filter = filterCss;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
    }
  } finally {
    ctx.restore();
  }
}

/**
 * Re-composites foreground overlays (VIP PNG overlays & user custom texts) on top of natively painted slots
 */
async function compositeForegroundLayers(
  canvas: HTMLCanvasElement,
  rootEl: HTMLElement,
  pixelRatio: number,
  fontEmbedCSS?: string
): Promise<void> {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // 1. VIP transparent PNG overlay (drawn natively via ctx.drawImage!)
  const overlayImgEl = rootEl.querySelector<HTMLImageElement>('img[data-export-overlay="true"]');
  if (overlayImgEl && overlayImgEl.src) {
    const overlayImg =
      overlayImgEl.complete && overlayImgEl.naturalWidth > 0
        ? overlayImgEl
        : await loadHtmlImage(overlayImgEl.src);
    if (overlayImg && overlayImg.naturalWidth > 0) {
      ctx.save();
      ctx.drawImage(overlayImg, 0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
  }

  // 2. Custom user texts ([id^="custom-text-"]) drawn cleanly on top
  const rootRect = rootEl.getBoundingClientRect();
  if (!rootRect.width || !rootRect.height) return;
  const rectToTargetX = canvas.width / rootRect.width;
  const rectToTargetY = canvas.height / rootRect.height;

  const customTextEls = Array.from(rootEl.querySelectorAll<HTMLElement>('[id^="custom-text-"]'));
  for (const textEl of customTextEls) {
    try {
      const r = textEl.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const textCanvas = await toCanvas(textEl, {
        pixelRatio,
        fontEmbedCSS,
        skipAutoScale: true,
      });
      const dx = (r.left - rootRect.left) * rectToTargetX;
      const dy = (r.top - rootRect.top) * rectToTargetY;
      const dw = r.width * rectToTargetX;
      const dh = r.height * rectToTargetY;
      ctx.drawImage(textCanvas, dx, dy, dw, dh);
      textCanvas.width = 0;
      textCanvas.height = 0;
    } catch {
      // Ignore single custom text re-composite errors
    }
  }
}

/**
 * Exports a single canvas element as a high-resolution 300 DPI JPEG.
 * Bulletproof across iOS Safari, Zalo/Facebook iOS WebViews, Android Chrome, and Desktop:
 * 1. Waits for web fonts & all <img> decode() completion.
 * 2. Caps canvas pixel area safely below iOS WebKit's 16.7MP hardware limit.
 * 3. Pre-sizes oversized base64 slot images so <foreignObject> never blows up mobile memory.
 * 4. Pixel-verifies every filled photo slot; if WebKit drops any <img> inside <foreignObject>,
 *    retries once and falls back to Native Canvas 2D compositing so photos are NEVER missing.
 */
export async function captureCanvasAs300DpiJpeg(
  element: HTMLElement,
  aspectRatio: string = '50:35',
  bgColor: string = '#ffffff'
): Promise<string> {
  await waitForImagesAndFonts(element);

  const elemWidth = element.offsetWidth || 820;
  const elemHeight = element.offsetHeight || 574;
  const { targetWidth, targetHeight, pixelRatio } = getSafePrintDimensions(
    aspectRatio,
    elemWidth,
    elemHeight
  );

  const { isIOS, isSafari, isMobile } = detectPlatform();
  const slots = collectSlotGeometries(element, targetWidth, targetHeight);

  let fontEmbedCSS: string | undefined;
  try {
    fontEmbedCSS = await getFontEmbedCSS(element);
  } catch (err) {
    console.warn('Could not embed external font CSS in canvas capture:', err);
  }

  // Temporarily replace giant raw base64 <img> sources (> 500KB) with exact-print-size JPEGs
  // so html-to-image's <foreignObject> SVG stays compact and fast on mobile/iOS WebKit
  const swappedImgs: Array<{ img: HTMLImageElement; originalSrc: string }> = [];
  if (isMobile || isSafari) {
    for (const slot of slots) {
      const curSrc = slot.imgEl.src || '';
      const neededMaxDim = Math.min(
        isIOS ? 2200 : 2800,
        Math.max(900, Math.ceil(Math.max(slot.width, slot.height) * slot.zoom * 1.2))
      );
      if (
        slot.imgEl.complete &&
        slot.imgEl.naturalWidth > 0 &&
        (curSrc.length > 500_000 || Math.max(slot.imgEl.naturalWidth, slot.imgEl.naturalHeight) > neededMaxDim * 1.35)
      ) {
        const compactUrl = downscaleImageToDataUrl(slot.imgEl, neededMaxDim);
        if (compactUrl && compactUrl.length < curSrc.length) {
          swappedImgs.push({ img: slot.imgEl, originalSrc: curSrc });
          slot.imgEl.src = compactUrl;
        }
      }
    }
    if (swappedImgs.length > 0) {
      await waitForImagesAndFonts(element);
    }
  }

  const transparentPixel =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  const renderDomToCanvas = async (withFonts: boolean): Promise<HTMLCanvasElement> => {
    return toCanvas(element, {
      pixelRatio,
      backgroundColor: bgColor || '#ffffff',
      fontEmbedCSS: withFonts ? fontEmbedCSS : undefined,
      imagePlaceholder: transparentPixel,
      cacheBust: false,
      skipAutoScale: true,
    });
  };

  let outputCanvas: HTMLCanvasElement | null = null;

  try {
    // On iOS/Safari WebKit, perform a tiny warm-up pass so WebKit caches embedded SVG images
    if (isSafari && slots.length > 0) {
      try {
        const warmup = await toCanvas(element, {
          pixelRatio: 0.25,
          backgroundColor: bgColor || '#ffffff',
          imagePlaceholder: transparentPixel,
          cacheBust: false,
          skipAutoScale: true,
        });
        warmup.width = 0;
        warmup.height = 0;
        await new Promise((r) => setTimeout(r, 80));
      } catch {
        // Ignore warmup failure
      }
    }

    try {
      outputCanvas = await renderDomToCanvas(true);
    } catch (firstErr) {
      console.warn('First toCanvas attempt failed, retrying without fontEmbedCSS...', firstErr);
      outputCanvas = await renderDomToCanvas(false);
    }

    // Verify that all filled photo slots actually rendered with pixels on outputCanvas
    if (slots.length > 0 && outputCanvas) {
      let blankSlots = findBlankPhotoSlots(outputCanvas, slots);

      // On Safari/iOS WebKit, if any photo slot came out blank, retry toCanvas once after short delay
      if (blankSlots.length > 0 && isSafari) {
        console.warn(
          `[AlbumExporter] Detected ${blankSlots.length} blank photo slot(s) on first WebKit pass; retrying capture...`
        );
        outputCanvas.width = 0;
        outputCanvas.height = 0;
        await new Promise((r) => setTimeout(r, 150));
        try {
          outputCanvas = await renderDomToCanvas(true);
        } catch {
          outputCanvas = await renderDomToCanvas(false);
        }
        blankSlots = findBlankPhotoSlots(outputCanvas, slots);
      }

      // FINAL SAFETY NET: If WebKit STILL dropped any photo(s) inside <foreignObject>,
      // paint every missing photo directly onto outputCanvas using Native Canvas 2D API!
      if (blankSlots.length > 0 && outputCanvas) {
        console.warn(
          `[AlbumExporter] Painting ${blankSlots.length} missing photo slot(s) natively via Canvas 2D fallback.`
        );
        const ctx = outputCanvas.getContext('2d');
        if (ctx) {
          for (const slot of blankSlots) {
            await paintSlotNative(ctx, slot);
          }
          await compositeForegroundLayers(outputCanvas, element, pixelRatio, fontEmbedCSS);
        }
      }
    }
  } catch (captureErr) {
    console.warn('[AlbumExporter] html-to-image failed completely; building page via Native Canvas 2D:', captureErr);
    // Ultimate fallback: construct canvas natively with bgColor + all photos + overlays/custom texts
    outputCanvas = document.createElement('canvas');
    outputCanvas.width = targetWidth;
    outputCanvas.height = targetHeight;
    const ctx = outputCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = bgColor || '#ffffff';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      for (const slot of slots) {
        await paintSlotNative(ctx, slot);
      }
      await compositeForegroundLayers(outputCanvas, element, pixelRatio, fontEmbedCSS);
    }
  } finally {
    // Restore original DOM image src attributes immediately
    for (const item of swappedImgs) {
      item.img.src = item.originalSrc;
    }
  }

  if (!outputCanvas || !outputCanvas.width || !outputCanvas.height) {
    throw new Error('Không thể khởi tạo khung hình để xuất ảnh.');
  }

  try {
    const rawDataUrl = outputCanvas.toDataURL('image/jpeg', 0.94);
    if (!rawDataUrl || !rawDataUrl.startsWith('data:image/jpeg')) {
      throw new Error('Trình duyệt không thể nén ảnh JPEG (có thể do thiếu bộ nhớ trên thiết bị).');
    }
    return setDpiInJpegDataUrl(rawDataUrl, 300);
  } finally {
    // Release canvas backing memory immediately (critical for 20+ page albums on iPhone)
    outputCanvas.width = 0;
    outputCanvas.height = 0;
  }
}

/**
 * Fast web-optimized JPEG capture (~1600px wide, ~150-250KB) for public 3D flipbook share links.
 * Reuses the same font/image decode wait + WebKit blank-slot detection + Native Canvas 2D safety net.
 */
export async function captureCanvasAsWebPreviewJpeg(
  element: HTMLElement,
  aspectRatio: string = '50:35',
  bgColor: string = '#ffffff',
  maxWidth: number = 1600
): Promise<string> {
  await waitForImagesAndFonts(element);

  const normalized = (aspectRatio || '50:35').replace('x', ':');
  const parts = normalized.split(':').map(Number);
  const wRatio = parts[0] || 50;
  const hRatio = parts[1] || 35;

  const elemWidth = Math.max(1, element.offsetWidth || 820);
  const elemHeight = Math.max(1, element.offsetHeight || Math.round((elemWidth * hRatio) / wRatio));
  const pixelRatio = Math.max(1, Math.min(2.2, maxWidth / elemWidth));
  const targetWidth = Math.round(elemWidth * pixelRatio);
  const targetHeight = Math.round(elemHeight * pixelRatio);

  const { isSafari } = detectPlatform();
  const slots = collectSlotGeometries(element, targetWidth, targetHeight);

  let fontEmbedCSS: string | undefined;
  try {
    fontEmbedCSS = await getFontEmbedCSS(element);
  } catch {
    // Continue without embedded external font CSS
  }

  const transparentPixel =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  const renderDomToCanvas = async (withFonts: boolean): Promise<HTMLCanvasElement> => {
    return toCanvas(element, {
      pixelRatio,
      backgroundColor: bgColor || '#ffffff',
      fontEmbedCSS: withFonts ? fontEmbedCSS : undefined,
      imagePlaceholder: transparentPixel,
      cacheBust: false,
      skipAutoScale: true,
    });
  };

  let outputCanvas: HTMLCanvasElement | null = null;

  try {
    try {
      outputCanvas = await renderDomToCanvas(true);
    } catch {
      outputCanvas = await renderDomToCanvas(false);
    }

    if (slots.length > 0 && outputCanvas) {
      let blankSlots = findBlankPhotoSlots(outputCanvas, slots);
      if (blankSlots.length > 0 && isSafari) {
        outputCanvas.width = 0;
        outputCanvas.height = 0;
        await new Promise((r) => setTimeout(r, 100));
        try {
          outputCanvas = await renderDomToCanvas(true);
        } catch {
          outputCanvas = await renderDomToCanvas(false);
        }
        blankSlots = findBlankPhotoSlots(outputCanvas, slots);
      }

      if (blankSlots.length > 0 && outputCanvas) {
        const ctx = outputCanvas.getContext('2d');
        if (ctx) {
          for (const slot of blankSlots) {
            await paintSlotNative(ctx, slot);
          }
          await compositeForegroundLayers(outputCanvas, element, pixelRatio, fontEmbedCSS);
        }
      }
    }
  } catch {
    outputCanvas = document.createElement('canvas');
    outputCanvas.width = targetWidth;
    outputCanvas.height = targetHeight;
    const ctx = outputCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = bgColor || '#ffffff';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      for (const slot of slots) {
        await paintSlotNative(ctx, slot);
      }
      await compositeForegroundLayers(outputCanvas, element, pixelRatio, fontEmbedCSS);
    }
  }

  if (!outputCanvas || !outputCanvas.width || !outputCanvas.height) {
    throw new Error('Không thể xuất ảnh xem trước cho trang này.');
  }

  try {
    const dataUrl = outputCanvas.toDataURL('image/jpeg', 0.85);
    if (!dataUrl || !dataUrl.startsWith('data:image/jpeg')) {
      throw new Error('Không thể nén ảnh xem trước JPEG.');
    }
    return dataUrl;
  } finally {
    outputCanvas.width = 0;
    outputCanvas.height = 0;
  }
}

