import { useState, useEffect, useRef } from 'react';

const AUTO_ADVANCE_MS = 5000;

export default function BannerCarousel({ banners }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (!banners?.length || banners.length <= 1) return;
    const id = setInterval(() => {
      setActiveIndex((i) => (i + 1) % banners.length);
    }, AUTO_ADVANCE_MS);
    return () => clearInterval(id);
  }, [banners?.length]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !banners?.length) return;
    const width = el.offsetWidth;
    el.scrollTo({ left: width * activeIndex, behavior: 'smooth' });
  }, [activeIndex, banners?.length]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || !banners?.length) return;
    const width = el.offsetWidth;
    const index = Math.round(el.scrollLeft / width);
    if (index >= 0 && index < banners.length) setActiveIndex(index);
  };

  if (!banners?.length) return null;

  return (
    <section
      className="mb-4"
      role="region"
      aria-label="Offers"
    >
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex overflow-x-auto snap-x snap-mandatory scroll-smooth gap-0 pb-2"
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
      >
        {banners.map((b, i) => (
          <div
            key={i}
            className="relative shrink-0 w-full snap-center"
            style={{ minWidth: '100%' }}
          >
            {b.link ? (
              <a
                href={b.link}
                target="_blank"
                rel="noopener noreferrer"
                className="block"
              >
                <SlideContent banner={b} />
              </a>
            ) : (
              <div className="block">
                <SlideContent banner={b} />
              </div>
            )}
          </div>
        ))}
      </div>
      {banners.length > 1 && (
        <div className="flex justify-center gap-1.5 pt-1" aria-hidden="true">
          {banners.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setActiveIndex(i)}
              className={`h-2 rounded-full transition-all duration-300 ease-out ${
                i === activeIndex ? 'w-5 bg-primary-600' : 'w-2 bg-gray-300 hover:bg-gray-400'
              }`}
              aria-label={`Go to offer ${i + 1}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function SlideContent({ banner }) {
  const [imgFailed, setImgFailed] = useState(false);
  if (imgFailed) {
    return <div className="mx-4 h-32 rounded-xl bg-gray-100 sm:h-40" aria-hidden />;
  }
  return (
    <div className="relative mx-4 overflow-hidden rounded-xl bg-gray-100">
      <img
        src={banner.imageUrl}
        alt={banner.title || 'Offer'}
        className="h-32 w-full object-cover sm:h-40"
        onError={() => setImgFailed(true)}
      />
      {banner.title ? (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-3 py-2">
          <p className="text-sm font-medium text-white truncate">{banner.title}</p>
        </div>
      ) : null}
    </div>
  );
}
