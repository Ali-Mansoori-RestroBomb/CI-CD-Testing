/**
 * What a chain identity may do with bills (mirror of the server's `bills`
 * module: bare `bills` = Full; `:view` sees; `:pay` pays + edits a month;
 * `:manage` adds/edits/archives, skips, undoes a payment).
 * `member` is as GroupLayout holds it: null = the chain owner, undefined = not
 * answered yet (nothing allowed), else an object with `permissions`.
 */
export function billsPowersFor(member) {
  if (member === undefined) return { view: false, pay: false, manage: false };
  if (member === null) return { view: true, pay: true, manage: true };
  const perms = member.permissions || [];
  const full = perms.includes('bills');
  return {
    view: full || perms.some((p) => p.startsWith('bills:')),
    pay: full || perms.includes('bills:pay'),
    manage: full || perms.includes('bills:manage'),
  };
}
