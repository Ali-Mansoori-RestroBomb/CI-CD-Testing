import Lead from '../models/Lead.js';
import { parsePagination, paginated } from '../utils/pagination.js';

export async function listLeads(req, res, next) {
  try {
    const { pipelineStatus, assignedTo, segment, source } = req.query;
    const filter = {};
    if (pipelineStatus) filter.pipelineStatus = pipelineStatus;
    if (assignedTo) filter.assignedTo = assignedTo;
    if (segment) filter.segment = segment;
    if (source) filter.source = source;

    const { page, limit, skip, sort } = parsePagination(req.query);
    // parsePagination always returns a sort (defaulting to { createdAt: -1 }), so its output
    // alone can't distinguish "caller asked for createdAt" from "caller asked for nothing" —
    // check req.query.sort directly. The default stays stage-entry-first: a lead that just
    // moved into a Kanban column should outrank one that's been parked there for weeks, which
    // is exactly the freshness signal a rep scans a column for. An explicit ?sort= still wins.
    // `_id: -1` is a final tiebreaker: stageEnteredAt defaults to Date.now, so a bulk import
    // (or several leads moved in the same request burst) creates exact ties on both fields.
    // Skip-based paging over a non-unique sort can both repeat rows across pages (the client's
    // seenIds guard papers over that) and silently *skip* rows between pages — a lead the
    // Kanban never shows and nothing reports. _id is unique and monotonically ordered by
    // insertion, so appending it makes the ordering total.
    const effectiveSort = req.query.sort ? sort : { stageEnteredAt: -1, createdAt: -1, _id: -1 };

    const [total, leads] = await Promise.all([
      Lead.countDocuments(filter),
      Lead.find(filter).sort(effectiveSort).skip(skip).limit(limit).lean(),
    ]);

    // Enrich with computed fields
    const now = Date.now();
    const enriched = leads.map((l) => ({
      ...l,
      // For old leads without pipelineStatus, infer from status
      pipelineStatus: l.pipelineStatus || l.status || 'new',
      daysInStage: l.stageEnteredAt ? Math.floor((now - new Date(l.stageEnteredAt).getTime()) / 86400000) : null,
      nextFollowUp: (l.followUps || []).filter((f) => !f.completed).sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt))[0] || null,
    }));

    res.json(paginated(enriched, total, { page, limit }));
  } catch (err) { next(err); }
}

export async function createLead(req, res, next) {
  try {
    const { name, restaurantName, email, phone, city, tableCount, segment, estimatedMonthlyRevenue, source } = req.body;
    if (!name && !restaurantName) return res.status(400).json({ error: 'Name or restaurant name required' });

    const lead = await Lead.create({
      name, restaurantName, email, phone, city, tableCount, segment, estimatedMonthlyRevenue,
      source: source || 'manual',
      pipelineStatus: 'new',
      stageEnteredAt: new Date(),
    });

    await req.audit('lead.create', 'sales', 'lead', lead._id, restaurantName || name, {});
    res.status(201).json(lead);
  } catch (err) { next(err); }
}

export async function updateStage(req, res, next) {
  try {
    const { id } = req.params;
    const { pipelineStatus, lostReason, lostComment } = req.body;
    if (!pipelineStatus) return res.status(400).json({ error: 'pipelineStatus required' });

    const lead = await Lead.findById(id);
    if (!lead) return res.status(404).json({ error: 'Lead not found' });

    const oldStatus = lead.pipelineStatus || lead.status || 'new';
    lead.pipelineStatus = pipelineStatus;
    lead.stageEnteredAt = new Date();

    if (pipelineStatus === 'converted') {
      lead.convertedAt = new Date();
    } else if (pipelineStatus === 'lost') {
      lead.lostAt = new Date();
      if (lostReason) lead.lostReason = lostReason;
      if (lostComment) lead.lostComment = String(lostComment).slice(0, 500);
    }

    await lead.save();

    await req.audit('lead.stage_change', 'sales', 'lead', lead._id, lead.restaurantName || lead.name, {
      before: { pipelineStatus: oldStatus },
      after: { pipelineStatus },
    });

    res.json(lead);
  } catch (err) { next(err); }
}

export async function updateLead(req, res, next) {
  try {
    const { id } = req.params;
    const allowed = ['name', 'restaurantName', 'email', 'phone', 'city', 'tableCount', 'segment', 'estimatedMonthlyRevenue', 'source', 'assignedTo', 'assignedToName', 'convertedToRestaurantId'];
    const update = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) update[key] = req.body[key];
    }
    const lead = await Lead.findByIdAndUpdate(id, { $set: update }, { new: true }).lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    res.json(lead);
  } catch (err) { next(err); }
}

export async function addNote(req, res, next) {
  try {
    const { id } = req.params;
    const { body } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Note body required' });

    const lead = await Lead.findByIdAndUpdate(id, {
      $push: { notesList: {
        body: String(body).trim().slice(0, 2000),
        addedBy: req.user.id,
        addedByName: req.user.displayName || req.user.email || 'Admin',
      }},
    }, { new: true }).lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    res.json(lead);
  } catch (err) { next(err); }
}

export async function addFollowUp(req, res, next) {
  try {
    const { id } = req.params;
    const { scheduledAt, type } = req.body;
    if (!scheduledAt || !type) return res.status(400).json({ error: 'scheduledAt and type required' });

    const lead = await Lead.findByIdAndUpdate(id, {
      $push: { followUps: {
        scheduledAt,
        type,
        addedBy: req.user.id,
        addedByName: req.user.displayName || req.user.email || 'Admin',
      }},
    }, { new: true }).lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    res.json(lead);
  } catch (err) { next(err); }
}

export async function completeFollowUp(req, res, next) {
  try {
    const { id, followUpId } = req.params;
    const { outcome } = req.body;

    const lead = await Lead.findOneAndUpdate(
      { _id: id, 'followUps._id': followUpId },
      { $set: {
        'followUps.$.completed': true,
        'followUps.$.completedAt': new Date(),
        'followUps.$.outcome': outcome ? String(outcome).slice(0, 500) : '',
      }},
      { new: true }
    ).lean();
    if (!lead) return res.status(404).json({ error: 'Lead or follow-up not found' });
    res.json(lead);
  } catch (err) { next(err); }
}

export async function getLeadDetail(req, res, next) {
  try {
    const lead = await Lead.findById(req.params.id)
      .populate('convertedToRestaurantId', 'name')
      .lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    // Enrich
    lead.pipelineStatus = lead.pipelineStatus || lead.status || 'new';
    res.json(lead);
  } catch (err) { next(err); }
}

export async function getFunnelMetrics(req, res, next) {
  try {
    const leads = await Lead.find().select('pipelineStatus status createdAt convertedAt stageEnteredAt lostReason segment source').lean();

    const total = leads.length;
    const converted = leads.filter((l) => (l.pipelineStatus || l.status) === 'converted').length;
    const lost = leads.filter((l) => (l.pipelineStatus || l.status) === 'lost').length;
    const conversionRate = (converted + lost) > 0 ? Math.round((converted / (converted + lost)) * 100) : 0;

    // Avg days to convert
    const convertedLeads = leads.filter((l) => l.convertedAt && l.createdAt);
    const avgDaysToConvert = convertedLeads.length > 0
      ? Math.round(convertedLeads.reduce((sum, l) => sum + (new Date(l.convertedAt) - new Date(l.createdAt)) / 86400000, 0) / convertedLeads.length)
      : 0;

    // By source
    const bySource = {};
    for (const l of leads) {
      const src = l.source || 'other';
      bySource[src] = (bySource[src] || 0) + 1;
    }

    // Lost reasons
    const lostReasons = {};
    for (const l of leads.filter((l) => l.lostReason)) {
      lostReasons[l.lostReason] = (lostReasons[l.lostReason] || 0) + 1;
    }

    // Pipeline counts
    const pipelineCounts = {};
    for (const l of leads) {
      const stage = l.pipelineStatus || l.status || 'new';
      pipelineCounts[stage] = (pipelineCounts[stage] || 0) + 1;
    }

    res.json({ total, converted, lost, conversionRate, avgDaysToConvert, bySource, lostReasons, pipelineCounts });
  } catch (err) { next(err); }
}
