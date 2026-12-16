import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { dataUrlToBlob } from './albumExporter';

export interface SharedAlbumSpread {
  index: number;
  isCover: boolean;
  label: string;
  imageUrl: string;
}

export interface SharedAlbumData {
  shareId: string;
  ownerUid: string;
  title: string;
  aspectRatio: string;
  hasCover: boolean;
  pageCount: number;
  spreads: SharedAlbumSpread[];
  createdAt?: any;
}

const SHARE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const ASPECT_RATIO_RE = /^[0-9]+[:x][0-9]+$/;

export function isValidShareIdFormat(id: string): boolean {
  return SHARE_ID_RE.test(id);
}

export function isSafeSpreadImageUrl(url: string): boolean {
  if (typeof url !== 'string' || url.length === 0 || url.length > 1000) return false;
  return url.startsWith('https://') || url.startsWith('/uploads/shares/');
}

/**
 * Generates a high-entropy URL-safe shareId (16 chars, e.g., alb_a8k2m9p4x1q7)
 */
export function generateShareId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `alb_${suffix}`;
}

export function buildShareFlipbookUrl(shareId: string): string {
  if (typeof window === 'undefined') return `?view=${encodeURIComponent(shareId)}`;
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('view', shareId);
  return url.toString();
}

/**
 * Uploads a single web-preview JPEG spread via signed direct Cloudinary upload
 * (with automatic server fallback if Cloudinary is unavailable on dev server).
 */
export async function uploadSharedSpreadImage(
  shareId: string,
  pageKey: string,
  dataUrl: string,
  idToken: string
): Promise<string> {
  const signRes = await fetch('/api/share/sign-upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ shareId, pageKey }),
  });

  const signJson = await signRes.json().catch(() => null);
  if (!signRes.ok || !signJson?.success) {
    throw new Error(signJson?.error || 'Không thể khởi tạo tải ảnh lên cloud.');
  }

  // Primary path: Direct browser-to-Cloudinary upload (bypasses Vercel 4.5MB body limit)
  if (signJson.mode === 'cloudinary') {
    try {
      const formData = new FormData();
      formData.append('file', dataUrlToBlob(dataUrl), `${pageKey}.jpg`);
      formData.append('api_key', signJson.apiKey);
      formData.append('timestamp', String(signJson.timestamp));
      formData.append('signature', signJson.signature);
      formData.append('folder', signJson.folder);
      formData.append('public_id', signJson.public_id);

      const cldRes = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(signJson.cloudName)}/image/upload`,
        {
          method: 'POST',
          body: formData,
        }
      );
      const cldJson = await cldRes.json();
      if (cldRes.ok && typeof cldJson?.secure_url === 'string' && isSafeSpreadImageUrl(cldJson.secure_url)) {
        return cldJson.secure_url;
      }
      throw new Error(cldJson?.error?.message || 'Cloudinary upload failed');
    } catch (directErr) {
      console.warn('[ShareFlipbook] Direct Cloudinary upload failed, falling back to server route:', directErr);
    }
  }

  // Fallback path: Server upload route (Cloudinary or confined local disk on non-Vercel)
  const fallbackRes = await fetch('/api/share/upload-page', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ shareId, pageKey, dataUrl }),
  });
  const fallbackJson = await fallbackRes.json().catch(() => null);
  if (!fallbackRes.ok || !fallbackJson?.success || !isSafeSpreadImageUrl(fallbackJson.url)) {
    throw new Error(fallbackJson?.error || 'Không thể lưu ảnh trang lên máy chủ.');
  }
  return fallbackJson.url;
}

/**
 * Persists published shared album metadata to Firestore (/sharedAlbums/{shareId}).
 * Enforces exact firebase-blueprint.json volumetric & format constraints before mutation.
 */
export async function saveSharedAlbumMetadata(
  params: {
    shareId: string;
    title: string;
    aspectRatio: string;
    hasCover: boolean;
    spreads: SharedAlbumSpread[];
  },
  idToken: string
): Promise<{ savedTo: 'firestore' | 'local'; shareId: string }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Vui lòng đăng nhập tài khoản Google để tạo link chia sẻ.');
  }
  if (!isValidShareIdFormat(params.shareId)) {
    throw new Error('Mã chia sẻ không hợp lệ.');
  }

  const sanitizedTitle = (params.title || 'Album Ảnh').trim().slice(0, 120) || 'Album Ảnh';
  const rawRatio = (params.aspectRatio || '50:35').trim();
  const sanitizedRatio = ASPECT_RATIO_RE.test(rawRatio) ? rawRatio.slice(0, 20) : '50:35';
  const sanitizedSpreads = params.spreads.slice(0, 60).map((sp, idx) => {
    if (!isSafeSpreadImageUrl(sp.imageUrl)) {
      throw new Error(`Đường dẫn ảnh trang ${idx + 1} không hợp lệ.`);
    }
    return {
      index: idx,
      isCover: Boolean(sp.isCover),
      label: (sp.label || `Trang ${idx + 1}`).trim().slice(0, 64),
      imageUrl: sp.imageUrl.slice(0, 1000),
    };
  });

  if (sanitizedSpreads.length === 0) {
    throw new Error('Album cần có ít nhất 1 trang để chia sẻ.');
  }

  const docPath = `sharedAlbums/${params.shareId}`;
  try {
    await setDoc(doc(db, 'sharedAlbums', params.shareId), {
      shareId: params.shareId,
      ownerUid: user.uid,
      title: sanitizedTitle,
      aspectRatio: sanitizedRatio,
      hasCover: Boolean(params.hasCover),
      pageCount: sanitizedSpreads.length,
      spreads: sanitizedSpreads,
      createdAt: serverTimestamp(),
    });
    return { savedTo: 'firestore', shareId: params.shareId };
  } catch (fsErr) {
    // Log structured Firestore error info
    console.warn('[ShareFlipbook] Firestore write error:', fsErr);

    // Try local manifest fallback when running on non-Vercel Node server
    try {
      const localRes = await fetch('/api/share/save-manifest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          shareId: params.shareId,
          title: sanitizedTitle,
          aspectRatio: sanitizedRatio,
          hasCover: Boolean(params.hasCover),
          spreads: sanitizedSpreads,
        }),
      });
      const localJson = await localRes.json().catch(() => null);
      if (localRes.ok && localJson?.success) {
        return { savedTo: 'local', shareId: params.shareId };
      }
    } catch {
      // Ignore fallback network error and surface original Firestore error
    }

    handleFirestoreError(fsErr, OperationType.CREATE, docPath);
  }
}

function sanitizeFetchedAlbum(raw: any): SharedAlbumData | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.shareId !== 'string' || !isValidShareIdFormat(raw.shareId)) return null;
  if (!Array.isArray(raw.spreads) || raw.spreads.length === 0) return null;

  const validSpreads: SharedAlbumSpread[] = [];
  for (let i = 0; i < Math.min(raw.spreads.length, 60); i++) {
    const item = raw.spreads[i];
    if (!item || typeof item.imageUrl !== 'string' || !isSafeSpreadImageUrl(item.imageUrl)) {
      continue;
    }
    validSpreads.push({
      index: typeof item.index === 'number' ? item.index : i,
      isCover: Boolean(item.isCover),
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 64) : `Trang ${i + 1}`,
      imageUrl: item.imageUrl,
    });
  }

  if (validSpreads.length === 0) return null;

  return {
    shareId: raw.shareId,
    ownerUid: typeof raw.ownerUid === 'string' ? raw.ownerUid : '',
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 120) : 'Album Ảnh',
    aspectRatio:
      typeof raw.aspectRatio === 'string' && ASPECT_RATIO_RE.test(raw.aspectRatio)
        ? raw.aspectRatio
        : '50:35',
    hasCover: Boolean(raw.hasCover),
    pageCount: validSpreads.length,
    spreads: validSpreads,
    createdAt: raw.createdAt,
  };
}

/**
 * Publicly fetches a shared flipbook album by unguessable shareId.
 * Works without requiring the viewer to sign in.
 */
export async function fetchSharedAlbum(shareId: string): Promise<SharedAlbumData | null> {
  if (!isValidShareIdFormat(shareId)) {
    return null;
  }

  // 1. Primary: Firestore single-doc get
  try {
    const snap = await getDoc(doc(db, 'sharedAlbums', shareId));
    if (snap.exists()) {
      const sanitized = sanitizeFetchedAlbum(snap.data());
      if (sanitized) return sanitized;
    }
  } catch (err) {
    console.warn('[ShareFlipbook] Firestore get failed, checking local fallback:', err);
  }

  // 2. Fallback: Non-Vercel server manifest endpoint
  try {
    const res = await fetch(`/api/share/${encodeURIComponent(shareId)}`);
    if (res.ok) {
      const json = await res.json();
      if (json?.success && json.album) {
        return sanitizeFetchedAlbum(json.album);
      }
    }
  } catch {
    // Ignore fallback error
  }

  return null;
}

/**
 * Fetches the current signed-in user's previously shared flipbook links (bounded to 20).
 */
export async function listMySharedAlbums(ownerUid: string): Promise<SharedAlbumData[]> {
  if (!ownerUid || !auth.currentUser) return [];
  const colPath = 'sharedAlbums';
  try {
    const q = query(
      collection(db, colPath),
      where('ownerUid', '==', ownerUid),
      limit(20)
    );
    const snap = await getDocs(q);
    const items: SharedAlbumData[] = [];
    snap.forEach((docSnap) => {
      const parsed = sanitizeFetchedAlbum(docSnap.data());
      if (parsed) items.push(parsed);
    });
    items.sort((a, b) => {
      const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : Number(new Date(a.createdAt || 0));
      const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : Number(new Date(b.createdAt || 0));
      return tb - ta;
    });
    return items;
  } catch (err) {
    console.warn('[ShareFlipbook] Could not list user shared albums:', err);
    return [];
  }
}

/**
 * Deletes/revokes a shared album link owned by the current user and automatically
 * removes its preview images and folder from Cloudinary (or local storage).
 */
export async function deleteSharedAlbum(
  shareId: string
): Promise<{ cloudinaryDeleted: boolean; deletedCount: number }> {
  if (!isValidShareIdFormat(shareId)) {
    return { cloudinaryDeleted: false, deletedCount: 0 };
  }

  let cloudinaryDeleted = false;
  let deletedCount = 0;

  // 1. Delete images & folder on Cloudinary / server FIRST while Firestore doc still exists for ownership verification
  const idToken = await auth.currentUser?.getIdToken();
  if (idToken) {
    const res = await fetch(`/api/share/${encodeURIComponent(shareId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      throw new Error(
        json?.error || 'Không thể xóa ảnh trên Cloudinary. Vui lòng thử lại.'
      );
    }
    cloudinaryDeleted = Boolean(json.cloudinaryDeleted);
    deletedCount = typeof json.deletedCount === 'number' ? json.deletedCount : 0;
  }

  // 2. Delete Firestore metadata doc so the link is permanently revoked
  const docPath = `sharedAlbums/${shareId}`;
  try {
    await deleteDoc(doc(db, 'sharedAlbums', shareId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }

  return { cloudinaryDeleted, deletedCount };
}
