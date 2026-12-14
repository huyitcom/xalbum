import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  BookOpen,
  RotateCcw,
  Pencil,
  Share2,
} from 'lucide-react';
import { AlbumPage } from '../types';
import { PosterCanvas, getPosterBaseDimensions } from './PosterCanvas';
import { useLanguage } from '../context/LanguageContext';

interface AlbumFlipbookModalProps {
  isOpen: boolean;
  onClose: () => void;
  pages: AlbumPage[];
  projectName?: string;
  onJumpToEditPage?: (pageIndex: number) => void;
  onOpenShareModal?: () => void;
}

type FaceType = 'left' | 'right' | 'cover-front' | 'cover-back';

interface SheetFace {
  page: AlbumPage;
  originalIndex: number;
  side: FaceType;
  label: string;
}

interface BookLeaf {
  id: string;
  front: SheetFace;
  back: SheetFace;
}

interface SpreadInfo {
  label: string;
  shortLabel: string;
  editPageIndex: number;
  isCoverFront?: boolean;
  isCoverBack?: boolean;
}

const FLIP_DURATION_MS = 780;

/**
 * Renders one exact half of a full PosterCanvas spread (or exact front/back cover crop)
 * with pixel-accurate scaling and zero distortion.
 */
const HalfPageView: React.FC<{
  face: SheetFace;
  pageWidth: number;
  pageHeight: number;
  shouldRenderCanvas: boolean;
  isHardcover?: boolean;
}> = React.memo(({ face, pageWidth, pageHeight, shouldRenderCanvas, isHardcover }) => {
  const { page, side } = face;
  const { baseWidth, baseHeight } = useMemo(
    () => getPosterBaseDimensions(page.templateId, page.posterSettings),
    [page.templateId, page.posterSettings]
  );

  // Compute exact transform to crop the target half or cover panel into pageWidth x pageHeight
  const transformStyle = useMemo(() => {
    const spreadWidth = pageWidth * 2;

    if (side === 'cover-front') {
      // Cover templates: Back Cover 0%..47%, Spine 47%..53%, Front Cover 53%..100%
      const coverScale = Math.max(pageWidth / (baseWidth * 0.47), pageHeight / baseHeight);
      const renderedHeight = baseHeight * coverScale;
      const offsetLeft = -(baseWidth * 0.53 * coverScale);
      const offsetTop = -((renderedHeight - pageHeight) / 2);
      return {
        left: offsetLeft,
        top: offsetTop,
        width: baseWidth,
        height: baseHeight,
        transform: `scale(${coverScale})`,
        transformOrigin: 'top left' as const,
      };
    }

    if (side === 'cover-back') {
      const coverScale = Math.max(pageWidth / (baseWidth * 0.47), pageHeight / baseHeight);
      const renderedHeight = baseHeight * coverScale;
      const offsetTop = -((renderedHeight - pageHeight) / 2);
      return {
        left: 0,
        top: offsetTop,
        width: baseWidth,
        height: baseHeight,
        transform: `scale(${coverScale})`,
        transformOrigin: 'top left' as const,
      };
    }

    // Inner spread half (left 0..50% or right 50..100%)
    const scaleX = spreadWidth / baseWidth;
    const scaleY = pageHeight / baseHeight;
    const uniformScale = Math.max(scaleX, scaleY);
    const renderedSpreadW = baseWidth * uniformScale;
    const renderedSpreadH = baseHeight * uniformScale;
    const offsetTop = -((renderedSpreadH - pageHeight) / 2);
    const offsetLeft =
      side === 'left'
        ? -((renderedSpreadW / 2 - pageWidth) / 2)
        : -(renderedSpreadW / 2) - (renderedSpreadW / 2 - pageWidth) / 2;

    return {
      left: offsetLeft,
      top: offsetTop,
      width: baseWidth,
      height: baseHeight,
      transform: `scale(${uniformScale})`,
      transformOrigin: 'top left' as const,
    };
  }, [baseWidth, baseHeight, pageWidth, pageHeight, side]);

  const isRightSide = side === 'right' || side === 'cover-front';

  return (
    <div
      className="relative w-full h-full overflow-hidden select-none"
      style={{ backgroundColor: page.posterSettings?.bgColor || '#ffffff' }}
    >
      {shouldRenderCanvas ? (
        <div className="absolute pointer-events-none" style={transformStyle}>
          <PosterCanvas
            templateId={page.templateId}
            slots={page.slots}
            textConfig={page.textConfig}
            customTexts={page.customTexts || []}
            posterSettings={page.posterSettings}
            previewMode={true}
          />
        </div>
      ) : (
        <div className="w-full h-full bg-stone-100" />
      )}

      {/* Subtle realistic layflat center spine crease lighting */}
      {!isHardcover && (
        <div
          className="absolute inset-y-0 pointer-events-none z-20"
          style={
            isRightSide
              ? {
                  left: 0,
                  width: '28px',
                  background:
                    'linear-gradient(to right, rgba(0,0,0,0.22) 0%, rgba(0,0,0,0.08) 28%, rgba(255,255,255,0.06) 58%, rgba(0,0,0,0) 100%)',
                }
              : {
                  right: 0,
                  width: '28px',
                  background:
                    'linear-gradient(to left, rgba(0,0,0,0.24) 0%, rgba(0,0,0,0.09) 30%, rgba(0,0,0,0) 100%)',
                }
          }
        />
      )}

      {/* Subtle hardcover binding groove & sheen on Front / Back Cover */}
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
            style={{
              boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.16)',
            }}
          />
        </>
      )}
    </div>
  );
});

HalfPageView.displayName = 'HalfPageView';

export const AlbumFlipbookModal: React.FC<AlbumFlipbookModalProps> = ({
  isOpen,
  onClose,
  pages,
  projectName = 'Album Cưới',
  onJumpToEditPage,
  onOpenShareModal,
}) => {
  const { t, lang } = useLanguage();
  // Separate inner spreads and cover spread while retaining original editor indexes
  const { innerEntries, coverEntry } = useMemo<{
    innerEntries: { page: AlbumPage; originalIndex: number }[];
    coverEntry: { page: AlbumPage; originalIndex: number } | null;
  }>(() => {
    const inner: { page: AlbumPage; originalIndex: number }[] = [];
    let cover: { page: AlbumPage; originalIndex: number } | null = null;
    for (let idx = 0; idx < pages.length; idx++) {
      const p = pages[idx];
      if (p.templateId?.startsWith('cover-') && !cover) {
        cover = { page: p, originalIndex: idx };
      } else {
        inner.push({ page: p, originalIndex: idx });
      }
    }
    return { innerEntries: inner, coverEntry: cover };
  }, [pages]);

  const hasCover = Boolean(coverEntry);

  // Build physical 3D book leaves and spread states
  const { leaves, spreads, staticLeftBase, staticRightBase } = useMemo(() => {
    const builtLeaves: BookLeaf[] = [];
    const builtSpreads: SpreadInfo[] = [];
    const frontCoverText = lang === 'en' ? 'Front Cover' : 'Bìa trước';
    const backCoverText = lang === 'en' ? 'Back Cover' : 'Bìa sau';
    const pageWord = lang === 'en' ? 'Page' : 'Trang';
    const pagesWord = lang === 'en' ? 'Pages' : 'Trang';

    if (hasCover && coverEntry) {
      // State 0: Closed Front Cover
      builtSpreads.push({
        label: frontCoverText,
        shortLabel: frontCoverText,
        editPageIndex: coverEntry.originalIndex,
        isCoverFront: true,
      });

      if (innerEntries.length > 0) {
        // Leaf 0: Front = Cover Front, Back = Inner[0] Left
        builtLeaves.push({
          id: 'leaf-front-cover',
          front: {
            page: coverEntry.page,
            originalIndex: coverEntry.originalIndex,
            side: 'cover-front',
            label: frontCoverText,
          },
          back: {
            page: innerEntries[0].page,
            originalIndex: innerEntries[0].originalIndex,
            side: 'left',
            label: `${pageWord} 1`,
          },
        });

        // Inner leaves connecting right of spread k-1 to left of spread k
        for (let k = 1; k < innerEntries.length; k++) {
          builtSpreads.push({
            label: `${pagesWord} ${(k - 1) * 2 + 1} – ${k * 2}`,
            shortLabel: `${(k - 1) * 2 + 1}-${k * 2}`,
            editPageIndex: innerEntries[k - 1].originalIndex,
          });
          builtLeaves.push({
            id: `leaf-inner-${k}`,
            front: {
              page: innerEntries[k - 1].page,
              originalIndex: innerEntries[k - 1].originalIndex,
              side: 'right',
              label: `${pageWord} ${k * 2}`,
            },
            back: {
              page: innerEntries[k].page,
              originalIndex: innerEntries[k].originalIndex,
              side: 'left',
              label: `${pageWord} ${k * 2 + 1}`,
            },
          });
        }

        // Last inner spread state
        const lastIdx = innerEntries.length - 1;
        builtSpreads.push({
          label: `${pagesWord} ${lastIdx * 2 + 1} – ${lastIdx * 2 + 2}`,
          shortLabel: `${lastIdx * 2 + 1}-${lastIdx * 2 + 2}`,
          editPageIndex: innerEntries[lastIdx].originalIndex,
        });

        // Final Leaf: Front = Last Inner Right, Back = Cover Back
        builtLeaves.push({
          id: 'leaf-back-cover',
          front: {
            page: innerEntries[lastIdx].page,
            originalIndex: innerEntries[lastIdx].originalIndex,
            side: 'right',
            label: `${pageWord} ${lastIdx * 2 + 2}`,
          },
          back: {
            page: coverEntry.page,
            originalIndex: coverEntry.originalIndex,
            side: 'cover-back',
            label: backCoverText,
          },
        });
      } else {
        // Cover-only edge case
        builtLeaves.push({
          id: 'leaf-cover-only',
          front: {
            page: coverEntry.page,
            originalIndex: coverEntry.originalIndex,
            side: 'cover-front',
            label: frontCoverText,
          },
          back: {
            page: coverEntry.page,
            originalIndex: coverEntry.originalIndex,
            side: 'cover-back',
            label: backCoverText,
          },
        });
      }

      // Final State: Closed Back Cover
      builtSpreads.push({
        label: backCoverText,
        shortLabel: backCoverText,
        editPageIndex: coverEntry.originalIndex,
        isCoverBack: true,
      });

      return {
        leaves: builtLeaves,
        spreads: builtSpreads,
        staticLeftBase: null as SheetFace | null,
        staticRightBase: null as SheetFace | null,
      };
    }

    // No Cover: direct spread-to-spread flipbook
    const count = innerEntries.length;
    if (count === 0) {
      return {
        leaves: [],
        spreads: [],
        staticLeftBase: null as SheetFace | null,
        staticRightBase: null as SheetFace | null,
      };
    }

    for (let k = 0; k < count; k++) {
      builtSpreads.push({
        label: `${pagesWord} ${k * 2 + 1} – ${k * 2 + 2}`,
        shortLabel: `${k * 2 + 1}-${k * 2 + 2}`,
        editPageIndex: innerEntries[k].originalIndex,
      });
    }

    for (let k = 0; k < count - 1; k++) {
      builtLeaves.push({
        id: `leaf-nocover-${k}`,
        front: {
          page: innerEntries[k].page,
          originalIndex: innerEntries[k].originalIndex,
          side: 'right',
          label: `${pageWord} ${k * 2 + 2}`,
        },
        back: {
          page: innerEntries[k + 1].page,
          originalIndex: innerEntries[k + 1].originalIndex,
          side: 'left',
          label: `${pageWord} ${(k + 1) * 2 + 1}`,
        },
      });
    }

    return {
      leaves: builtLeaves,
      spreads: builtSpreads,
      staticLeftBase: {
        page: innerEntries[0].page,
        originalIndex: innerEntries[0].originalIndex,
        side: 'left' as FaceType,
        label: `${pageWord} 1`,
      },
      staticRightBase: {
        page: innerEntries[count - 1].page,
        originalIndex: innerEntries[count - 1].originalIndex,
        side: 'right' as FaceType,
        label: `${pageWord} ${count * 2}`,
      },
    };
  }, [hasCover, coverEntry, innerEntries, lang]);

  const maxStep = Math.max(0, spreads.length - 1);
  const [flippedCount, setFlippedCount] = useState(0);
  const [animatingLeafIdx, setAnimatingLeafIdx] = useState<number | null>(null);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const flipTimerRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [stageSize, setStageSize] = useState({ width: 960, height: 560 });

  // Reset to Front Cover whenever opened
  useEffect(() => {
    if (isOpen) {
      setFlippedCount(0);
      setAnimatingLeafIdx(null);
      setIsAutoPlaying(false);
    }
  }, [isOpen]);

  // Respect prefers-reduced-motion
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  // Measure available stage dimensions dynamically
  useEffect(() => {
    if (!isOpen || !stageRef.current) return;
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
  }, [isOpen]);

  // Compute book geometry from the album's aspect ratio
  const referencePage = innerEntries[0]?.page || coverEntry?.page || pages[0];
  const { spreadWidth, spreadHeight, singlePageWidth } = useMemo(() => {
    if (!referencePage) {
      return { spreadWidth: 800, spreadHeight: 400, singlePageWidth: 400 };
    }
    const { wRatio, hRatio } = getPosterBaseDimensions(
      referencePage.templateId,
      referencePage.posterSettings
    );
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
  }, [referencePage, stageSize]);

  const flipToStep = useCallback(
    (targetStep: number) => {
      const clamped = Math.max(0, Math.min(maxStep, targetStep));
      setFlippedCount((prev) => {
        if (clamped === prev) return prev;
        // Identify the primary turning leaf to elevate above neighbors mid-flip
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

  const handleNext = useCallback(() => {
    flipToStep(flippedCount + 1);
  }, [flipToStep, flippedCount]);

  const handlePrev = useCallback(() => {
    flipToStep(flippedCount - 1);
  }, [flipToStep, flippedCount]);

  // Cleanup timer
  useEffect(() => {
    return () => {
      if (flipTimerRef.current) window.clearTimeout(flipTimerRef.current);
    };
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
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
  }, [isOpen, onClose, handleNext, handlePrev, flipToStep, maxStep]);

  // Auto-play presentation loop
  useEffect(() => {
    if (!isOpen || !isAutoPlaying) return;
    if (flippedCount >= maxStep) {
      setIsAutoPlaying(false);
      return;
    }
    const id = window.setTimeout(() => {
      flipToStep(flippedCount + 1);
    }, 2600);
    return () => window.clearTimeout(id);
  }, [isOpen, isAutoPlaying, flippedCount, maxStep, flipToStep]);

  if (!isOpen || spreads.length === 0) return null;

  const currentSpread = spreads[Math.min(flippedCount, spreads.length - 1)];
  const isAtFrontCover = Boolean(hasCover && flippedCount === 0);
  const isAtBackCover = Boolean(hasCover && flippedCount === maxStep);

  // Center the closed front/back cover seamlessly on the studio tabletop
  const bookTranslateX = isAtFrontCover
    ? -singlePageWidth / 2
    : isAtBackCover
    ? singlePageWidth / 2
    : 0;

  // Proportional paper block thickness on left & right sides (max 10px)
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

  const handleBookTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const handleBookTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
    const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
    touchStartRef.current = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      setIsAutoPlaying(false);
      if (dx < 0) {
        handleNext();
      } else {
        handlePrev();
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col select-none animate-in fade-in duration-200"
      style={{
        background:
          'radial-gradient(ellipse 80% 70% at 50% 48%, #262422 0%, #161514 68%, #0f0e0d 100%)',
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t('Chế độ xem lật trang album', 'Album Flipbook Preview')}
    >
      {/* Top Bar: Clean Editorial Header */}
      <header className="shrink-0 h-14 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-white/10 bg-black/25 backdrop-blur-sm text-stone-100">
        {/* Left: Album Title + Clean Unboxed Spread Info */}
        <div className="flex items-center gap-3 min-w-0">
          <BookOpen className="w-4 h-4 text-amber-400 shrink-0" />
          <h2 className="text-sm font-semibold tracking-tight text-white truncate">
            {projectName || t('Album Cưới', 'Wedding Album')}
          </h2>
          <span className="hidden sm:inline text-stone-500" aria-hidden="true">
            ·
          </span>
          <span className="hidden sm:inline text-xs text-stone-300 whitespace-nowrap tabular-nums">
            {currentSpread.label}
          </span>
          <span className="hidden md:inline text-stone-500" aria-hidden="true">
            ·
          </span>
          <span className="hidden md:inline text-xs text-stone-400 whitespace-nowrap tabular-nums">
            {innerEntries.length * 2} {t('trang ruột', 'inner pages')}
          </span>
        </div>

        {/* Right: Functional Controls */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Auto-play Flip Button */}
          <button
            type="button"
            onClick={() => {
              if (!isAutoPlaying && flippedCount >= maxStep) {
                flipToStep(0);
              }
              setIsAutoPlaying((prev) => !prev);
            }}
            className={`h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-amber-400 ${
              isAutoPlaying
                ? 'bg-amber-500 text-stone-950 hover:bg-amber-400'
                : 'bg-white/10 text-stone-100 hover:bg-white/15 border border-white/10'
            }`}
            title={isAutoPlaying ? t('Tạm dừng tự động lật', 'Pause auto-flip') : t('Tự động lật từng trang album', 'Auto-flip through album')}
          >
            {isAutoPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isAutoPlaying ? t('Dừng lật', 'Pause') : t('Tự động lật', 'Auto Flip')}</span>
          </button>

          {/* Share Public Flipbook Link */}
          {onOpenShareModal && (
            <button
              type="button"
              onClick={() => {
                setIsAutoPlaying(false);
                onOpenShareModal();
              }}
              className="h-9 px-3 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-stone-950 flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-amber-300"
              title={t('Tạo link chia sẻ chế độ lật trang 3D cho người khác xem', 'Create a shareable 3D flipbook link')}
            >
              <Share2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('Chia sẻ link', 'Share Link')}</span>
            </button>
          )}

          {/* Jump to Edit Current Page */}
          {onJumpToEditPage && (
            <button
              type="button"
              onClick={() => {
                setIsAutoPlaying(false);
                onJumpToEditPage(currentSpread.editPageIndex);
                onClose();
              }}
              className="h-9 px-3 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/15 text-stone-100 border border-white/10 flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-400"
              title={t('Quay lại chỉnh sửa trang đang xem', 'Jump back to edit this spread')}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('Sửa trang này', 'Edit Page')}</span>
            </button>
          )}

          {/* Close Button */}
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/10 flex items-center justify-center transition cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-white"
            title={t('Đóng chế độ lật trang (ESC)', 'Close flipbook (ESC)')}
            aria-label={t('Đóng', 'Close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Center 3D Photobook Stage */}
      <div
        ref={stageRef}
        onTouchStart={handleBookTouchStart}
        onTouchEnd={handleBookTouchEnd}
        className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden"
      >
        {/* Desktop Side Prev Arrow */}
        <button
          type="button"
          onClick={() => {
            setIsAutoPlaying(false);
            handlePrev();
          }}
          disabled={flippedCount === 0}
          className="hidden sm:flex absolute left-4 lg:left-7 z-30 w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 text-white border border-white/15 items-center justify-center transition disabled:opacity-20 disabled:pointer-events-none cursor-pointer backdrop-blur-xs focus-visible:outline-2 focus-visible:outline-white"
          title={t('Lật về trang trước (←)', 'Previous page (←)')}
          aria-label={t('Trang trước', 'Previous page')}
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        {/* Desktop Side Next Arrow */}
        <button
          type="button"
          onClick={() => {
            setIsAutoPlaying(false);
            handleNext();
          }}
          disabled={flippedCount >= maxStep}
          className="hidden sm:flex absolute right-4 lg:right-7 z-30 w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 text-white border border-white/15 items-center justify-center transition disabled:opacity-20 disabled:pointer-events-none cursor-pointer backdrop-blur-xs focus-visible:outline-2 focus-visible:outline-white"
          title={t('Lật sang trang tiếp theo (→)', 'Next page (→)')}
          aria-label={t('Trang sau', 'Next page')}
        >
          <ChevronRight className="w-5 h-5" />
        </button>

        {/* 3D Perspective Container */}
        <div
          style={{
            perspective: '2400px',
            perspectiveOrigin: '50% 50%',
          }}
          className="relative flex items-center justify-center"
        >
          {/* Photobook Wrapper (slides smoothly to keep closed front/back cover centered) */}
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
            {/* Ambient tabletop shadow beneath the active visible book area */}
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

            {/* Hardcover Backing Plate & Left Stacked Paper Edges */}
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

            {/* Hardcover Backing Plate & Right Stacked Paper Edges */}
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

            {/* Static Base Left Half (used only when album has no cover) */}
            {staticLeftBase && (
              <div
                className="absolute top-0 left-0 overflow-hidden bg-white rounded-l-[2px]"
                style={{ width: singlePageWidth, height: spreadHeight, zIndex: 0 }}
              >
                <HalfPageView
                  face={staticLeftBase}
                  pageWidth={singlePageWidth}
                  pageHeight={spreadHeight}
                  shouldRenderCanvas={flippedCount <= 2}
                />
              </div>
            )}

            {/* Static Base Right Half (used only when album has no cover) */}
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
                <HalfPageView
                  face={staticRightBase}
                  pageWidth={singlePageWidth}
                  pageHeight={spreadHeight}
                  shouldRenderCanvas={flippedCount >= maxStep - 2}
                />
              </div>
            )}

            {/* 3D Turning Leaves */}
            {leaves.map((leaf, i) => {
              const isFlipped = i < flippedCount;
              const isAnimating = animatingLeafIdx === i;

              // Exact z-index ordering so turned & unturned stacks layer naturally without z-fighting
              const zIndex = isAnimating
                ? leaves.length + 30
                : isFlipped
                ? i + 1
                : leaves.length - i;

              // Virtualization: only mount heavy PosterCanvas on leaves near current spread
              const distance = Math.min(Math.abs(i - flippedCount), Math.abs(i - (flippedCount - 1)));
              const shouldRenderCanvas = distance <= 2 || isAnimating;

              const isFrontHardcover = leaf.front.side === 'cover-front';
              const isBackHardcover = leaf.back.side === 'cover-back';

              return (
                <div
                  key={leaf.id}
                  onClick={() => {
                    setIsAutoPlaying(false);
                    if (isFlipped) {
                      handlePrev();
                    } else {
                      handleNext();
                    }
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
                  {/* FRONT FACE (visible on Right side when unflipped) */}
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
                    <HalfPageView
                      face={leaf.front}
                      pageWidth={singlePageWidth}
                      pageHeight={spreadHeight}
                      shouldRenderCanvas={shouldRenderCanvas}
                      isHardcover={isFrontHardcover}
                    />
                    {/* Subtle hover corner curl affordance on top visible right leaf */}
                    {i === flippedCount && (
                      <div
                        className="absolute bottom-0 right-0 w-12 h-12 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-200 z-30"
                        style={{
                          background:
                            'linear-gradient(315deg, rgba(0,0,0,0.22) 0%, rgba(255,255,255,0.45) 45%, transparent 52%)',
                        }}
                      />
                    )}
                  </div>

                  {/* BACK FACE (visible on Left side after leaf flips 180deg) */}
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
                    <HalfPageView
                      face={leaf.back}
                      pageWidth={singlePageWidth}
                      pageHeight={spreadHeight}
                      shouldRenderCanvas={shouldRenderCanvas}
                      isHardcover={isBackHardcover}
                    />
                    {/* Subtle hover corner curl affordance on top visible left leaf */}
                    {i === flippedCount - 1 && (
                      <div
                        className="absolute bottom-0 left-0 w-12 h-12 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-200 z-30"
                        style={{
                          background:
                            'linear-gradient(45deg, rgba(0,0,0,0.22) 0%, rgba(255,255,255,0.45) 45%, transparent 52%)',
                        }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom Controls: Navigation + Direct Spread Scrubber */}
      <footer className="shrink-0 px-4 sm:px-6 py-3 border-t border-white/10 bg-black/30 backdrop-blur-sm">
        <div className="max-w-4xl mx-auto flex flex-col gap-2.5">
          {/* Quick-Jump Spread Strip */}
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
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition cursor-pointer tabular-nums focus-visible:outline-2 focus-visible:outline-amber-400 ${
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

          {/* Primary Bottom Nav Row */}
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setIsAutoPlaying(false);
                flipToStep(0);
              }}
              disabled={flippedCount === 0}
              className="h-10 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-stone-200 text-xs font-medium flex items-center gap-1.5 transition disabled:opacity-25 disabled:pointer-events-none cursor-pointer whitespace-nowrap shrink-0"
              title={t('Về đầu quyển album', 'Back to Front Cover')}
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
              {t('Bấm lên trang hoặc dùng phím ← → để lật', 'Click page or use ← → keys to flip')}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
