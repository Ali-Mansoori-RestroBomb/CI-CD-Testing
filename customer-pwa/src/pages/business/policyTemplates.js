/**
 * Standard policy wording for a restaurant's public business page — shown
 * whenever the owner has not written their own (Settings → Business page).
 * Filled from the store's own details. Plain text: blank line = new paragraph,
 * a line starting with "## " = a heading.
 *
 * This is sensible default wording for an Indian restaurant taking orders and
 * payments online, not legal advice — the owner can replace any of it.
 */

export const POLICY_PAGES = [
  { key: 'contact', title: 'Contact us' },
  { key: 'terms', title: 'Terms & Conditions' },
  { key: 'privacy', title: 'Privacy Policy' },
  { key: 'refund', title: 'Refund & Cancellation Policy' },
  { key: 'delivery', title: 'Delivery & Shipping Policy' },
];

const seller = (b) => (b.legalName && b.legalName !== b.name ? `${b.name} (${b.legalName})` : b.name);
const reach = (b) => [b.phone && `call ${b.phone}`, b.email && `email ${b.email}`].filter(Boolean).join(' or ') || 'speak to our staff';
const gstLine = (b) => (b.gstRatePercent ? ` Menu prices are shown before GST; GST at ${b.gstRatePercent}% is added on the bill.` : ' Applicable taxes are shown on the bill.');

export function terms(b) {
  return `These terms apply when you order from ${seller(b)} through this website, our QR menu, our ordering app or our kiosk. By placing an order you agree to them.

## Orders
All prices are in Indian Rupees (INR).${gstLine(b)} An order is confirmed once we accept it. If a dish becomes unavailable after you order, we will tell you and either offer a replacement or refund it as set out in our Refund & Cancellation Policy.

## Payments
You can pay by UPI, debit or credit card, net banking or wallet through our payment partner, or at the counter. Online payments are processed securely by the payment partner; we never see or store your card details.

## Food and allergies
Our dishes may contain or come into contact with nuts, dairy, gluten and other allergens. Please tell our staff about any allergy before ordering.

## Pricing errors
If a dish is shown at a wrong price because of an error, we will contact you before preparing it. You may then cancel for a full refund.

## Liability
Our responsibility for any order is limited to the amount paid for that order.

## Governing law
These terms are governed by the laws of India. Any dispute is subject to the courts at ${b.city || 'our registered location'}.

## Contact
For any question about an order, ${reach(b)}.

Online ordering on this page is provided through RestroBomb. The seller of all food and drinks is ${seller(b)}.`;
}

export function privacy(b) {
  return `This policy explains what ${seller(b)} collects when you order from us, and how we use it.

## What we collect
Your name and mobile number, the items you order, and — for delivery orders — your delivery address. If you pay online, our payment partner handles your payment details; we receive only whether the payment succeeded.

## Why we collect it
To prepare and hand over or deliver your order, send you your bill and order updates, and help you if something goes wrong with an order.

## Messages
With your consent we may send your bill or order updates on WhatsApp or SMS. You can ask us to stop at any time.

## Sharing
We do not sell your information. We share it only with the services needed to run your order: our ordering software provider (RestroBomb), our payment partner, and a delivery partner if your order is delivered.

## How long we keep it
We keep order records for as long as tax and accounting law requires, and contact details until you ask us to delete them.

## Your choices
To see, correct or delete the information we hold about you, ${reach(b)}.`;
}

export function refund(b) {
  return `## Cancelling an order
You can cancel an order for a full refund until we start preparing it. Once your food is being prepared it cannot be cancelled, because it is made fresh for you.

## If we cancel
If we cannot fulfil your order — for example a dish is unavailable or we are closing — we will cancel it and refund you in full.

## Wrong, missing or unsatisfactory items
If an item is wrong, missing or not up to standard, tell us within 2 hours of receiving your order (or at the counter before you leave). We will replace the item or refund it.

## How refunds are paid
Refunds for online payments go back to the original payment method (UPI, card, net banking or wallet). Once we approve a refund it usually reaches your account within 5–7 working days, depending on your bank. Payments made in cash at the counter are refunded at the counter.

## Contact
For a cancellation or refund, ${reach(b)}.`;
}

export function delivery(b) {
  if (!b.delivers) {
    return `${seller(b)} does not deliver or ship orders.

Orders placed on this page, our QR menu, our ordering app or our kiosk are for dine-in or for pickup at our counter${b.address ? ` at ${b.address}` : ''}. We hand your order over at the counter once it is ready; nothing is shipped.

If you have a question about collecting your order, ${reach(b)}.`;
  }
  return `## Where we deliver
We deliver to addresses within our delivery area. The ordering page checks your address and tells you before you pay whether we can deliver to it.

## Delivery charges
Any delivery charge is shown on your bill before you pay.

## Delivery time
We show an estimated delivery time when you order. It may be longer at busy times or in bad weather; we will keep you updated.

## Handover
Our rider will call you on arrival. Please keep your phone reachable. If we cannot reach you or the address is wrong, we may not be able to refund the order.

## Shipping
We deliver freshly cooked food locally only. We do not ship orders by courier.

## Contact
For a question about a delivery, ${reach(b)}.`;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "Monday: 09:00 – 22:00" lines, Monday first; [] when no hours are set. */
export function hoursLines(operatingHours) {
  const rows = Array.isArray(operatingHours) ? operatingHours : [];
  return [1, 2, 3, 4, 5, 6, 0]
    .map((d) => rows.find((r) => r.dayOfWeek === d))
    .filter(Boolean)
    .map((r) => `${DAYS[r.dayOfWeek]}: ${r.closed ? 'Closed' : `${r.opens} – ${r.closes}`}`);
}

export const TEMPLATES = { terms, privacy, refund, delivery };

/** The text a policy page shows: the owner's own, else the standard wording. */
export function policyText(key, b) {
  const own = b?.policies?.[key];
  if (typeof own === 'string' && own.trim()) return own;
  return TEMPLATES[key] ? TEMPLATES[key](b) : '';
}
