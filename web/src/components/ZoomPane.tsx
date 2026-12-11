/**
 * Панель просмотра схем: масштабирование и панорамирование.
 * Колесо мыши увеличивает/уменьшает схему относительно курсора, перетаскивание фона сдвигает её,
 * кнопки позволяют вернуться к 100% или вписать схему в область просмотра целиком.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

interface ZoomPaneProps {
  children: React.ReactNode;
  /** Натуральные размеры содержимого в px — используются для «Вписать». */
  contentWidth: number;
  contentHeight: number;
  /** Высота области просмотра (число — px, строка — любое CSS-значение). */
  viewportHeight?: number | string;
  minScale?: number;
  maxScale?: number;
  className?: string;
  viewportClassName?: string;
  hint?: string;
  /** Текущий масштаб (используется перетаскиванием внутри содержимого). */
  onScaleChange?: (scale: number) => void;
}

interface View {
  s: number;
  x: number;
  y: number;
}

const PADDING = 14;

export default function ZoomPane({
  children,
  contentWidth,
  contentHeight,
  viewportHeight = 460,
  minScale = 0.2,
  maxScale = 3,
  className = '',
  viewportClassName = '',
  hint = 'Колесо мыши — масштаб, перетаскивание фона — сдвиг',
  onScaleChange,
}: ZoomPaneProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ s: 1, x: PADDING, y: PADDING });
  const [panning, setPanning] = useState(false);

  const clamp = useCallback(
    (s: number) => Math.min(maxScale, Math.max(minScale, Number.isFinite(s) ? s : 1)),
    [maxScale, minScale],
  );

  const fit = useCallback(() => {
    if (!box.w || !box.h) return;
    const s = clamp(
      Math.min((box.w - PADDING * 2) / Math.max(1, contentWidth), (box.h - PADDING * 2) / Math.max(1, contentHeight)),
    );
    setView({
      s,
      x: Math.max(PADDING, (box.w - contentWidth * s) / 2),
      y: Math.max(PADDING, (box.h - contentHeight * s) / 2),
    });
  }, [box.w, box.h, contentWidth, contentHeight, clamp]);

  // размеры области просмотра (реагируем на изменение окна и раскладки)
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // авто-вписывание, пока пользователь не начал управлять схемой сам
  useEffect(() => {
    if (touched.current) return;
    fit();
  }, [fit]);

  useEffect(() => {
    onScaleChange?.(view.s);
  }, [view.s, onScaleChange]);

  // зум колесом к позиции курсора
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      touched.current = true;
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const step = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      setView((v) => {
        const s = clamp(v.s * step);
        const k = s / v.s;
        return { s, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [clamp]);

  const zoomBy = (factor: number) => {
    touched.current = true;
    setView((v) => {
      const s = clamp(v.s * factor);
      const k = s / v.s;
      const cx = box.w / 2;
      const cy = box.h / 2;
      return { s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    });
  };

  const resetZoom = () => {
    touched.current = true;
    setView({ s: 1, x: PADDING, y: PADDING });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element;
    // элементы с data-nopan (например, перемещаемые узлы карты) обрабатывают жест сами
    if (target.closest('[data-nopan]')) return;
    touched.current = true;
    setPanning(true);
    const startX = e.clientX;
    const startY = e.clientY;
    const origin = { ...view };
    const onMove = (ev: PointerEvent) => {
      setView({ s: origin.s, x: origin.x + (ev.clientX - startX), y: origin.y + (ev.clientY - startY) });
    };
    const onUp = () => {
      setPanning(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const percent = Math.round(view.s * 100);

  return (
    <div className={`zoom-pane ${className}`.trim()}>
      <div className="zoom-toolbar">
        <div className="zoom-tools">
          <button type="button" className="zoom-btn" onClick={() => zoomBy(1 / 1.2)} title="Уменьшить">
            −
          </button>
          <button type="button" className="zoom-btn zoom-level" onClick={resetZoom} title="Масштаб 100%">
            {percent}%
          </button>
          <button type="button" className="zoom-btn" onClick={() => zoomBy(1.2)} title="Увеличить">
            +
          </button>
          <button type="button" className="zoom-btn" onClick={fit} title="Вписать схему в область">
            Вписать
          </button>
        </div>
        <span className="zoom-hint">{hint}</span>
      </div>
      <div
        ref={boxRef}
        className={`zoom-viewport${panning ? ' panning' : ''}${viewportClassName ? ` ${viewportClassName}` : ''}`}
        style={{ height: viewportHeight }}
        onPointerDown={onPointerDown}
      >
        <div
          className="zoom-stage"
          style={{
            width: Math.max(1, contentWidth),
            height: Math.max(1, contentHeight),
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`,
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
