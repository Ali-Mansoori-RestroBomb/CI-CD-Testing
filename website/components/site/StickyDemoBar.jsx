import Button from './Button';
import { SITE } from '../../data/site';
import { waLink } from '../../lib/lead';
import { IconWhatsApp } from './icons';

export default function StickyDemoBar({ sourcePage }) {
  const wa = waLink(SITE.whatsapp.number, SITE.whatsapp.prefill);
  return (
    <div className="fixed bottom-0 inset-x-0 z-40 md:hidden bg-void/95 backdrop-blur border-t border-glassline p-3 flex gap-2">
      <Button href="/book-demo" track={`sticky_${sourcePage}`} className="flex-1">Book a Demo</Button>
      {wa && (
        <a href={wa} target="_blank" rel="noopener noreferrer" aria-label="Chat on WhatsApp"
           className="inline-flex items-center justify-center w-12 rounded-lg border border-glassline text-hi">
          <IconWhatsApp />
        </a>
      )}
    </div>
  );
}
