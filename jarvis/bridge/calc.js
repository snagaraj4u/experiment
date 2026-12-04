// Tier 1 calculator: plain arithmetic, percentages and tips, without eval().
// Returns { expr, value, text } or null when the request isn't a sum.

const WORDS = [
  [/\bplus\b/g, '+'], [/\bminus\b/g, '-'], [/\b(?:times|multiplied by|x)\b/g, '*'], [/×/g, '*'],
  [/\bdivided by\b|÷/g, '/'], [/\bsquared\b/g, '^2'], [/\bcubed\b/g, '^3'], [/\bto the power of\b/g, '^'],
];

export function parseCalc(input) {
  let t = String(input || '').trim().toLowerCase()
    .replace(/^(?:hey |ok |okay )?(?:jarvis[,\s]+)?/, '')
    .replace(/^(?:what(?:'s| is)|calculate|calc|compute|work out|how much is)\s+/, '')
    .replace(/[?!.=]+$/, '').replace(/,(?=\d{3}\b)/g, '').replace(/[$€£₹]/g, '').trim();
  if (!t) return null;

  // "18% tip on 64" / "tip of 15% on 80"
  let m = /^(?:an? )?(?:tip (?:of )?)?(\d+(?:\.\d+)?)\s*% tip (?:on|for) (\d+(?:\.\d+)?)$|^tip (?:of )?(\d+(?:\.\d+)?)\s*% (?:on|for) (\d+(?:\.\d+)?)$/.exec(t);
  if (m) {
    const pct = Number(m[1] ?? m[3]); const bill = Number(m[2] ?? m[4]);
    const tip = bill * pct / 100;
    return { expr: `${pct}% tip on ${bill}`, value: tip, text: `Tip at ${pct}% on ${fmt(bill)} is ${fmt(tip, 2)}, so ${fmt(bill + tip, 2)} in total.` };
  }
  // "15% of 240"
  m = /^(\d+(?:\.\d+)?)\s*(?:%|percent) of (\d+(?:\.\d+)?)$/.exec(t);
  if (m) { const v = Number(m[1]) * Number(m[2]) / 100; return { expr: t, value: v, text: `${m[1]}% of ${fmt(Number(m[2]))} is ${fmt(v)}.` }; }
  // "240 plus 15%" / "240 minus 20%"
  m = /^(\d+(?:\.\d+)?)\s*(\+|-|plus|minus|off|less)\s*(\d+(?:\.\d+)?)\s*%$/.exec(t);
  if (m) {
    const base = Number(m[1]); const p = Number(m[3]); const up = m[2] === '+' || m[2] === 'plus';
    const v = base * (1 + (up ? p : -p) / 100);
    return { expr: t, value: v, text: `${fmt(base)} ${up ? 'plus' : 'minus'} ${p}% is ${fmt(v)}.` };
  }
  // "square root of 81"
  m = /^(?:the )?square root of (\d+(?:\.\d+)?)$/.exec(t);
  if (m) { const v = Math.sqrt(Number(m[1])); return { expr: `√${m[1]}`, value: v, text: `The square root of ${m[1]} is ${fmt(v)}.` }; }

  for (const [re, op] of WORDS) t = t.replace(re, op);
  t = t.replace(/\s+/g, '');
  if (!/^[\d.+\-*/^%()]+$/.test(t) || !/\d/.test(t) || !/[+\-*/^%]/.test(t.replace(/^-/, ''))) return null;
  try {
    const v = evaluate(t);
    if (!Number.isFinite(v)) return null;
    return { expr: t, value: v, text: `${t.replace(/\*/g, ' × ').replace(/\//g, ' ÷ ').replace(/([+^-])/g, ' $1 ').replace(/\s+/g, ' ').trim().replace(/^- /, '-')} = ${fmt(v)}` };
  } catch { return null; }
}

// Recursive-descent evaluator: + - * / ^ % (as "percent of the number before it") and brackets.
function evaluate(src) {
  let i = 0;
  const peek = () => src[i];
  const num = () => {
    const m = /^\d*\.?\d+/.exec(src.slice(i));
    if (!m) throw new Error('number expected');
    i += m[0].length;
    let v = Number(m[0]);
    if (peek() === '%') { i++; v /= 100; }
    return v;
  };
  const atom = () => {
    if (peek() === '-') { i++; return -atom(); }
    if (peek() === '+') { i++; return atom(); }
    if (peek() === '(') { i++; const v = expr(); if (src[i++] !== ')') throw new Error(') expected'); return v; }
    return num();
  };
  const power = () => { const b = atom(); if (peek() === '^') { i++; return b ** power(); } return b; };
  const term = () => {
    let v = power();
    while (peek() === '*' || peek() === '/') { const op = src[i++]; const r = power(); v = op === '*' ? v * r : v / r; }
    return v;
  };
  const expr = () => {
    let v = term();
    while (peek() === '+' || peek() === '-') { const op = src[i++]; const r = term(); v = op === '+' ? v + r : v - r; }
    return v;
  };
  const v = expr();
  if (i !== src.length) throw new Error('unexpected input');
  return v;
}

function fmt(n, dp) {
  if (dp != null) return n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return Number.isInteger(n) ? n.toLocaleString('en-US') : Number(n.toPrecision(10)).toLocaleString('en-US', { maximumFractionDigits: 6 });
}
