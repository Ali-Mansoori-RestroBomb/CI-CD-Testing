import Restaurant from '../models/Restaurant.js';

/**
 * The POS devices registered against this outlet, and which service area each
 * sells from.
 *
 * A counter order carries no meaningful table — every one is assigned the
 * outlet's single counter-type table — so the device is the only thing that can
 * distinguish the Main counter from the Toy shop. That mapping is set here
 * rather than on the device: an owner configuring printers should not have to
 * walk to each till.
 *
 * The devices live in `Restaurant.offlineDevices[]`, which is an identity
 * registry rather than an offline reservation (see its own comment). The name
 * under-describes it now; renaming touches the offline-numbering work.
 */
const shape = (d) => ({
  deviceId: d.deviceId,
  label: d.label,
  areaName: d.areaName,
  lastSeenAt: d.lastSeenAt,
});

export async function listPosDevices(req, res, next) {
  try {
    const restaurant = await Restaurant.findById(req.user.restaurantId).select('offlineDevices').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    return res.json({ devices: (restaurant.offlineDevices || []).map(shape) });
  } catch (err) { next(err); }
}

export async function setPosDeviceArea(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { deviceId } = req.params;
    const raw = req.body?.areaName;
    const areaName = typeof raw === 'string' ? raw.trim().slice(0, 100) : '';

    const restaurant = await Restaurant.findById(restaurantId)
      .select('offlineDevices settings.serviceAreas').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    // A name that matches no configured area routes that counter's bills nowhere,
    // and does it silently. Reject rather than store it.
    if (areaName) {
      const areas = restaurant.settings?.serviceAreas || [];
      if (!areas.some((a) => a.name === areaName)) {
        return res.status(400).json({ error: 'Unknown service area' });
      }
    }

    const result = await Restaurant.updateOne(
      { _id: restaurantId, 'offlineDevices.deviceId': deviceId },
      areaName
        ? { $set: { 'offlineDevices.$.areaName': areaName } }
        : { $unset: { 'offlineDevices.$.areaName': '' } },
    );
    if (!result.matchedCount) return res.status(404).json({ error: 'Device not found' });

    const fresh = await Restaurant.findById(restaurantId).select('offlineDevices').lean();
    return res.json({ devices: (fresh?.offlineDevices || []).map(shape) });
  } catch (err) { next(err); }
}
