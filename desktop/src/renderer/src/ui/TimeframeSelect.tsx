import { Select, SelectItem } from '@/components/base/select/select';
import { TIMEFRAME_LABELS, TIMEFRAMES, isTimeframe, type Timeframe } from '@/lib/timeframe';

interface TimeframeSelectProps {
  readonly value: Timeframe;
  readonly onChange: (timeframe: Timeframe) => void;
}

/** BoardUI Select preset with the app's reporting periods. */
export function TimeframeSelect({ value, onChange }: TimeframeSelectProps) {
  return (
    <Select
      aria-label="Timeframe"
      value={value}
      onChange={(key) => {
        if (isTimeframe(key)) onChange(key);
      }}
      triggerClassName="min-w-40"
    >
      {TIMEFRAMES.map((timeframe) => (
        <SelectItem key={timeframe} id={timeframe} textValue={TIMEFRAME_LABELS[timeframe]}>
          {TIMEFRAME_LABELS[timeframe]}
        </SelectItem>
      ))}
    </Select>
  );
}
