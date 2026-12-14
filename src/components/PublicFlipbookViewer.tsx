import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  RotateCcw,
  BookOpen,
  Copy,
  Check,
  Loader2,
  AlertCircle,
  ArrowLeft,
} from 'lucide-react';
import {
  SharedAlbumData,
  SharedAlbumSpread,
  buildShareFlipbookUrl,
  fetchSharedAlbum,
} from '../utils/shareFlipbook';
import { useLanguage } from '../context/LanguageContext';

interface PublicFlipbookViewerProps {
  shareId: string;
  onExitToEditor: () => void;
}

type FaceSide = 'left' | 'right' | 'cover-front' | 'cover-back';

interface ImageFace {
  imageUrl: string;
  side: FaceSide;
  label: string;
}

interface ImageLeaf {
  id: string;
  front: ImageFace;
  back: ImageFace;
}

interface SpreadInfo {
  label: string;
  shortLabel: string;
  isCoverFront?: boolean;
  isCoverBack?: boolean;
}

const FLIP_DURATION_MS = 780;

const ImageHalfFace: React.FC<{
  face: ImageFace;
  shouldLoad: boolean;
  isHardcover?: boolean;
}> = React.memo(({ face, shouldLoad, isHardcover = false }) => {
  const { imageUrl, side } = face;
  const isRightSide = side === 'right' || side === 'cover-front';

  // Exact geometry matching cover (47% back | 6% spine | 47% front) & inner spreads (50% | 50%)
  const imgStyle: React.CSSProperties = useMemo(() => {
    if (side === 'cover-front') {
      const widthPct = (100 / 47) * 100;
      const leftPct = -(53 / 47) * 100;
      return {
        position: 'absolute',
        top: 0,
        left: `${leftPct}%`,
        width: `${widthPct}%`,
        height: '100%',
        maxWidth: 'none',
        objectFit: 'fill',
      };
    }
    if (side === 'cover-back') {
      const widthPct = (100 / 47) * 100;
      return {
        position: 'absolute',
        top: 0,
        left: '0%',
        width: `${widthPct}%`,
        height: '100%',
        maxWidth: 'none',
        objectFit: 'fill',
      };
    }
    if (side === 'right') {
      return {
        position: 'absolute',
        top: 0,
        left: '-100%',
        width: '200%',
        height: '100%',
        maxWidth: 'none',
        objectFit: 'fill',
      };
    }
    return {
      position: 'absolute',
      top: 0,
      left: '0%',
      width: '200%',
      height: '100%',
      maxWidth: 'none',
      objectFit: 'fill',
    };
  }, [side]);

  return (
    <div className="w-full h-full relative overflow-hidden bg-stone-100 select-none">
      {shouldLoad ? (
        <img
          src={imageUrl}
          alt={face.label}
          style={imgStyle}
          draggable={false}
          decoding="async"
        />
      ) : (
        <div className="w-full h-full bg-stone-100" />
      )}

      {/* Subtle spine shadow gradient for authentic physical photobook depth */}
      {!isHardcover && (
        <div
          className="absolute inset-y-0 pointer-events-none z-10"
          style={
            isRightSide
              ? {
                  left: 0,
                  width: '14%',
                  background:
                    'linear-gradient(to right, rgba(0,0,0,0.22) 0%, rgba(0,0,0,0.08) 38%, rgba(0,0,0,0) 100%)',
                }
              : {
                  right: 0,
                  width: '14%',
                  background:
                    'linear-gradient(to left, rgba(0,0,0,0.22) 0%, rgba(0,0,0,0.08) 38%, rgba(0,0,0,0) 100%)',
                }
          }
        />
      )}

      {/* Subtle outer paper edge highlight */}
      <div
        className="absolute inset-y-0 pointer-events-none z-10"
        style={
          isRightSide
            ? {
                right: 0,
                width: '3px',
                background: 'linear-gradient(to left, rgba(0,0,0,0.14), rgba(0,0,0,0))',
              }
            : {
                left: 0,
                width: '3px',
                background: 'linear-gradient(to right, rgba(0,0,0,0.14), rgba(0,0,0,0))',
              }
        }
      />

      {/* Hardcover hinge & bevel sheen */}
      {isHardcover && (
        <>
          <div
            className="absolute inset-y-0 pointer-events-none z-20"
            style={
              side === 'cover-front'
                ? {
                    left: 0,
                    width: '22px',
                    background:
                      'linear-gradient(to right, rgba(0,0,0,0.28) 0%, rgba(255,255,255,0.16) 28%, rgba(0,0,0,0.12) 48%, rgba(255,255,255,0.1) 62%, rgba(0,0,0,0) 100%)',
                  }
                : {
                    right: 0,
                    width: '22px',
                    background:
                      'linear-gradient(to left, rgba(0,0,0,0.28) 0%, rgba(255,255,255,0.16) 28%, rgba(0,0,0,0.12) 48%, rgba(255,255,255,0.1) 62%, rgba(0,0,0,0) 100%)',
                  }
            }
          />
          <div
            className="absolute inset-0 pointer-events-none z-20"
            style={{ boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.16)' }}
          />
        </>
      )}
    </div>
  );
});

ImageHalfFace.displayName = 'ImageHalfFace';

export const PublicFlipbookViewer: React.FC<PublicFlipbookViewerProps> = ({
  shareId,
  onExitToEditor,
}) => {
  const { t, lang } = useLanguage();
  const [album, setAlbum] = useState<SharedAlbumData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [copied, setCopied] = useState(false);

  const [flippedCount, setFlippedCount] = useState(0);
  const [animatingLeafIdx, setAnimatingLeafIdx] = useState<number | null>(null);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const flipTimerRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [stageSize, setStageSize] = useState({ width: 960, height: 560 });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    setFlippedCount(0);
    setIsAutoPlaying(false);

    fetchSharedAlbum(shareId)
      .then((data) => {
        if (cancelled) return;
        if (!data) {
          setNotFound(true);
          setAlbum(null);
        } else {
          setAlbum(data);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNotFound(true);
          setAlbum(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [shareId]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  useEffect(() => {
    if (!album || !stageRef.current) return;
    const updateSize = () => {
      if (!stageRef.current) return;
      const rect = stageRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    const observer = new ResizeObserver(updateSize);
    observer.observe(stageRef.current);
    updateSize();
    return () => observer.disconnect();
  }, [album]);

  const { coverSpread, innerSpreads } = useMemo<{
    coverSpread: SharedAlbumSpread | null;
    innerSpreads: SharedAlbumSpread[];
  }>(() => {
    if (!album) return { coverSpread: null, innerSpreads: [] };
    let cover: SharedAlbumSpread | null = null;
    const inner: SharedAlbumSpread[] = [];
    for (let i = 0; i < album.spreads.length; i++) {
      const sp = album.spreads[i];
      if (sp.isCover && !cover) {
        cover = sp;
      } else {
        inner.push(sp);
      }
    }
    return { coverSpread: cover, innerSpreads: inner };
  }, [album]);

  const hasCover = Boolean(coverSpread);

  const { leaves, spreads, staticLeftBase, staticRightBase } = useMemo(() => {
    const builtLeaves: ImageLeaf[] = [];
    const builtSpreads: SpreadInfo[] = [];
    const frontCoverText = lang === 'en' ? 'Front Cover' : 'Bìa trước';
    const backCoverText = lang === 'en' ? 'Back Cover' : 'Bìa sau';
    const pageWord = lang === 'en' ? 'Page' : 'Trang';
    const pagesWord = lang === 'en' ? 'Pages' : 'Trang';

    if (hasCover && coverSpread) {
      builtSpreads.push({
        label: frontCoverText,
        shortLabel: frontCoverText,
        isCoverFront: true,
      });

      if (innerSpreads.length > 0) {
        builtLeaves.push({
          id: 'pub-leaf-front',
          front: { imageUrl: coverSpread.imageUrl, side: 'cover-front', label: frontCoverText },
          back: { imageUrl: innerSpreads[0].imageUrl, side: 'left', label: `${pageWord} 1` },
        });

        for (let k = 1; k < innerSpreads.length; k++) {
          builtSpreads.push({
            label: `${pagesWord} ${(k - 1) * 2 + 1} – ${k * 2}`,
            shortLabel: `${(k - 1) * 2 + 1}-${k * 2}`,
          });
          builtLeaves.push({
            id: `pub-leaf-inner-${k}`,
            front: { imageUrl: innerSpreads[k - 1].imageUrl, side: 'right', label: `${pageWord} ${k * 2}` },
            back: { imageUrl: innerSpreads[k].imageUrl, side: 'left', label: `${pageWord} ${k * 2 + 1}` },
          });
        }

        const lastIdx = innerSpreads.length - 1;
        builtSpreads.push({
          label: `${pagesWord} ${lastIdx * 2 + 1} – ${lastIdx * 2 + 2}`,
          shortLabel: `${lastIdx * 2 + 1}-${lastIdx * 2 + 2}`,
        });

        builtLeaves.push({
          id: 'pub-leaf-back',
          front: {
            imageUrl: innerSpreads[lastIdx].imageUrl,
            side: 'right',
            label: `${pageWord} ${lastIdx * 2 + 2}`,
          },
          back: { imageUrl: coverSpread.imageUrl, side: 'cover-back', label: backCoverText },
        });
      } else {
        builtLeaves.push({
          id: 'pub-leaf-cover-only',
          front: { imageUrl: coverSpread.imageUrl, side: 'cover-front', label: frontCoverText },
          back: { imageUrl: coverSpread.imageUrl, side: 'cover-back', label: backCoverText },
        });
      }

      builtSpreads.push({
        label: backCoverText,
        shortLabel: backCoverText,
        isCoverBack: true,
      });

      return {
        leaves: builtLeaves,
        spreads: builtSpreads,
        staticLeftBase: null as ImageFace | null,
        staticRightBase: null as ImageFace | null,
      };
    }

    const count = innerSpreads.length;
    if (count === 0) {
      return {
        leaves: [],
        spreads: [],
        staticLeftBase: null as ImageFace | null,
        staticRightBase: null as ImageFace | null,
      };
    }

    for (let k = 0; k < count; k++) {
      builtSpreads.push({
        label: `${pagesWord} ${k * 2 + 1} – ${k * 2 + 2}`,
        shortLabel: `${k * 2 + 1}-${k * 2 + 2}`,
      });
    }

    for (let k = 0; k < count - 1; k++) {
      builtLeaves.push({
        id: `pub-leaf-nocover-${k}`,
        front: { imageUrl: innerSpreads[k].imageUrl, side: 'right', label: `${pageWord} ${k * 2 + 2}` },
        back: { imageUrl: innerSpreads[k + 1].imageUrl, side: 'left', label: `${pageWord} ${(k + 1) * 2 + 1}` },
      });
    }

    return {
      leaves: builtLeaves,
      spreads: builtSpreads,
      staticLeftBase: {
        imageUrl: innerSpreads[0].imageUrl,
        side: 'left' as FaceSide,
        label: `${pageWord} 1`,
      },
      staticRightBase: {
        imageUrl: innerSpreads[count - 1].imageUrl,
        side: 'right' as FaceSide,
        label: `${pageWord} ${count * 2}`,
      },
    };
  }, [hasCover, coverSpread, innerSpreads, lang]);

  const maxStep = Math.max(0, spreads.length - 1);

  const { spreadWidth, spreadHeight, singlePageWidth } = useMemo(() => {
    const normalized = (album?.aspectRatio || '50:35').replace('x', ':');
    const parts = normalized.split(':').map(Number);
    const wRatio = parts[0] || 50;
    const hRatio = parts[1] || 35;
    const spreadAspect = wRatio / hRatio;

    const isMobile = stageSize.width < 640;
    const padX = isMobile ? 28 : 120;
    const padY = isMobile ? 28 : 48;
    const availW = Math.max(240, stageSize.width - padX);
    const availH = Math.max(180, stageSize.height - padY);

    let w = availW;
    let h = w / spreadAspect;
    if (h > availH) {
      h = availH;
      w = h * spreadAspect;
    }

    const roundedSingle = Math.floor(w / 2);
    return {
      spreadWidth: roundedSingle * 2,
      spreadHeight: Math.floor(h),
      singlePageWidth: roundedSingle,
    };
  }, [album?.aspectRatio, stageSize]);

  const flipToStep = useCallback(
    (targetStep: number) => {
      const clamped = Math.max(0, Math.min(maxStep, targetStep));
      setFlippedCount((prev) => {
        if (clamped === prev) return prev;
        if (Math.abs(clamped - prev) === 1) {
          const turningLeaf = clamped > prev ? prev : clamped;
          setAnimatingLeafIdx(turningLeaf);
          if (flipTimerRef.current) window.clearTimeout(flipTimerRef.current);
          flipTimerRef.current = window.setTimeout(() => {
            setAnimatingLeafIdx(null);
          }, prefersReducedMotion ? 50 : FLIP_DURATION_MS + 40);
        } else {
          setAnimatingLeafIdx(null);
        }
        return clamped;
      });
    },
    [maxStep, prefersReducedMotion]
  );

  const handleNext = useCallback(() => flipToStep(flippedCount + 1), [flipToStep, flippedCount]);
  const handlePrev = useCallback(() => flipToStep(flippedCount - 1), [flipToStep, flippedCount]);

  useEffect(() => {
    return () => {
      if (flipTimerRef.current) window.clearTimeout(flipTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!album) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setIsAutoPlaying(false);
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsAutoPlaying(false);
        handlePrev();
      } else if (e.key === 'Home') {
        e.preventDefault();
        setIsAutoPlaying(false);
        flipToStep(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setIsAutoPlaying(false);
        flipToStep(maxStep);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [album, handleNext, handlePrev, flipToStep, maxStep]);

  useEffect(() => {
    if (!album || !isAutoPlaying) return;
    if (flippedCount >= maxStep) {
      setIsAutoPlaying(false);
      return;
    }
    const id = window.setTimeout(() => flipToStep(flippedCount + 1), 2600);
    return () => window.clearTimeout(id);
  }, [album, isAutoPlaying, flippedCount, maxStep, flipToStep]);

  const handleCopyCurrentLink = async () => {
    const url = buildShareFlipbookUrl(shareId);
    try {
      await navigator.clipboard?.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (loading) {
    return (
      <div
        className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 text-stone-200 select-none"
        style={{
          background:
            'radial-gradient(ellipse 80% 70% at 50% 48%, #262422 0%, #161514 68%, #0f0e0d 100%)',
        }}
      >
        <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
        <p className="text-sm font-medium text-stone-300">{t('Đang mở quyển album lật trang...', 'Opening 3D flipbook album...')}</p>
      </div>
    );
  }

  if (notFound || !album || spreads.length === 0) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-6 text-stone-100"
        style={{
          background:
            'radial-gradient(ellipse 80% 70% at 50% 48%, #262422 0%, #161514 68%, #0f0e0d 100%)',
        }}
      >
        <div className="max-w-md w-full bg-stone-900/90 border border-white/10 rounded-2xl p-6 text-center space-y-4 shadow-2xl">
          <div className="w-12 h-12 rounded-full bg-rose-500/15 text-rose-400 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-bold text-white">{t('Không tìm thấy album chia sẻ', 'Shared album not found')}</h1>
            <p className="text-xs text-stone-400 leading-relaxed">
              {t('Đường dẫn này có thể đã bị chủ album xóa hoặc sai mã chia sẻ.', 'This link may have been removed by the owner or the share code is invalid.')}
            </p>
          </div>
          <button
            type="button"
            onClick={onExitToEditor}
            className="h-10 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('Mở trình thiết kế album', 'Open Album Studio')}</span>
          </button>
        </div>
      </div>
    );
  }

  const currentSpread = spreads[Math.min(flippedCount, spreads.length - 1)];
  const isAtFrontCover = Boolean(hasCover && flippedCount === 0);
  const isAtBackCover = Boolean(hasCover && flippedCount === maxStep);

  const bookTranslateX = isAtFrontCover
    ? -singlePageWidth / 2
    : isAtBackCover
    ? singlePageWidth / 2
    : 0;

  const totalLeavesCount = Math.max(1, leaves.length);
  const rightStackThickness = isAtBackCover
    ? 0
    : Math.max(2, Math.round(((totalLeavesCount - flippedCount) / totalLeavesCount) * 10));
  const leftStackThickness = isAtFrontCover
    ? 0
    : Math.max(2, Math.round((flippedCount / totalLeavesCount) * 10));

  const transitionTiming = prefersReducedMotion
    ? 'none'
    : `transform ${FLIP_DURATION_MS}ms cubic-bezier(0.645, 0.045, 0.355, 1)`;

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
    const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
    touchStartRef.current = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      setIsAutoPlaying(false);
      if (dx < 0) handleNext();
      else handlePrev();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col select-none"
      style={{
        background:
          'radial-gradient(ellipse 80% 70% at 50% 48%, #262422 0%, #161514 68%, #0f0e0d 100%)',
      }}
    >
      {/* Top Bar */}
      <header className="shrink-0 h-14 px-4 sm:px-6 flex items-center justify-between gap-3 border-b border-white/10 bg-black/25 backdrop-blur-sm text-stone-100">
        <div className="flex items-center gap-2.5 min-w-0">
          <BookOpen className="w-4 h-4 text-amber-400 shrink-0" />
          <h1 className="text-sm font-semibold tracking-tight text-white truncate">
            {album.title}
          </h1>
          <span className="hidden sm:inline text-stone-500" aria-hidden="true">
            ·
          </span>
          <span className="hidden sm:inline text-xs text-stone-300 whitespace-nowrap tabular-nums">
            {currentSpread.label}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (!isAutoPlaying && flippedCount >= maxStep) flipToStep(0);
              setIsAutoPlaying((prev) => !prev);
            }}
            className={`h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
              isAutoPlaying
                ? 'bg-amber-500 text-stone-950 hover:bg-amber-400'
                : 'bg-white/10 text-stone-100 hover:bg-white/15 border border-white/10'
            }`}
          >
            {isAutoPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isAutoPlaying ? t('Dừng lật', 'Pause') : t('Tự động lật', 'Auto Flip')}</span>
          </button>

          <button
            type="button"
            onClick={handleCopyCurrentLink}
            className="h-9 px-3 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/15 text-stone-100 border border-white/10 flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
            title={t('Sao chép đường dẫn album', 'Copy album link')}
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{copied ? t('Đã chép link', 'Copied') : t('Chép link', 'Copy Link')}</span>
          </button>

          <button
            type="button"
            onClick={onExitToEditor}
            className="h-9 px-3 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/10 flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
            title={t('Quay lại trình thiết kế album', 'Back to Album Studio')}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden md:inline">{t('Tự thiết kế album', 'Design Your Own')}</span>
          </button>
        </div>
      </header>

      {/* Center 3D Book Stage */}
      <div
        ref={stageRef}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden"
      >
        <button
          type="button"
          onClick={() => {
            setIsAutoPlaying(false);
            handlePrev();
          }}
          disabled={flippedCount === 0}
          className="hidden sm:flex absolute left-4 lg:left-7 z-30 w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 text-white border border-white/15 items-center justify-center transition disabled:opacity-20 disabled:pointer-events-none cursor-pointer backdrop-blur-xs"
          aria-label="Trang trước"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => {
            setIsAutoPlaying(false);
            handleNext();
          }}
          disabled={flippedCount >= maxStep}
          className="hidden sm:flex absolute right-4 lg:right-7 z-30 w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 text-white border border-white/15 items-center justify-center transition disabled:opacity-20 disabled:pointer-events-none cursor-pointer backdrop-blur-xs"
          aria-label="Trang sau"
        >
          <ChevronRight className="w-5 h-5" />
        </button>

        <div
          style={{ perspective: '2400px', perspectiveOrigin: '50% 50%' }}
          className="relative flex items-center justify-center"
        >
          <div
            style={{
              width: spreadWidth,
              height: spreadHeight,
              transform: `translateX(${bookTranslateX}px)`,
              transition: transitionTiming,
              transformStyle: 'preserve-3d',
            }}
            className="relative"
          >
            {/* Ambient tabletop shadow */}
            <div
              className="absolute pointer-events-none rounded-sm"
              style={{
                top: 8,
                bottom: -14,
                left: isAtFrontCover ? singlePageWidth : 0,
                right: isAtBackCover ? singlePageWidth : 0,
                background: 'rgba(0, 0, 0, 0.58)',
                filter: 'blur(22px)',
                transition: prefersReducedMotion ? 'none' : `all ${FLIP_DURATION_MS}ms ease`,
              }}
            />

            {leftStackThickness > 0 && (
              <div
                className="absolute top-0 bottom-0 pointer-events-none rounded-l-[3px]"
                style={{
                  left: -leftStackThickness,
                  width: singlePageWidth + leftStackThickness,
                  background:
                    'repeating-linear-gradient(to right, #d6d3d1 0px, #f5f5f4 1px, #a8a29e 2px)',
                  boxShadow: '-3px 6px 18px rgba(0,0,0,0.45)',
                  borderLeft: '2px solid #44403c',
                }}
              />
            )}

            {rightStackThickness > 0 && (
              <div
                className="absolute top-0 bottom-0 pointer-events-none rounded-r-[3px]"
                style={{
                  left: singlePageWidth,
                  width: singlePageWidth + rightStackThickness,
                  background:
                    'repeating-linear-gradient(to left, #d6d3d1 0px, #f5f5f4 1px, #a8a29e 2px)',
                  boxShadow: '3px 6px 18px rgba(0,0,0,0.45)',
                  borderRight: '2px solid #44403c',
                }}
              />
            )}

            {staticLeftBase && (
              <div
                className="absolute top-0 left-0 overflow-hidden bg-white rounded-l-[2px]"
                style={{ width: singlePageWidth, height: spreadHeight, zIndex: 0 }}
              >
                <ImageHalfFace face={staticLeftBase} shouldLoad={flippedCount <= 3} />
              </div>
            )}

            {staticRightBase && (
              <div
                className="absolute top-0 overflow-hidden bg-white rounded-r-[2px]"
                style={{
                  left: singlePageWidth,
                  width: singlePageWidth,
                  height: spreadHeight,
                  zIndex: 0,
                }}
              >
                <ImageHalfFace face={staticRightBase} shouldLoad={flippedCount >= maxStep - 3} />
              </div>
            )}

            {leaves.map((leaf, i) => {
              const isFlipped = i < flippedCount;
              const isAnimating = animatingLeafIdx === i;
              const zIndex = isAnimating
                ? leaves.length + 30
                : isFlipped
                ? i + 1
                : leaves.length - i;

              // Preload nearby spread images (distance <= 3) for instant smooth flips
              const distance = Math.min(Math.abs(i - flippedCount), Math.abs(i - (flippedCount - 1)));
              const shouldLoad = distance <= 3 || isAnimating;

              const isFrontHardcover = leaf.front.side === 'cover-front';
              const isBackHardcover = leaf.back.side === 'cover-back';

              return (
                <div
                  key={leaf.id}
                  onClick={() => {
                    setIsAutoPlaying(false);
                    if (isFlipped) handlePrev();
                    else handleNext();
                  }}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: singlePageWidth,
                    width: singlePageWidth,
                    height: spreadHeight,
                    transformOrigin: 'left center',
                    transformStyle: 'preserve-3d',
                    transform: isFlipped ? 'rotateY(-180deg)' : 'rotateY(0deg)',
                    transition: transitionTiming,
                    zIndex,
                    willChange: isAnimating ? 'transform' : 'auto',
                  }}
                  className="cursor-pointer group"
                >
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      backfaceVisibility: 'hidden',
                      WebkitBackfaceVisibility: 'hidden',
                      transform: 'rotateY(0deg) translateZ(0.5px)',
                    }}
                    className={`overflow-hidden bg-white ${
                      isFrontHardcover ? 'rounded-r-[5px] shadow-2xl' : 'rounded-r-[2px]'
                    }`}
                  >
                    <ImageHalfFace
                      face={leaf.front}
                      shouldLoad={shouldLoad}
                      isHardcover={isFrontHardcover}
                    />
                  </div>

                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      backfaceVisibility: 'hidden',
                      WebkitBackfaceVisibility: 'hidden',
                      transform: 'rotateY(180deg) translateZ(0.5px)',
                    }}
                    className={`overflow-hidden bg-white ${
                      isBackHardcover ? 'rounded-l-[5px] shadow-2xl' : 'rounded-l-[2px]'
                    }`}
                  >
                    <ImageHalfFace
                      face={leaf.back}
                      shouldLoad={shouldLoad}
                      isHardcover={isBackHardcover}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom Controls */}
      <footer className="shrink-0 px-4 sm:px-6 py-3 border-t border-white/10 bg-black/30 backdrop-blur-sm">
        <div className="max-w-4xl mx-auto flex flex-col gap-2.5">
          <div className="flex items-center justify-center gap-1 overflow-x-auto scrollbar-none py-0.5">
            {spreads.map((sp, idx) => {
              const isActive = idx === flippedCount;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setIsAutoPlaying(false);
                    flipToStep(idx);
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition cursor-pointer tabular-nums ${
                    isActive
                      ? 'bg-white text-stone-950 font-semibold shadow-xs'
                      : 'text-stone-400 hover:text-stone-100 hover:bg-white/10'
                  }`}
                >
                  {sp.shortLabel}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setIsAutoPlaying(false);
                flipToStep(0);
              }}
              disabled={flippedCount === 0}
              className="h-10 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-stone-200 text-xs font-medium flex items-center gap-1.5 transition disabled:opacity-25 disabled:pointer-events-none cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('Về bìa đầu', 'Front Cover')}</span>
            </button>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setIsAutoPlaying(false);
                  handlePrev();
                }}
                disabled={flippedCount === 0}
                className="h-10 px-4 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium flex items-center gap-1.5 transition disabled:opacity-25 disabled:pointer-events-none cursor-pointer whitespace-nowrap shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>{t('Lật lại', 'Prev')}</span>
              </button>

              <span className="text-xs font-medium text-stone-200 tabular-nums whitespace-nowrap min-w-[96px] text-center">
                {currentSpread.label}
              </span>

              <button
                type="button"
                onClick={() => {
                  setIsAutoPlaying(false);
                  handleNext();
                }}
                disabled={flippedCount >= maxStep}
                className="h-10 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-semibold flex items-center gap-1.5 transition disabled:opacity-25 disabled:pointer-events-none cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>{t('Lật tiếp', 'Next')}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="hidden sm:flex items-center text-[11px] text-stone-400 whitespace-nowrap">
              {t('Vuốt hoặc bấm lên trang để lật', 'Swipe or click page to flip')}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
