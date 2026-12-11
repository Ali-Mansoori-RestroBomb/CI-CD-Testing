import mongoose from 'mongoose';

/**
 * Returns middleware that validates req.params for the given param names as MongoDB ObjectIds.
 * If any present param value is not a valid ObjectId, responds with 400.
 * @param {...string} paramNames - e.g. 'restaurantId', 'orderId', 'tableId'
 */
export function validateObjectId(...paramNames) {
  return (req, res, next) => {
    for (const name of paramNames) {
      const value = req.params[name];
      if (value != null && value !== '' && !mongoose.Types.ObjectId.isValid(value)) {
        return res.status(400).json({ error: `Invalid ${name}` });
      }
    }
    next();
  };
}
