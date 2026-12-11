export const MSG = {
  EXPORT_CAPTURED: 'connect.export.captured',
  SYNC_NOW: 'connect.sync.now',
  STATUS_REQUEST: 'connect.status.request',
  STATUS_UPDATE: 'connect.status.update',
  POS_TAB_FOCUSED: 'connect.pos.focused',
} as const;

export type MsgType = (typeof MSG)[keyof typeof MSG];

export function isMessage(x: unknown): x is { type: MsgType } {
  return !!x && typeof x === 'object' && 'type' in x &&
    Object.values(MSG).includes((x as { type: string }).type as MsgType);
}
