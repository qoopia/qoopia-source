/** Monotonic ULIDs: the ids of 5.0.x keep their form, new rows sort after them. */
const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
let lastTime = 0, last: number[] = [];
export function ulid(now = Date.now()): string {
  if (now <= lastTime) {
    now = lastTime;
    let i = 15;
    while (i >= 0 && last[i] === 31) last[i--] = 0;
    if (i >= 0) last[i]!++;
  } else {
    lastTime = now;
    last = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b & 31);
  }
  let t = '';
  for (let i = 0, n = now; i < 10; i++, n = Math.floor(n / 32)) t = A[n % 32] + t;
  return t + last.map(d => A[d]).join('');
}
