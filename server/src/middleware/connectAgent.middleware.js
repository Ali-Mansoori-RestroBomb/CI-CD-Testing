import Restaurant from '../models/Restaurant.js';

export async function requireConnectAgent(req, res, next) {
  const token = req.headers['x-connect-agent-token'];
  if (!token) return res.status(401).json({ error: 'Agent token required', code: 'AGENT_TOKEN_MISSING' });

  const restaurant = await Restaurant.findOne({ 'connectAgents.token': token });
  if (!restaurant) return res.status(401).json({ error: 'Agent revoked or unknown', code: 'AGENT_REVOKED' });

  const agent = restaurant.connectAgents.find((a) => a.token === token);
  req.restaurant = restaurant;
  req.connectAgentId = agent?.agentId;
  Restaurant.updateOne(
    { _id: restaurant._id, 'connectAgents.token': token },
    { $set: { 'connectAgents.$.lastSeenAt': new Date() } }
  ).catch(() => {});
  next();
}
