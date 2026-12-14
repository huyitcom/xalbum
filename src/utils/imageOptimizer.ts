import { openDB, STORE_IMAGES } from './db';

export interface OptimizedImage {
  id: string;
  originalUrl: string;
  previewUrl: string;
  thumbnailUrl: string;
  status: 'processing' | 'ready';
  progress: number;
}

type Subscriber = () => void;

class ImageOptimizerService {
  private registry = new Map<string, OptimizedImage>();
  private queue: { id: string; file: File }[] = [];
  private isProcessing = false;
  private subscribers = new Set<Subscriber>();
  public isAdding = false;
  private dbLoaded = false;
  private clearGeneration = 0;

  public get isLoaded(): boolean {
    return this.dbLoaded;
  }

  constructor() {
    this.loadFromDB();
  }

  private async loadFromDB() {
    const gen = this.clearGeneration;
    try {
      const db = await openDB();
      const tx = db.transaction(STORE_IMAGES, 'readonly');
      const store = tx.objectStore(STORE_IMAGES);
      const req = store.getAll();
      req.onsuccess = () => {
        if (gen !== this.clearGeneration) return;
        const stored = req.result as OptimizedImage[];
        if (stored && Array.isArray(stored)) {
          stored.forEach((img) => {
            if (!this.registry.has(img.id)) {
              const safeThumb = img.thumbnailUrl?.startsWith('blob:') ? '' : img.thumbnailUrl;
              const safePreview = img.previewUrl?.startsWith('blob:') ? safeThumb : img.previewUrl;
              const safeOriginal = img.originalUrl?.startsWith('blob:')
                ? (safePreview || safeThumb)
                : img.originalUrl;
              if (!safeOriginal && !safePreview && !safeThumb) return;
              this.registry.set(img.id, {
                ...img,
                originalUrl: safeOriginal || safePreview || safeThumb,
                previewUrl: safePreview || safeOriginal || safeThumb,
                thumbnailUrl: safeThumb || safePreview || safeOriginal,
                status: 'ready',
                progress: 100,
              });
            }
          });
          this.dbLoaded = true;
          this.notify();
        }
      };
    } catch (err) {
      console.warn('Could not load cached images from IndexedDB:', err);
    }
  }

  private async persistImage(img: OptimizedImage): Promise<void> {
    try {
      const db = await openDB();
      const tx = db.transaction(STORE_IMAGES, 'readwrite');
      const store = tx.objectStore(STORE_IMAGES);
      store.put(img);
    } catch (err) {
      console.warn('Could not persist image to IndexedDB:', err);
    }
  }

  private async deleteFromDB(id: string): Promise<void> {
    try {
      const db = await openDB();
      const tx = db.transaction(STORE_IMAGES, 'readwrite');
      const store = tx.objectStore(STORE_IMAGES);
      store.delete(id);
    } catch (err) {
      console.warn('Could not delete image from IndexedDB:', err);
    }
  }

  subscribe(callback: Subscriber) {
    this.subscribers.add(callback);
    return () => {
      this.subscribers.delete(callback);
    };
  }

  private notify() {
    this.subscribers.forEach((cb) => cb());
  }

  getImages() {
    return Array.from(this.registry.values());
  }

  getImage(id: string) {
    return this.registry.get(id);
  }

  async removeImage(id: string) {
    const img = this.registry.get(id);
    if (img) {
      if (img.originalUrl.startsWith('blob:')) URL.revokeObjectURL(img.originalUrl);
      if (img.previewUrl.startsWith('blob:') && img.previewUrl !== img.originalUrl) URL.revokeObjectURL(img.previewUrl);
      if (img.thumbnailUrl.startsWith('blob:') && img.thumbnailUrl !== img.originalUrl) URL.revokeObjectURL(img.thumbnailUrl);
      this.registry.delete(id);
      await this.deleteFromDB(id);
      this.notify();
    }
  }

  async clearAllImages(): Promise<void> {
    this.clearGeneration++;
    this.registry.forEach((img) => {
      if (img.originalUrl?.startsWith('blob:')) URL.revokeObjectURL(img.originalUrl);
      if (img.previewUrl?.startsWith('blob:') && img.previewUrl !== img.originalUrl) URL.revokeObjectURL(img.previewUrl);
      if (img.thumbnailUrl?.startsWith('blob:') && img.thumbnailUrl !== img.originalUrl) URL.revokeObjectURL(img.thumbnailUrl);
    });
    this.registry.clear();
    this.queue = [];
    this.isProcessing = false;
    this.isAdding = false;
    this.notify();
    try {
      const db = await openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_IMAGES, 'readwrite');
        const store = tx.objectStore(STORE_IMAGES);
        const req = store.clear();
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.warn('Could not clear IndexedDB image store:', err);
    }
    this.notify();
  }

  /**
   * Restore images (e.g. when importing an .xalbum project file)
   */
  async restoreImages(images: OptimizedImage[]): Promise<void> {
    if (!images || images.length === 0) return;
    try {
      const db = await openDB();
      const tx = db.transaction(STORE_IMAGES, 'readwrite');
      const store = tx.objectStore(STORE_IMAGES);

      images.forEach((img) => {
        const item: OptimizedImage = {
          id: img.id,
          originalUrl: img.originalUrl,
          previewUrl: img.previewUrl || img.originalUrl,
          thumbnailUrl: img.thumbnailUrl || img.originalUrl,
          status: 'ready',
          progress: 100,
        };
        this.registry.set(img.id, item);
        store.put(item);
      });

      this.notify();
    } catch (err) {
      console.warn('Error restoring images to IndexedDB:', err);
      // Fallback in-memory
      images.forEach((img) => {
        this.registry.set(img.id, {
          ...img,
          status: 'ready',
          progress: 100,
        });
      });
      this.notify();
    }
  }

  async addImages(files: File[]) {
    this.isAdding = true;
    this.notify();

    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;

      const id = 'img_' + Math.random().toString(36).substring(2, 11);

      // Read original as data URL for safe html-to-image embedding
      const originalUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = () => resolve(URL.createObjectURL(file));
        reader.readAsDataURL(file);
      });

      const entry: OptimizedImage = {
        id,
        originalUrl,
        previewUrl: originalUrl, // Temporary fallback
        thumbnailUrl: originalUrl, // Temporary fallback
        status: 'processing',
        progress: 0,
      };

      this.registry.set(id, entry);
      this.persistImage(entry);

      this.queue.push({ id, file });
      this.notify(); // Notify incrementally so UI updates progress
    }
    this.isAdding = false;
    this.notify();
    this.processQueue();
  }

  get queueLength() {
    return this.queue.length;
  }

  get processingCount() {
    return Array.from(this.registry.values()).filter((img) => img.status === 'processing').length;
  }

  private async processQueue() {
    if (this.isProcessing) return;
    this.isProcessing = true;

    while (this.queue.length > 0) {
      const { id, file } = this.queue.shift()!;

      try {
        const imgEntry = this.registry.get(id);
        if (!imgEntry) continue;

        // Step 1: Generate Thumbnail (~240px)
        const thumbnailUrl = await this.resizeImage(file, 240, 0.7);
        imgEntry.thumbnailUrl = thumbnailUrl;
        imgEntry.progress = 50;
        this.notify();

        // Step 2: Generate Preview (~1800px)
        const previewUrl = await this.resizeImage(file, 1800, 0.85);
        imgEntry.previewUrl = previewUrl;
        imgEntry.status = 'ready';
        imgEntry.progress = 100;
        this.persistImage(imgEntry);
        this.notify();
      } catch (err) {
        console.error('Failed to process image:', id, err);
        const imgEntry = this.registry.get(id);
        if (imgEntry) {
          imgEntry.status = 'ready'; // fallback to original
          this.persistImage(imgEntry);
          this.notify();
        }
      }

      // Small yield to not block UI
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    this.isProcessing = false;
  }

  private rotatingIds = new Set<string>();

  public isRotating(id: string): boolean {
    return this.rotatingIds.has(id);
  }

  private canvasToDataUrl(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<string> {
    return new Promise((resolve) => {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.onerror = () => resolve(canvas.toDataURL(mimeType, quality));
            reader.readAsDataURL(blob);
          } else {
            resolve(canvas.toDataURL(mimeType, quality));
          }
        },
        mimeType,
        quality
      );
    });
  }

  private loadHtmlImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      if (src.startsWith('http://') || src.startsWith('https://')) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => resolve(img);
      img.onerror = (err) => reject(err);
      img.src = src;
    });
  }

  /**
   * Physically rotates a library image's pixel data by ±90° (swapping width & height)
   * across originalUrl, previewUrl, and thumbnailUrl, persists to IndexedDB, and notifies subscribers.
   */
  async rotateImage(id: string, degrees: 90 | -90 = 90): Promise<boolean> {
    if (this.rotatingIds.has(id)) return false;
    const entry = this.registry.get(id);
    if (!entry) return false;

    const sourceUrl = entry.originalUrl || entry.previewUrl || entry.thumbnailUrl;
    if (!sourceUrl) return false;

    this.rotatingIds.add(id);
    const processingEntry: OptimizedImage = { ...entry, status: 'processing' };
    this.registry.set(id, processingEntry);
    this.notify();

    try {
      const img = await this.loadHtmlImage(sourceUrl);
      const natW = img.naturalWidth || img.width;
      const natH = img.naturalHeight || img.height;
      if (!natW || !natH) {
        throw new Error('Invalid image dimensions');
      }

      // 1. Full-resolution rotated canvas (width & height swapped)
      const fullCanvas = document.createElement('canvas');
      fullCanvas.width = natH;
      fullCanvas.height = natW;
      const fullCtx = fullCanvas.getContext('2d');
      if (!fullCtx) throw new Error('Canvas 2D context unavailable');

      fullCtx.imageSmoothingEnabled = true;
      fullCtx.imageSmoothingQuality = 'high';
      fullCtx.translate(fullCanvas.width / 2, fullCanvas.height / 2);
      fullCtx.rotate((degrees * Math.PI) / 180);
      fullCtx.drawImage(img, -natW / 2, -natH / 2, natW, natH);

      const keepPng = sourceUrl.startsWith('data:image/png');
      const newOriginalUrl = await this.canvasToDataUrl(
        fullCanvas,
        keepPng ? 'image/png' : 'image/jpeg',
        0.95
      );

      // 2. Preview canvas (~1800px max dim)
      const scaleToMax = (srcCanvas: HTMLCanvasElement, maxDim: number) => {
        let w = srcCanvas.width;
        let h = srcCanvas.height;
        if (w > maxDim || h > maxDim) {
          if (w > h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const c = document.createElement('canvas');
        c.width = Math.max(1, w);
        c.height = Math.max(1, h);
        const cctx = c.getContext('2d');
        if (cctx) {
          cctx.imageSmoothingEnabled = true;
          cctx.imageSmoothingQuality = 'high';
          cctx.drawImage(srcCanvas, 0, 0, c.width, c.height);
        }
        return c;
      };

      const previewCanvas = scaleToMax(fullCanvas, 1800);
      const newPreviewUrl = await this.canvasToDataUrl(previewCanvas, 'image/jpeg', 0.85);

      // 3. Thumbnail canvas (~240px max dim)
      const thumbCanvas = scaleToMax(previewCanvas, 240);
      const newThumbnailUrl = await this.canvasToDataUrl(thumbCanvas, 'image/jpeg', 0.72);

      // Revoke any old blob URLs safely
      if (entry.originalUrl?.startsWith('blob:')) URL.revokeObjectURL(entry.originalUrl);
      if (entry.previewUrl?.startsWith('blob:') && entry.previewUrl !== entry.originalUrl) {
        URL.revokeObjectURL(entry.previewUrl);
      }
      if (entry.thumbnailUrl?.startsWith('blob:') && entry.thumbnailUrl !== entry.originalUrl) {
        URL.revokeObjectURL(entry.thumbnailUrl);
      }

      const updated: OptimizedImage = {
        ...entry,
        originalUrl: newOriginalUrl,
        previewUrl: newPreviewUrl,
        thumbnailUrl: newThumbnailUrl,
        status: 'ready',
        progress: 100,
      };

      // Guard in case image was deleted while rotating
      if (this.registry.has(id)) {
        this.registry.set(id, updated);
        await this.persistImage(updated);
      }
      return true;
    } catch (err) {
      console.error('Failed to rotate image:', id, err);
      if (this.registry.has(id)) {
        this.registry.set(id, { ...entry, status: 'ready', progress: 100 });
      }
      return false;
    } finally {
      this.rotatingIds.delete(id);
      this.notify();
    }
  }

  private resizeImage(file: File, maxDim: number, quality: number): Promise<string> {
    return new Promise((resolve) => {
      const img = new Image();
      const objUrl = URL.createObjectURL(file);

      img.onload = () => {
        URL.revokeObjectURL(objUrl);

        let width = img.width;
        let height = img.height;

        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          return resolve(URL.createObjectURL(file)); // fallback
        }

        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (blob) {
              const reader = new FileReader();
              reader.onloadend = () => resolve(reader.result as string);
              reader.onerror = () => resolve(URL.createObjectURL(file)); // fallback
              reader.readAsDataURL(blob);
            } else {
              const reader = new FileReader();
              reader.onloadend = () => resolve(reader.result as string);
              reader.onerror = () => resolve(URL.createObjectURL(file)); // fallback
              reader.readAsDataURL(file);
            }
          },
          'image/jpeg',
          quality
        );
      };

      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(URL.createObjectURL(file)); // Fallback to original if load fails
      };

      img.src = objUrl;
    });
  }
}

export const imageOptimizer = new ImageOptimizerService();
