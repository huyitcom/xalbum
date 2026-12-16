import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Share2,
  Copy,
  Check,
  Loader2,
  Trash2,
  Eye,
  Link2,
  AlertCircle,
  BookOpen,
  LogIn,
} from 'lucide-react';
import { AlbumPage } from '../types';
import { PosterCanvas, getPosterBaseDimensions } from './PosterCanvas';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { auth } from '../utils/firebase';
import { captureCanvasAsWebPreviewJpeg } from '../utils/albumExporter';
import {
  SharedAlbumData,
  SharedAlbumSpread,
  buildShareFlipbookUrl,
  deleteSharedAlbum,
  generateShareId,
  listMySharedAlbums,
  saveSharedAlbumMetadata,
  uploadSharedSpreadImage,
} from '../utils/shareFlipbook';

interface ShareFlipbookModalProps {
  isOpen: boolean;
  onClose: () => void;
  pages: AlbumPage[];
  projectName?: string;
  onOpenSharedView?: (shareId: string) => void;
}

export const ShareFlipbookModal: React.FC<ShareFlipbookModalProps> = ({
  isOpen,
  onClose,
  pages,
  projectName = 'Album Ảnh',
  onOpenSharedView,
}) => {
  const { user, signInWithGoogle } = useAuth();
  const { t } = useLanguage();

  const [albumTitle, setAlbumTitle] = useState(projectName || 'Album Ảnh');
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; message: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [createdShareId, setCreatedShareId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Off-screen page currently being rendered for capture
  const [capturePage, setCapturePage] = useState<AlbumPage | null>(null);
  const captureContainerRef = useRef<HTMLDivElement>(null);

  // Owner's previously shared links
  const [myShares, setMyShares] = useState<SharedAlbumData[]>([]);
  const [loadingShares, setLoadingShares] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setAlbumTitle(projectName || 'Album Ảnh');
      setErrorMsg(null);
      setSavedNotice(null);
    }
  }, [isOpen, projectName]);

  useEffect(() => {
    if (!isOpen || !user?.uid) {
      setMyShares([]);
      return;
    }
    let cancelled = false;
    setLoadingShares(true);
    listMySharedAlbums(user.uid)
      .then((items) => {
        if (!cancelled) setMyShares(items);
      })
      .finally(() => {
        if (!cancelled) setLoadingShares(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, user?.uid]);

  if (!isOpen) return null;

  const waitForOffscreenRender = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setTimeout(resolve, 180);
        });
      });
    });

  const handleCopy = async (text: string, key: string) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2200);
    } catch {
      setErrorMsg(t('Không thể sao chép tự động. Vui lòng chọn và copy đường dẫn thủ công.', 'Unable to copy automatically. Please select and copy the link manually.'));
    }
  };

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setErrorMsg(null);
    try {
      await signInWithGoogle();
    } catch (err: any) {
      setErrorMsg(err?.message || t('Đăng nhập Google chưa thành công. Vui lòng thử lại.', 'Google sign-in failed. Please try again.'));
    } finally {
      setSigningIn(false);
    }
  };

  const handleCreateShareLink = async () => {
    if (!auth.currentUser) {
      setErrorMsg(t('Vui lòng đăng nhập tài khoản Google trước khi tạo link chia sẻ.', 'Please sign in with Google before creating a share link.'));
      return;
    }
    if (!pages || pages.length === 0) {
      setErrorMsg(t('Album chưa có trang nào để chia sẻ.', 'This album has no pages to share.'));
      return;
    }

    setIsGenerating(true);
    setErrorMsg(null);
    setSavedNotice(null);
    setCreatedUrl(null);
    setCreatedShareId(null);

    try {
      const idToken = await auth.currentUser.getIdToken(true);
      const shareId = generateShareId();

      // Order cover first (if present), followed by inner spreads in order
      const coverPage = pages.find((p) => p.templateId?.startsWith('cover-')) || null;
      const innerPages = pages.filter((p) => p !== coverPage);
      const orderedPages: Array<{ page: AlbumPage; isCover: boolean; label: string; pageKey: string }> = [];

      if (coverPage) {
        orderedPages.push({
          page: coverPage,
          isCover: true,
          label: 'Bìa Album',
          pageKey: 'cover',
        });
      }
      innerPages.forEach((p, idx) => {
        orderedPages.push({
          page: p,
          isCover: false,
          label: `Trang ${idx * 2 + 1}-${idx * 2 + 2}`,
          pageKey: `spread_${String(idx + 1).padStart(2, '0')}`,
        });
      });

      const total = orderedPages.length;
      const uploadedSpreads: SharedAlbumSpread[] = [];

      for (let i = 0; i < total; i++) {
        const item = orderedPages[i];
        setProgress({
          current: i + 1,
          total,
          message: t(`Đang xuất & tải ${item.label} (${i + 1}/${total})...`, `Exporting & uploading ${item.label} (${i + 1}/${total})...`),
        });

        setCapturePage(item.page);
        await waitForOffscreenRender();

        const surfaceEl = captureContainerRef.current?.querySelector<HTMLElement>(
          '[data-poster-surface="true"]'
        );
        if (!surfaceEl) {
          throw new Error(t(`Không thể dựng khung xem trước cho ${item.label}.`, `Unable to render preview for ${item.label}.`));
        }

        const dataUrl = await captureCanvasAsWebPreviewJpeg(
          surfaceEl,
          item.page.posterSettings?.aspectRatio || '50:35',
          item.page.posterSettings?.bgColor || '#ffffff',
          1600
        );

        const imageUrl = await uploadSharedSpreadImage(shareId, item.pageKey, dataUrl, idToken);
        uploadedSpreads.push({
          index: i,
          isCover: item.isCover,
          label: item.label,
          imageUrl,
        });
      }

      setProgress({
        current: total,
        total,
        message: t('Đang khởi tạo đường dẫn lật trang...', 'Creating your 3D flipbook link...'),
      });

      const referencePage = innerPages[0] || coverPage || pages[0];
      const saveResult = await saveSharedAlbumMetadata(
        {
          shareId,
          title: albumTitle.trim() || projectName || 'Album Ảnh',
          aspectRatio: referencePage?.posterSettings?.aspectRatio || '50:35',
          hasCover: Boolean(coverPage),
          spreads: uploadedSpreads,
        },
        idToken
      );

      const finalUrl = buildShareFlipbookUrl(shareId);
      setCreatedShareId(shareId);
      setCreatedUrl(finalUrl);

      if (saveResult.savedTo === 'firestore') {
        setSavedNotice(t('Link đã sẵn sàng! Bất kỳ ai nhận link đều xem lật trang 3D được ngay không cần đăng nhập.', 'Your link is ready! Anyone with the link can view the 3D flipbook without signing in.'));
        if (user?.uid) {
          const updatedList = await listMySharedAlbums(user.uid);
          setMyShares(updatedList);
        }
      } else {
        setSavedNotice(
          t(
            'Link đã tạo thành công trên máy chủ hiện tại. Khi đưa lên Vercel, hãy cập nhật Firestore Rules trong Firebase Console để lưu đồng bộ trên cloud.',
            'Link created on the local server. Update Firestore Rules in Firebase Console to sync across deployments.'
          )
        );
      }
    } catch (err: any) {
      console.error('[ShareFlipbookModal] Error creating share link:', err);
      let friendly = err?.message || t('Không thể tạo link chia sẻ. Vui lòng thử lại.', 'Unable to create share link. Please try again.');
      if (friendly.includes('Missing or insufficient permissions') || friendly.includes('PERMISSION_DENIED')) {
        friendly = t(
          'Firestore chưa cấp quyền ghi cho bộ sưu tập sharedAlbums. Vui lòng cập nhật nội dung file firestore.rules lên Firebase Console rồi thử lại.',
          'Firestore does not allow writes to sharedAlbums yet. Please update firestore.rules in Firebase Console and try again.'
        );
      }
      setErrorMsg(friendly);
    } finally {
      setCapturePage(null);
      setIsGenerating(false);
      setProgress(null);
    }
  };

  const handleDeleteShare = async (shareId: string) => {
    setDeletingId(shareId);
    setErrorMsg(null);
    setSavedNotice(null);
    try {
      const result = await deleteSharedAlbum(shareId);
      setMyShares((prev) => prev.filter((item) => item.shareId !== shareId));
      if (createdShareId === shareId) {
        setCreatedShareId(null);
        setCreatedUrl(null);
      }
      setSavedNotice(
        result.cloudinaryDeleted
          ? t(
              'Đã xóa link chia sẻ và dọn sạch ảnh trên Cloudinary để giải phóng dung lượng.',
              'Deleted share link and cleaned up images on Cloudinary.'
            )
          : t('Đã xóa link chia sẻ thành công.', 'Deleted share link successfully.')
      );
    } catch (err: any) {
      setErrorMsg(err?.message || t('Không thể xóa link chia sẻ này.', 'Could not delete this share link.'));
    } finally {
      setDeletingId(null);
    }
  };

  const captureDims = capturePage
    ? getPosterBaseDimensions(capturePage.templateId, capturePage.posterSettings)
    : null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-in fade-in duration-200"
      onClick={() => {
        if (!isGenerating) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Chia sẻ link lật trang album"
    >
      {/* Hidden off-screen render surface for crisp spread preview capture */}
      {capturePage && captureDims && (
        <div
          ref={captureContainerRef}
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-12000px',
            top: 0,
            width: captureDims.baseWidth,
            height: captureDims.baseHeight,
            pointerEvents: 'none',
            zIndex: -1,
            overflow: 'hidden',
          }}
        >
          <PosterCanvas
            templateId={capturePage.templateId}
            slots={capturePage.slots}
            textConfig={capturePage.textConfig}
            posterSettings={capturePage.posterSettings}
            customTexts={capturePage.customTexts}
            previewMode={true}
          />
        </div>
      )}

      <div
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-100 bg-stone-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Share2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-stone-900 leading-tight">
                {t('Chia sẻ link lật trang 3D', 'Share 3D Flipbook Link')}
              </h3>
              <p className="text-xs text-stone-500">
                {t('Xuất ảnh xem trước nhẹ, mở mượt trên Zalo & điện thoại', 'Lightweight web previews that load smoothly on mobile')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isGenerating}
            className="p-1.5 text-stone-400 hover:text-stone-700 hover:bg-stone-100 rounded-lg transition disabled:opacity-40 cursor-pointer"
            aria-label={t('Đóng', 'Close')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Require Google sign-in before creating a public link */}
          {!user ? (
            <div className="p-4 rounded-xl bg-amber-50/80 border border-amber-200 space-y-3">
              <div className="flex items-start gap-2.5">
                <BookOpen className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <p className="text-xs text-amber-900 leading-relaxed">
                  {t(
                    'Đăng nhập nhanh bằng tài khoản Google để tạo link xem lật trang và quản lý/xóa các link bạn đã chia sẻ. Người nhận link xem được ngay mà không cần đăng nhập.',
                    'Sign in with Google to generate and manage your flipbook share links. Viewers can open your link immediately without signing in.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={signingIn}
                className="w-full h-10 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
              >
                {signingIn ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>{t('Đăng nhập Google để tạo link', 'Sign in with Google to Create Link')}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="share-album-title"
                  className="block text-xs font-semibold text-stone-700 mb-1.5"
                >
                  {t('Tên hiển thị khi người xem mở album', 'Album title shown to viewers')}
                </label>
                <input
                  id="share-album-title"
                  type="text"
                  maxLength={120}
                  value={albumTitle}
                  onChange={(e) => setAlbumTitle(e.target.value)}
                  disabled={isGenerating}
                  placeholder={t('VD: Album Kỷ Niệm Gia Đình, Du Lịch...', 'e.g. Family Memories, Summer Trip...')}
                  className="w-full h-10 px-3 text-sm bg-white border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 text-stone-900 disabled:bg-stone-100"
                />
              </div>

              <div className="flex items-center justify-between text-xs text-stone-500 bg-stone-50 px-3 py-2 rounded-xl border border-stone-200/70">
                <span>{t('Tổng số tờ sẽ xuất xem trước', 'Total spreads to publish')}</span>
                <span className="font-semibold text-stone-800 tabular-nums">
                  {pages.length} {t('tờ', 'spreads')} ({pages.filter((p) => !p.templateId?.startsWith('cover-')).length * 2} {t('trang ruột', 'inner pages')}
                  {pages.some((p) => p.templateId?.startsWith('cover-')) ? t(' + Bìa', ' + Cover') : ''})
                </span>
              </div>

              {isGenerating && progress ? (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-medium text-amber-900">
                    <span className="flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600" />
                      {progress.message}
                    </span>
                    <span className="tabular-nums font-bold">
                      {Math.round((progress.current / Math.max(1, progress.total)) * 100)}%
                    </span>
                  </div>
                  <div className="w-full h-2 bg-amber-200/70 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-500 rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleCreateShareLink}
                  className="w-full h-11 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
                >
                  <Link2 className="w-4 h-4" />
                  <span>{createdUrl ? t('Tạo link mới từ bản hiện tại', 'Create New Link from Current Draft') : t('Tạo link chia sẻ lật trang', 'Generate Flipbook Share Link')}</span>
                </button>
              )}
            </div>
          )}

          {/* Error Banner */}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2 text-xs text-rose-800">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{errorMsg}</span>
            </div>
          )}

          {/* Generated Share Link Result */}
          {createdUrl && createdShareId && (
            <div className="p-4 rounded-xl bg-emerald-50/90 border border-emerald-200 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
                <Check className="w-4 h-4 text-emerald-600" />
                <span>{t('Đã tạo link chia sẻ thành công!', 'Share link created successfully!')}</span>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={createdUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 min-w-0 h-9 px-2.5 text-xs font-mono bg-white border border-emerald-300 rounded-lg text-stone-800"
                />
                <button
                  type="button"
                  onClick={() => handleCopy(createdUrl, 'created')}
                  className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
                >
                  {copiedKey === 'created' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>{t('Đã chép', 'Copied')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>{t('Sao chép', 'Copy')}</span>
                    </>
                  )}
                </button>
              </div>

              {savedNotice && (
                <p className="text-[11px] text-emerald-800/90 leading-relaxed">{savedNotice}</p>
              )}

              {onOpenSharedView && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSharedView(createdShareId);
                  }}
                  className="w-full h-9 rounded-lg bg-white hover:bg-emerald-100/60 text-emerald-900 border border-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{t('Mở xem thử giao diện người nhận', 'Preview Viewer Mode')}</span>
                </button>
              )}
            </div>
          )}

          {savedNotice && !createdUrl && (
            <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          {/* Previously Shared Links by Current User */}
          {user && (
            <div className="pt-2 border-t border-stone-100 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-stone-700">
                  {t('Link bạn đã chia sẻ gần đây', 'Your recent shared links')}
                </span>
                {loadingShares && <Loader2 className="w-3.5 h-3.5 animate-spin text-stone-400" />}
              </div>

              {!loadingShares && myShares.length === 0 ? (
                <p className="text-xs text-stone-400 py-2">
                  {t('Chưa có link chia sẻ nào được lưu trên tài khoản này.', 'No shared flipbook links saved on this account yet.')}
                </p>
              ) : (
                <div className="space-y-2 max-h-44 overflow-y-auto pr-0.5">
                  {myShares.map((item) => {
                    const url = buildShareFlipbookUrl(item.shareId);
                    return (
                      <div
                        key={item.shareId}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-stone-50 border border-stone-200/80"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-stone-800 truncate">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-stone-500 tabular-nums">
                            {item.pageCount} {t('tờ', 'spreads')} · {t('Mã:', 'ID:')} {item.shareId}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCopy(url, item.shareId)}
                            className="h-8 px-2.5 rounded-lg bg-white hover:bg-stone-100 text-stone-700 border border-stone-200 text-xs font-medium flex items-center gap-1 transition cursor-pointer"
                            title={t('Sao chép link', 'Copy link')}
                          >
                            {copiedKey === item.shareId ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {onOpenSharedView && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenSharedView(item.shareId);
                              }}
                              className="h-8 w-8 rounded-lg bg-white hover:bg-stone-100 text-stone-700 border border-stone-200 flex items-center justify-center transition cursor-pointer"
                              title={t('Xem album này', 'View this album')}
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleDeleteShare(item.shareId)}
                            disabled={deletingId === item.shareId}
                            className="h-8 w-8 rounded-lg bg-white hover:bg-rose-50 text-stone-500 hover:text-rose-600 border border-stone-200 flex items-center justify-center transition cursor-pointer disabled:opacity-40"
                            title={t('Xóa link & dọn ảnh trên Cloudinary', 'Delete link & clean up Cloudinary files')}
                          >
                            {deletingId === item.shareId ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
