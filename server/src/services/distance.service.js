/**
 * Pluggable distance service.
 * mongodb: $geoNear on Restaurant.location (2dsphere) — default, indexed, accurate.
 * haversine: Pure math, no DB.
 * google: add GOOGLE_MAPS_API_KEY (not yet implemented).
 */

import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const EARTH_RADIUS_KM = 6371;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Haversine distance between two points. Coords: [lng, lat] (GeoJSON order).
 * @param {[number, number]} coords1 - [longitude, latitude]
 * @param {[number, number]} coords2 - [longitude, latitude]
 * @returns {{ distanceKm: number }}
 */
function haversineProvider(coords1, coords2) {
  if (!coords1 || !coords2 || coords1.length < 2 || coords2.length < 2) {
    return { distanceKm: 0 };
  }
  const [lng1, lat1] = coords1;
  const [lng2, lat2] = coords2;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distanceKm = Math.round(EARTH_RADIUS_KM * c * 100) / 100;
  return { distanceKm };
}

/**
 * MongoDB $geoNear: spherical distance from restaurant to customer using 2dsphere index.
 * @param {string} restaurantId - Restaurant._id
 * @param {[number, number]} customerCoords - [longitude, latitude] GeoJSON
 * @returns {Promise<{ distanceKm: number }>}
 */
async function mongoGeoProvider(restaurantId, customerCoords) {
  if (!restaurantId || !customerCoords || customerCoords.length < 2) {
    return { distanceKm: 0 };
  }
  const id = mongoose.Types.ObjectId.isValid(restaurantId) ? new mongoose.Types.ObjectId(restaurantId) : restaurantId;
  const results = await Restaurant.aggregate([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: customerCoords },
        distanceField: 'distanceMeters',
        spherical: true,
      },
    },
    { $match: { _id: id } },
    { $limit: 1 },
    { $project: { distanceKm: { $divide: ['$distanceMeters', 1000] } } },
  ]);
  const distanceKm = results[0]?.distanceKm != null
    ? Math.round(Number(results[0].distanceKm) * 100) / 100
    : 0;
  return { distanceKm };
}

/**
 * @param {[number, number]} restaurantCoords - [longitude, latitude] GeoJSON
 * @param {[number, number]} customerCoords - [longitude, latitude] GeoJSON
 * @param {string} [provider='mongodb'] - 'mongodb' | 'haversine' | 'google'
 * @param {string} [restaurantId] - Required when provider is 'mongodb' for $geoNear
 * @returns {Promise<{ distanceKm: number } | { distanceKm: number, durationMinutes?: number }>}
 */
export async function getDistanceAndTime(restaurantCoords, customerCoords, provider = 'mongodb', restaurantId) {
  if (provider === 'google') {
    throw new Error('Google Maps provider not yet implemented');
  }
  if (provider === 'mongodb' && restaurantId) {
    return mongoGeoProvider(restaurantId, customerCoords);
  }
  return haversineProvider(restaurantCoords, customerCoords);
}
