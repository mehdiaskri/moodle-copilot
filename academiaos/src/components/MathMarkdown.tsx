import React, { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

interface MathMarkdownProps {
  content: string;
  /** 'default' for dark text on light cards; 'inverted' for white text on dark/purple bubbles */
  variant?: 'default' | 'inverted';
  /** Compact spacing for narrow sidebar chat bubbles */
  compact?: boolean;
  className?: string;
}

/**
 * Normalize LaTeX delimiters (\[...\] -> $$...$$ and \(...\) -> $...$)
 * and upgrade inline math containing tall operators (\frac, \sum, \int, etc.)
 * with \displaystyle so KaTeX renders full-size, non-overlapping fractions,
 * while preserving fenced code blocks and inline code spans untouched.
 */
function normalizeMathDelimiters(raw: string): string {
  if (!raw) return '';

  const TALL_MATH_RE = /\\(?:frac|sum|int|iint|iiint|oint|prod|lim|bigcup|bigcap)\b/;

  // Split by fenced code blocks (```...```) or inline code (`...`)
  const segments = raw.split(/(```[\s\S]*?```|`[^`\n]+`)/g);

  return segments
    .map((segment, index) => {
      // Odd indices are captured code segments; leave them untouched
      if (index % 2 === 1) return segment;

      const withDollarDelimiters = segment
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, expr: string) => `\n\n$$\n${expr.trim()}\n$$\n\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_, expr: string) => `$${expr.trim()}$`)
        // remark-math v6 treats single-line `$$expr$$` as inline math;
        // always expand `$$...$$` to multi-line block syntax so KaTeX renders displayMode.
        .replace(/\$\$([\s\S]*?)\$\$/g, (_, expr: string) => {
          const trimmed = expr.trim();
          return trimmed ? `\n\n$$\n${trimmed}\n$$\n\n` : '';
        });

      // Split out display math ($$...$$) so we only inspect single-dollar inline math
      const displayParts = withDollarDelimiters.split(/(\$\$[\s\S]*?\$\$)/g);
      return displayParts
        .map((part, pIdx) => {
          if (pIdx % 2 === 1) return part;

          return part.replace(/(?<!\\)\$([^\n$]+?)(?<!\\)\$/g, (full, expr: string) => {
            const trimmed = expr.trim();
            if (!trimmed) return full;
            if (TALL_MATH_RE.test(trimmed) && !trimmed.includes('\\displaystyle')) {
              return `$\\displaystyle ${trimmed}$`;
            }
            return full;
          });
        })
        .join('');
    })
    .join('');
}

/**
 * Wraps a bare LaTeX math snippet (without delimiters) in $$...$$ so KaTeX renders it cleanly.
 */
export function formatStandaloneMath(snippet: string): string {
  const trimmed = snippet.trim();
  if (!trimmed) return '';
  if (
    (trimmed.startsWith('$$') && trimmed.endsWith('$$')) ||
    (trimmed.startsWith('$') && trimmed.endsWith('$')) ||
    (trimmed.startsWith('\\[') && trimmed.endsWith('\\]'))
  ) {
    return trimmed;
  }
  return `$$\n${trimmed}\n$$`;
}

export const MathMarkdown: React.FC<MathMarkdownProps> = ({
  content,
  variant = 'default',
  compact = false,
  className = '',
}) => {
  const normalized = useMemo(() => normalizeMathDelimiters(content), [content]);
  const isInverted = variant === 'inverted';

  const textSize = compact ? 'text-xs' : 'text-sm';
  const headingColor = isInverted ? 'text-white' : 'text-slate-900';
  const bodyColor = isInverted ? 'text-white/95' : 'text-slate-700';
  const mutedBorder = isInverted ? 'border-white/25' : 'border-slate-200/80';
  const inlineCodeCls = isInverted
    ? 'bg-white/15 text-white px-1 py-0.5 rounded font-mono text-[0.88em]'
    : 'bg-slate-100 text-purple-800 px-1.5 py-0.5 rounded-md font-mono text-[0.85em] border border-slate-200/70';
  const preBlockCls = isInverted
    ? 'bg-slate-950/55 text-slate-100 border border-white/15 rounded-xl p-2.5 my-2 overflow-x-auto font-mono text-[11px] leading-relaxed'
    : 'bg-slate-900 text-slate-100 rounded-2xl p-3.5 my-2.5 overflow-x-auto font-mono text-xs leading-relaxed shadow-inner';

  return (
    <div
      className={`math-markdown ${isInverted ? 'math-markdown-inverted' : ''} ${compact ? 'math-markdown-compact' : ''} ${textSize} ${bodyColor} leading-relaxed break-words ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}
        components={{
          h1: ({ children }) => (
            <h1 className={`${compact ? 'text-sm' : 'text-base'} font-bold ${headingColor} mt-3 mb-1.5 first:mt-0`}>
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className={`${compact ? 'text-xs' : 'text-[15px]'} font-bold ${headingColor} mt-3 mb-1.5 first:mt-0`}>
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className={`${compact ? 'text-xs' : 'text-sm'} font-bold ${headingColor} mt-2.5 mb-1 first:mt-0`}>
              {children}
            </h3>
          ),
          p: ({ children }) => (
            <p className={`${compact ? 'mb-1.5' : 'mb-2.5'} last:mb-0`}>{children}</p>
          ),
          ul: ({ children }) => (
            <ul className={`list-disc pl-5 ${compact ? 'my-1.5 space-y-1' : 'my-2.5 space-y-2'}`}>
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className={`list-decimal pl-5 ${compact ? 'my-1.5 space-y-1' : 'my-2.5 space-y-2'}`}>
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          strong: ({ children }) => (
            <strong className={`font-semibold ${headingColor}`}>{children}</strong>
          ),
          blockquote: ({ children }) => (
            <blockquote
              className={`border-l-2 ${isInverted ? 'border-white/50 text-white/90' : 'border-purple-400 text-slate-600 bg-purple-50/40'} pl-3 py-1 my-2 rounded-r-lg`}
            >
              {children}
            </blockquote>
          ),
          hr: () => <hr className={`my-3 border-t ${mutedBorder}`} />,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className={
                isInverted
                  ? 'underline decoration-white/60 hover:decoration-white text-white font-medium'
                  : 'text-purple-700 underline decoration-purple-300 hover:decoration-purple-600 font-medium'
              }
            >
              {children}
            </a>
          ),
          pre: ({ children }) => <pre className={preBlockCls}>{children}</pre>,
          code: ({ className: codeClassName, children, ...props }) => {
            const isBlock = Boolean(codeClassName && codeClassName.startsWith('language-'));
            if (isBlock) {
              return (
                <code className={`${codeClassName} font-mono`} {...props}>
                  {children}
                </code>
              );
            }
            return (
              <code className={inlineCodeCls} {...props}>
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-xl border border-slate-200/70">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className={isInverted ? 'bg-white/15' : 'bg-slate-100/80'}>{children}</thead>
          ),
          th: ({ children }) => (
            <th className={`px-2.5 py-1.5 font-semibold border-b ${mutedBorder} ${headingColor}`}>
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className={`px-2.5 py-1.5 border-b ${mutedBorder}`}>{children}</td>
          ),
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
};
