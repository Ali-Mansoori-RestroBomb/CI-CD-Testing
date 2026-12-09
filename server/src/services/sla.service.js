const HOUR = 60 * 60 * 1000;

const SLA_THRESHOLDS = {
  complaint: {
    normal: { firstResponse: 2 * HOUR, resolution: 24 * HOUR },
    urgent: { firstResponse: 2 * HOUR, resolution: 24 * HOUR },
  },
  ticket: {
    billing_urgent: { firstResponse: 1 * HOUR, resolution: 4 * HOUR },
    technical_urgent: { firstResponse: 2 * HOUR, resolution: 8 * HOUR },
    urgent: { firstResponse: 2 * HOUR, resolution: 8 * HOUR },
    normal: { firstResponse: 4 * HOUR, resolution: 48 * HOUR },
  },
};

export function getThresholds(type, category, priority) {
  if (type === 'complaint') return SLA_THRESHOLDS.complaint.normal;
  if (priority === 'urgent') {
    const key = `${category}_urgent`;
    return SLA_THRESHOLDS.ticket[key] || SLA_THRESHOLDS.ticket.urgent;
  }
  return SLA_THRESHOLDS.ticket.normal;
}

export function computeSlaStatus({ type, category, priority, createdAt, firstResponseAt, resolvedAt }) {
  const thresholds = getThresholds(type, category, priority);
  const created = new Date(createdAt).getTime();
  const now = Date.now();

  const frElapsed = firstResponseAt ? new Date(firstResponseAt).getTime() - created : now - created;
  const frDone = !!firstResponseAt;
  let frStatus = 'green';
  if (!frDone && frElapsed > thresholds.firstResponse) frStatus = 'red';
  else if (!frDone && frElapsed > thresholds.firstResponse * 0.75) frStatus = 'yellow';

  const resElapsed = resolvedAt ? new Date(resolvedAt).getTime() - created : now - created;
  const resDone = !!resolvedAt;
  let resStatus = 'green';
  if (!resDone && resElapsed > thresholds.resolution) resStatus = 'red';
  else if (!resDone && resElapsed > thresholds.resolution * 0.75) resStatus = 'yellow';

  return {
    firstResponse: { status: frDone ? 'done' : frStatus, elapsed: frElapsed, threshold: thresholds.firstResponse },
    resolution: { status: resDone ? 'done' : resStatus, elapsed: resElapsed, threshold: thresholds.resolution },
  };
}
