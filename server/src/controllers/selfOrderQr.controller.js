import Restaurant from '../models/Restaurant.js';
import { getSelfOrderQrPayload, generateSelfOrderQRPdf } from '../services/qr.service.js';

async function loadRestaurant(req, res) {
  const restaurantId = req.user?.restaurantId;
  if (!restaurantId) { res.status(404).json({ error: 'Restaurant not found' }); return null; }
  const restaurant = await Restaurant.findById(restaurantId).select('name slug').lean();
  if (!restaurant) { res.status(404).json({ error: 'Restaurant not found' }); return null; }
  return { _id: restaurantId, name: restaurant.name, slug: restaurant.slug };
}

export async function getSelfOrderQr(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    res.json(await getSelfOrderQrPayload(restaurant));
  } catch (err) { next(err); }
}

export async function getSelfOrderQrPdf(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const buf = await generateSelfOrderQRPdf(restaurant);
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', 'attachment; filename="self-order-qr.pdf"');
    res.send(buf);
  } catch (err) { next(err); }
}
