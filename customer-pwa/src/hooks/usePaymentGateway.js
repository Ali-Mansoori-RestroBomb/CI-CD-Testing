import { useState, useCallback, useRef } from 'react';

const GATEWAY_SCRIPTS = {
  razorpay: 'https://checkout.razorpay.com/v1/checkout.js',
  cashfree: 'https://sdk.cashfree.com/js/v3/cashfree.js',
  // PhonePe and Paytm use redirect-based flows, no separate JS SDK needed
};

const loadedScripts = new Set();

function loadScript(src) {
  if (loadedScripts.has(src)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => { loadedScripts.add(src); resolve(true); };
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

/**
 * Universal payment gateway hook.
 * Handles Razorpay, Cashfree, PhonePe, and Paytm checkout flows.
 */
export function usePaymentGateway() {
  const [loading, setLoading] = useState(false);
  const activeRef = useRef(false);

  const openCheckout = useCallback(async ({
    gateway,
    gatewayPublicKey,
    gatewayOrderId,
    amount,
    currency = 'INR',
    restaurantName,
    customerName,
    customerPhone,
    customerEmail,
    onSuccess,
    onFailure,
    // Cashfree-specific
    paymentSessionId,
    // PhonePe/Paytm-specific
    redirectUrl,
    txnToken,
  }) => {
    if (activeRef.current) return;
    activeRef.current = true;
    setLoading(true);

    try {
      // --- Razorpay ---
      if (gateway === 'razorpay') {
        const loaded = await loadScript(GATEWAY_SCRIPTS.razorpay);
        if (!loaded || !window.Razorpay) {
          throw new Error('Failed to load Razorpay');
        }
        const options = {
          key: gatewayPublicKey,
          amount,
          currency,
          name: restaurantName || 'Restaurant',
          order_id: gatewayOrderId,
          prefill: {
            name: customerName || '',
            contact: customerPhone || '',
            email: customerEmail || '',
          },
          theme: { color: '#ea580c' },
          handler: (response) => {
            setLoading(false);
            activeRef.current = false;
            onSuccess({
              gatewayOrderId: response.razorpay_order_id,
              gatewayPaymentId: response.razorpay_payment_id,
              gatewaySignature: response.razorpay_signature,
            });
          },
          modal: {
            ondismiss: () => {
              setLoading(false);
              activeRef.current = false;
              onFailure('Payment cancelled');
            },
          },
        };
        const rzp = new window.Razorpay(options);
        rzp.on('payment.failed', (response) => {
          setLoading(false);
          activeRef.current = false;
          onFailure(response.error?.description || 'Payment failed');
        });
        rzp.open();
        return;
      }

      // --- Cashfree ---
      if (gateway === 'cashfree') {
        const loaded = await loadScript(GATEWAY_SCRIPTS.cashfree);
        if (!loaded || !window.Cashfree) {
          throw new Error('Failed to load Cashfree SDK');
        }
        const cashfree = window.Cashfree({ mode: import.meta.env.PROD ? 'production' : 'sandbox' });
        const result = await cashfree.checkout({
          paymentSessionId,
          redirectTarget: '_modal',
        });
        setLoading(false);
        activeRef.current = false;
        if (result.error) {
          onFailure(result.error.message || 'Payment failed');
        } else {
          onSuccess({
            gatewayOrderId,
            gatewayPaymentId: result.paymentDetails?.cf_payment_id || gatewayOrderId,
            gatewaySignature: result.paymentDetails?.payment_signature || '',
          });
        }
        return;
      }

      // --- PhonePe (redirect-based) ---
      if (gateway === 'phonepe') {
        if (!redirectUrl) throw new Error('PhonePe redirect URL not available');
        // Save state for return
        sessionStorage.setItem('__rb_payment_pending', JSON.stringify({
          gateway, gatewayOrderId, amount,
        }));
        window.location.href = redirectUrl;
        // Will redirect back — loading stays true
        return;
      }

      // --- Paytm (redirect-based) ---
      if (gateway === 'paytm') {
        if (!txnToken) throw new Error('Paytm transaction token not available');
        const mid = gatewayPublicKey;
        const orderId = gatewayOrderId;
        const baseUrl = import.meta.env.PROD
          ? 'https://securegw.paytm.in'
          : 'https://securegw-stage.paytm.in';
        // Save state for return
        sessionStorage.setItem('__rb_payment_pending', JSON.stringify({
          gateway, gatewayOrderId, amount,
        }));
        window.location.href = `${baseUrl}/theia/api/v1/showPaymentPage?mid=${mid}&orderId=${orderId}&txnToken=${txnToken}`;
        return;
      }

      throw new Error(`Unsupported gateway: ${gateway}`);
    } catch (err) {
      setLoading(false);
      activeRef.current = false;
      onFailure(err.message || 'Payment error');
    }
  }, []);

  return { openCheckout, loading };
}
