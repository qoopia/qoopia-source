/** Secrets in stored text: a known format is cut out and named in the receipt; a long string that only
 * looks random is flagged, not cut (plan §13). Same detectors as 5.0.26 (`utils/secret-guard.ts`). */
const DETECTORS: [string, RegExp][] = [
  ['qoopia-token', /(?<![A-Za-z0-9_-])(?:q_|qa_|qr_|qc_|qcs_)(?![a-z]+(?:[_-][a-z]+)*(?![A-Za-z0-9_-]))[A-Za-z0-9_-]{16,}/],
  ['github-pat', /gh[pousr]_[A-Za-z0-9]{20,}/],
  ['github-fine-grained-pat', /github_pat_[A-Za-z0-9_]{20,}/],
  ['openai-project-key', /sk-proj-[A-Za-z0-9_-]{40,}/],
  ['anthropic-key', /sk-ant-(?:api[0-9]{2}[-_][A-Za-z0-9_-]{4,}|(?![a-z]+(?:-[a-z]+)*\b)[A-Za-z0-9_-]{12,})/],
  ['openrouter-key', /sk-or-v1-[A-Za-z0-9]{8,}/],
  ['openai-key', /sk-[A-Za-z0-9]{20,}/],
  ['aws-access-key-id', /AKIA[0-9A-Z]{16}/],
  ['aws-secret-access-key', /aws_secret_access_key[^A-Za-z0-9]{0,20}[A-Za-z0-9/+=]{40}/i],
  ['jwt', /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/],
  ['bearer-token', /\bBearer[ \t]+(?![A-Za-z]+(?:[_-][A-Za-z]+)*\b)[A-Za-z0-9._~+/=-]{20,}/i],
  ['slack-token', /xox[baprs]-[0-9A-Za-z-]{20,}/],
  ['stripe-secret-key', /sk_live_[A-Za-z0-9]{24,}/],
  ['stripe-public-key', /pk_live_[A-Za-z0-9]{24,}/],
  ['google-api-key', /AIza[0-9A-Za-z_-]{30,}/],
  ['telegram-bot-token', /\b[0-9]{8,10}:[A-Za-z0-9_-]{35}\b/],
  ['gitlab-pat', /glpat-[A-Za-z0-9_-]{20,}/],
  ['npm-token', /\bnpm_[A-Za-z0-9]{30,}/],
  ['huggingface-token', /\bhf_[A-Za-z]{30,}\b/],
  ['hex-key', /(?:\b(?:api[_-]?key|access[_-]?key|secret|token|private[_-]?key|signing[_-]?key)|(?<!\p{L})(?:ключ|токен|секрет)(?!\p{L}))["']?\s*[:=]\s*["']?[0-9a-fA-F]{32,}\b/iu],
  ['prefixed-token', /\b[a-z]{2,10}_(?=[A-Za-z0-9]*[A-Z])(?=[A-Za-z0-9]*[a-z])(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{30,}\b/],
].map(([label, re]) => [label as string, new RegExp((re as RegExp).source, (re as RegExp).flags.replace('g', '') + 'g')]);
/** A password after its label keeps the label and loses the value. */
const PASSWORD = /((?:\b(?:passw(?:or)?d|passphrase|pwd)\b|(?<!\p{L})(?:пароль|пароля|паролем|код доступа)(?!\p{L}))(?:\s+(?:от|для|к|for|of|to)\s+[^\s:=]{1,40})?(?:\s*[:=]\s*|\s+(?:is|was|это|будет|такой(?:-то)?:?|[—–-])\s*))(?!process\.env|os\.environ|env\.|config\.|settings\.|getenv|\$|\{\{|\[REDACTED:)(?:(["'«“])[^"'»”\n]{4,}["'»”]|(?=[^\s"'»”,;]{0,128}?[0-9!@#%^&*_+=~-])[^\s"'»”,;]{5,}[^\s"'»”,;.!?:)\]])/giu;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const RANDOM = /(?<![A-Za-z0-9_+/=-])[A-Za-z0-9_+/=-]{32,256}(?![A-Za-z0-9_+/=-])/g;

function entropy(s: string) {
  const counts = new Map<string, number>();
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) h -= (n / s.length) * Math.log2(n / s.length);
  return h;
}
/** `text` with known secrets replaced by `[REDACTED:<kind>]`; `cut` names the kinds, `flagged` counts look-alikes. */
export function redact(text: string): {text: string; cut: string[]; flagged: number} {
  const cut = new Set<string>();
  let out = text.replace(PRIVATE_KEY, () => (cut.add('private-key'), '[REDACTED:private-key]'));
  for (const [label, re] of DETECTORS) out = out.replace(re as RegExp, () => (cut.add(label as string), `[REDACTED:${label}]`));
  out = out.replace(PASSWORD, (_m, lead: string) => (cut.add('password'), `${lead}[REDACTED:password]`));
  let flagged = 0;
  for (const m of out.matchAll(RANDOM)) if (!/^[0-9a-f]+$/i.test(m[0]) && /\d/.test(m[0]) && /[A-Za-z]/.test(m[0]) && entropy(m[0]) > 4.2) flagged++;
  return {text: out, cut: [...cut].sort(), flagged};
}
