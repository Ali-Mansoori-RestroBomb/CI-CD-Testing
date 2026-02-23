import Image from 'next/image';

export default function PhoneMockup({ src, alt, className = '', priority = false }) {
  return (
    <div className={`relative mx-auto w-[280px] ${className}`}>
      <div className="phone-frame">
        <div className="phone-notch" />
        <div className="phone-screen relative">
          <Image
            src={src}
            alt={alt}
            fill
            className="object-cover object-top"
            sizes="280px"
            priority={priority}
          />
        </div>
      </div>
    </div>
  );
}
