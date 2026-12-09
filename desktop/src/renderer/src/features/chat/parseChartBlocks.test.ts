import { describe, expect, it } from 'vitest';
import { parseAssistantChartBlocks } from './parseChartBlocks';

describe('parseAssistantChartBlocks', () => {
  it('extracts valid bar/line/pie chart JSON blocks and returns clean Markdown', () => {
    const raw = [
      'Here is your **category sales** breakdown:',
      '',
      '```chart',
      JSON.stringify({
        chartType: 'bar',
        title: 'Sales by Category',
        valueFormat: 'currency',
        data: [
          { label: 'Mains', value: 1420 },
          { label: 'Drinks', value: 680 },
        ],
        message: 'Mains lead revenue across today.',
      }),
      '```',
    ].join('\n');

    const parsed = parseAssistantChartBlocks(raw);
    expect(parsed.cleanMarkdown).toBe('Here is your **category sales** breakdown:');
    expect(parsed.charts).toHaveLength(1);
    expect(parsed.charts[0]?.chartType).toBe('bar');
    expect(parsed.charts[0]?.data).toHaveLength(2);
  });

  it('hides incomplete trailing ```chart fences while tokens are still streaming', () => {
    const streaming = 'Analyzing payment methods now.\n\n```chart\n{"chartType":"pie","data":[';
    const parsed = parseAssistantChartBlocks(streaming);
    expect(parsed.cleanMarkdown).toBe('Analyzing payment methods now.');
    expect(parsed.charts).toHaveLength(0);
  });
});
