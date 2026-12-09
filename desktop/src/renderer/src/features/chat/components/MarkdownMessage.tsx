import type { ReactNode } from 'react';

function renderInline(text: string): ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);

  return tokens.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="text-body-semibold text-text-primary">
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded-md bg-background-secondary-default px-1.5 py-0.5 font-mono text-caption-1-medium text-text-primary"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    return part;
  });
}

function parseTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');

  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  return /^\|?[\s:-]+\|[\s|:-]*$/.test(line.trim());
}

export interface MarkdownMessageProps {
  readonly content: string;
}

export function MarkdownMessage({ content }: MarkdownMessageProps) {
  const lines = content.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (trimmed === '') {
      i += 1;
      continue;
    }

    // Markdown Table
    const nextLine = lines[i + 1];

    if (trimmed.includes('|') && nextLine !== undefined && isTableSeparator(nextLine)) {
      const headers = parseTableCells(trimmed);
      const rows: string[][] = [];
      i += 2;

      while (i < lines.length) {
        const rowLine = (lines[i] ?? '').trim();

        if (!rowLine.includes('|')) break;
        rows.push(parseTableCells(rowLine));
        i += 1;
      }

      blocks.push(
        <div
          key={`tbl-${String(i)}`}
          className="overflow-x-auto rounded-2xl border border-separator-border bg-background-primary-default"
        >
          <table className="w-full border-collapse text-start">
            <thead>
              <tr className="border-b border-separator-border bg-background-secondary-default">
                {headers.map((header, hIdx) => (
                  <th
                    key={hIdx}
                    className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
                  >
                    {renderInline(header)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-separator-border">
              {rows.map((cells, rIdx) => (
                <tr key={rIdx}>
                  {cells.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-3 py-2 text-body-2-regular text-text-primary tabular-nums"
                    >
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Heading
    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h3 key={`h3-${String(i)}`} className="pt-1 text-body-semibold text-text-primary">
          {renderInline(trimmed.slice(4))}
        </h3>,
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith('## ')) {
      blocks.push(
        <h2 key={`h2-${String(i)}`} className="pt-1 text-title-3-semibold text-text-primary">
          {renderInline(trimmed.slice(3))}
        </h2>,
      );
      i += 1;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];

      while (i < lines.length) {
        const candidate = (lines[i] ?? '').trim();

        if (!/^[-*•]\s+/.test(candidate)) break;
        items.push(candidate.replace(/^[-*•]\s+/, ''));
        i += 1;
      }

      blocks.push(
        <ul key={`ul-${String(i)}`} className="flex list-disc flex-col gap-1 ps-5">
          {items.map((item, idx) => (
            <li key={idx} className="text-body-regular text-text-primary">
              {renderInline(item)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];

      while (i < lines.length) {
        const candidate = (lines[i] ?? '').trim();

        if (!/^\d+\.\s+/.test(candidate)) break;
        items.push(candidate.replace(/^\d+\.\s+/, ''));
        i += 1;
      }

      blocks.push(
        <ol key={`ol-${String(i)}`} className="flex list-decimal flex-col gap-1 ps-5">
          {items.map((item, idx) => (
            <li key={idx} className="text-body-regular text-text-primary">
              {renderInline(item)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph
    blocks.push(
      <p key={`p-${String(i)}`} className="whitespace-pre-wrap text-body-regular text-text-primary">
        {renderInline(trimmed)}
      </p>,
    );
    i += 1;
  }

  return <div className="flex flex-col gap-2.5">{blocks}</div>;
}
