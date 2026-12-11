import Badge from '../../../components/ui/Badge.jsx';
import { getMinutesRemaining, WARN_MINUTES } from '../kitchenUtils.js';

export default function UrgencyBadge({ order, now }) {
  const minutesRemaining = getMinutesRemaining(order, now);
  const isOverdue = minutesRemaining <= 0;
  const isUrgent = !isOverdue && minutesRemaining < WARN_MINUTES;
  if (isOverdue) return <Badge variant="error">Overdue</Badge>;
  if (isUrgent) return <Badge variant="warning">{minutesRemaining}m left</Badge>;
  return null;
}
