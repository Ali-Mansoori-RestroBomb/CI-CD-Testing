import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Web push for a chain-console member (owner or executive). Keyed by the
 * GroupMember _id, not a restaurant: the chain console has no restaurant, and
 * a chain owner's branch token still names the same member.
 */
const GroupMemberPushSubscriptionSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', required: true },
    memberId: { type: Schema.Types.ObjectId, ref: 'GroupMember', required: true },
    subscription: {
      endpoint: { type: String, required: true },
      keys: {
        p256dh: { type: String, required: true },
        auth: { type: String, required: true },
      },
    },
    /** Permanent-looking rejections (400/403) — see push.service.js handleSendFailure. */
    pushFailure: {
      count: { type: Number },
      firstAt: { type: Date },
      lastAt: { type: Date },
      lastStatus: { type: Number },
    },
  },
  { timestamps: true }
);

GroupMemberPushSubscriptionSchema.index({ memberId: 1 });
GroupMemberPushSubscriptionSchema.index({ 'subscription.endpoint': 1, memberId: 1 }, { unique: true });

export default mongoose.model('GroupMemberPushSubscription', GroupMemberPushSubscriptionSchema);
