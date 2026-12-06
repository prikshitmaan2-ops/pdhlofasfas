import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';

interface Props {
  content: string;
  className?: string;
  inline?: boolean;
}

function healLatexControlChars(s: string): string {
  return s
    .replace(/\f/g, '\\f')
    .replace(/\u0008/g, '\\b')
    .replace(/\u000b(varepsilon|vartheta|vdash|vec)/g, '\\v$1')
    .replace(/\t(ext|heta|imes|au|an|o\b|riangle|ilde|op|race)/g, '\\t$1')
    .replace(/\r(ho|ight|angle|m\b)/g, '\\r$1');
}

function escapeCurrencyDollarsOutsideBlocks(text: string): string {
  const blocks = text.split(/(```[\s\S]*?```|`[^`]+`|\$\$[\s\S]*?\$\$)/g);
  return blocks
    .map((b) => {
      if (b.startsWith('```') || b.startsWith('`') || b.startsWith('$$')) return b;

      // Process line by line so unpaired currency $1,000 doesn't swallow the rest of a line
      return b
        .split('\n')
        .map((line) => {
          let out = '';
          let i = 0;
          while (i < line.length) {
            if (line[i] === '\\' && line[i + 1] === '$') {
              out += '\\$';
              i += 2;
              continue;
            }
            if (line[i] !== '$') {
              out += line[i++];
              continue;
            }
            // Find next unescaped $ on the same line
            let close = -1;
            for (let j = i + 1; j < line.length; j++) {
              if (line[j] === '\\') {
                j++;
                continue;
              }
              if (line[j] === '$') {
                close = j;
                break;
              }
            }
            const startsWithDigit = /^\$\d/.test(line.slice(i));
            if (close === -1) {
              // Unpaired $ -> escape if currency-like
              out += startsWithDigit ? '\\$' : '$';
              i++;
              continue;
            }
            const inner = line.slice(i + 1, close);
            // Strip braced LaTeX text-mode commands (e.g. \text{False Positive Rate}) before checking for prose
            const innerNoTextCmd = inner.replace(
              /\\(?:text|mathrm|mathbf|operatorname|mathit|textbf|mathsf)\{[^{}]*\}/g,
              ' '
            );
            const hasLatexCmd = /\\[a-zA-Z]+/.test(inner);
            // If it starts with $digit AND spans across non-LaTeX prose words (e.g. "$1,000, real output ("), treat opening $ as currency
            const spansProse =
              startsWithDigit &&
              (!hasLatexCmd || /\([^)]*$/.test(innerNoTextCmd)) &&
              /[,;]\s+[a-zA-Z]{2,}|\s+[a-zA-Z]{3,}\s+|\([^)]*$/.test(innerNoTextCmd);
            if (spansProse) {
              out += '\\$';
              i++;
              continue;
            }
            // Valid inline math span $...$
            out += line.slice(i, close + 1);
            i = close + 1;
          }
          return out;
        })
        .join('\n');
    })
    .join('');
}

function wrapBareLatexInSegment(seg: string): string {
  // 1. Wrap definitions like "\pi_t = \text{Actual inflation}" or "P_{t-1} = \text{Price index at time } t-1"
  let out = seg.replace(
    /((?:\\[a-zA-Z]+|[A-Za-z]{1,3})(?:_(?:\{[^{}]*\}|[A-Za-z0-9]+)|\^(?:\{[^{}]*\}|[A-Za-z0-9]+))*\s*=\s*\\text\{[^{}]*\}(?:\s*[A-Za-z0-9+-]+)?)/g,
    '$$$1$$'
  );

  // 2. Wrap remaining bare LaTeX commands with optional braces/subscripts/superscripts
  out = out
    .split(/(\\\$|(?<!\\)\$[^$\n]+?(?<!\\)\$)/g)
    .map((part) => {
      if (part === '\\$' || (part.startsWith('$') && part.endsWith('$'))) return part;
      return part.replace(
        /(\\[a-zA-Z]+(?:\{[^{}]*\})*(?:_(?:\{[^{}]*\}|[A-Za-z0-9]+)|\^(?:\{[^{}]*\}|[A-Za-z0-9]+))*)/g,
        '$$$1$$'
      );
    })
    .join('');

  // 3. Wrap bare math variables with sub/superscripts like R^2_{CS}, h_{ii}, X_{ik}, u_t, LL_0
  return out
    .split(/(\\\$|(?<!\\)\$[^$\n]+?(?<!\\)\$)/g)
    .map((part) => {
      if (part === '\\$' || (part.startsWith('$') && part.endsWith('$'))) return part;
      return part.replace(
        /(?<![A-Za-z0-9_\\])((?:[A-Z]{1,3}|[a-z])(?:_(?:\{[^{}]*\}|[A-Za-z0-9]+)|\^(?:\{[^{}]*\}|[A-Za-z0-9]+))+)(?![A-Za-z0-9_])/g,
        '$$$1$$'
      );
    })
    .join('');
}

function normalizeDisplayMathBlocks(text: string, inline: boolean): string {
  const parts = text.split(/(```[\s\S]*?```|`[^`]+`)/g);
  return parts
    .map((part) => {
      if (part.startsWith('```') || part.startsWith('`')) return part;
      if (inline) {
        return part.replace(/\$\$([\s\S]*?)\$\$/g, (_m, inner) => `$${inner.trim()}$`);
      }

      // Combine same-line pairs like "$$M = kPY$$ or $$P = \frac{M}{kY}$$" into one clean display block
      const merged = part.replace(
        /\$\$([^$\n]+?)\$\$\s+(or|and)\s+\$\$([^$\n]+?)\$\$/gi,
        (_m, a, conj, b) => `$$${a.trim()} \\quad \\text{${conj.toLowerCase()}} \\quad ${b.trim()}$$`
      );

      // Process line by line so indented list blocks keep their indentation and table rows stay intact
      return merged
        .split('\n')
        .map((line) => {
          const trimmed = line.trim();
          if (trimmed.startsWith('|')) return line; // never break markdown table rows
          if (!line.includes('$$')) return line;

          const indent = line.match(/^(\s*)/)?.[1] ?? '';
          // Standalone display block on its own line: $$...$$ -> $$\n...\n$$
          const standalone = trimmed.match(/^\$\$([\s\S]+?)\$\$$/);
          if (standalone) {
            return `${indent}$$\n${indent}${standalone[1].trim()}\n${indent}$$`;
          }

          // Prose + inline $$...$$ on same line: move $$...$$ onto its own display lines
          return line.replace(/\$\$([^$\n]+?)\$\$/g, (_m, inner, offset, full) => {
            const before = full.slice(0, offset).trimEnd();
            const after = full.slice(offset + _m.length).trimStart();
            const prefix = before ? '\n\n' : '';
            const suffix = after ? '\n\n' : '';
            return `${prefix}${indent}$$\n${indent}${inner.trim()}\n${indent}$$${suffix}`;
          });
        })
        .join('\n')
        .replace(/\n{3,}/g, '\n\n');
    })
    .join('');
}

export function normalizeMathText(raw: string, inline = false): string {
  if (!raw) return '';
  const healed = healLatexControlChars(raw);

  const withDollars = healed
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `$$${inner}$$`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => `$${inner}$`)
    .replace(/\$\\\$(\d[\d,]*(?:\.\d+)?)\$/g, '\\$$$1');

  const currencySafe = escapeCurrencyDollarsOutsideBlocks(withDollars);

  const tokens = currencySafe.split(/(\\\$|```[\s\S]*?```|`[^`]+`|\$\$[\s\S]*?\$\$|(?<!\\)\$[^$\n]+?(?<!\\)\$)/g);
  const wrapped = tokens
    .map((tok) => {
      if (
        tok === '\\$' ||
        tok.startsWith('```') ||
        tok.startsWith('`') ||
        tok.startsWith('$$') ||
        (tok.startsWith('$') && tok.endsWith('$'))
      ) {
        return tok;
      }
      return wrapBareLatexInSegment(tok);
    })
    .join('');

  return normalizeDisplayMathBlocks(wrapped, inline);
}

export function MathMarkdown({ content, className = '', inline = false }: Props) {
  const normalized = normalizeMathText(content, inline);

  if (inline) {
    return (
      <span className={`math-prose math-inline ${className}`}>
        <ReactMarkdown
          remarkPlugins={[remarkMath]}
          rehypePlugins={[rehypeKatex]}
          components={{
            p: ({ children }) => <>{children}</>,
          }}
        >
          {normalized}
        </ReactMarkdown>
      </span>
    );
  }

  return (
    <div className={`math-prose ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
        {normalized}
      </ReactMarkdown>
    </div>
  );
}
