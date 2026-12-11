/**
 * Просмотр изображения с масштабированием: макеты окон удобно разглядывать
 * приближенно, не открывая файл отдельно.
 */
import { useEffect, useRef, useState } from 'react';
import ZoomPane from './ZoomPane';

interface Props {
  src: string;
  alt: string;
  viewportHeight?: number;
  hint?: string;
}

export default function ZoomImage({ src, alt, viewportHeight = 420, hint }: Props) {
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 1280, h: 720 });
  const imgRef = useRef<HTMLImageElement>(null);

  // натуральные размеры нужны для корректного «Вписать»
  const measure = () => {
    const el = imgRef.current;
    if (el && el.naturalWidth) setSize({ w: el.naturalWidth, h: el.naturalHeight });
  };

  useEffect(() => {
    measure();
  }, [src]);

  return (
    <ZoomPane
      contentWidth={size.w}
      contentHeight={size.h}
      viewportHeight={viewportHeight}
      hint={hint ?? 'Колесо — масштаб, перетаскивание — сдвиг'}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        onLoad={measure}
        draggable={false}
        style={{ display: 'block', width: size.w, height: 'auto' }}
      />
    </ZoomPane>
  );
}
