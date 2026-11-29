/** What the server and the executor share: the job they exchange and the prelude before the agent's code
 * (the server needs its line count to report lines of the agent's own code). */
export type Job = {code: string; input: string; names: string[]; readOnly: string[]; deadline: number; memory: number; stack: number; outChars: number};
export const PRELUDE = `const __stringify = JSON.stringify;
globalThis.console = Object.freeze({log: (...a) => __log(JSON.stringify(a.length === 1 ? a[0] : a))});
for (const f of [function () {}, async function () {}, function* () {}, async function* () {}]) Object.defineProperty(Object.getPrototypeOf(f), 'constructor', {value: undefined});
delete globalThis.eval; delete globalThis.Function;
globalThis.qoopia = new Proxy(__api, {get(t, k) { if (k in t) return t[k]; if (typeof k === 'symbol' || k === 'then') return undefined;
  throw new Error('UNKNOWN_FUNCTION: qoopia.' + String(k) + ' does not exist; functions here: ' + Object.keys(t).filter(n => !n.includes('_')).join(', ')); }});
globalThis.input = JSON.parse(__input);
(async () => {
`;
export const CODE_LINE = PRELUDE.split('\n').length;
