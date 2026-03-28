import { useEffect, useRef, useState } from 'react';
import CartPage from '../../pages/customer/CartPage.jsx';

export default function CartSheet({ open, onClose }) {
  const [closing, setClosing] = useState(false);
  const sheetRef = useRef(null);
  const startY = useRef(0);
  const currentY = useRef(0);

  const handleClose = () => {
    setClosing(true);
    setTimeout(() => {
      setClosing(false);
      onClose?.();
    }, 200);
  };

  const handleTouchStart = (e) => {
    startY.current = e.touches[0].clientY;
  };

  const handleTouchMove = (e) => {
    currentY.current = e.touches[0].clientY;
    const diff = currentY.current - startY.current;
    if (diff > 0 && sheetRef.current) {
      sheetRef.current.style.transform = `translateY(${diff}px)`;
    }
  };

  const handleTouchEnd = () => {
    const diff = currentY.current - startY.current;
    if (diff > 120) {
      handleClose();
    } else if (sheetRef.current) {
      sheetRef.current.style.transform = '';
    }
    startY.current = 0;
    currentY.current = 0;
  };

  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = '';
      };
    }
  }, [open]);

  if (!open && !closing) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col">
      <div
        className={`absolute inset-0 bg-black/50 transition-opacity ${closing ? 'opacity-0' : 'opacity-100'}`}
        onClick={handleClose}
        aria-hidden
      />

      <div
        ref={sheetRef}
        className={`mt-auto flex max-h-[85vh] flex-col rounded-t-2xl bg-white shadow-xl ${
          closing ? 'animate-sheet-down' : 'animate-sheet-up'
        }`}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <div className="flex justify-center py-2">
          <div className="h-1 w-10 rounded-full bg-gray-300" />
        </div>

        <div className="max-h-[80vh] flex-1 overflow-y-auto pb-safe">
          <CartPage />
        </div>
      </div>
    </div>
  );
}
