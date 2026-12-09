import { Input } from '@/components/base/input/input';
import { SearchIcon } from '@/ui/icons';

/** White field with a hairline border, matching the app's white surfaces. */
const FIELD_CLASS_NAME =
  'bg-background-primary-default ring-1 ring-border-button-default hover:ring-border-button-hover focus-within:ring-[1.5px] focus-within:ring-accent-500';

interface SearchInputProps {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/** BoardUI Input preset for filtering tables. */
export function SearchInput({ label, placeholder, value, onChange }: SearchInputProps) {
  return (
    <Input
      aria-label={label}
      type="search"
      placeholder={placeholder}
      leadingIcon={SearchIcon}
      value={value}
      onChange={onChange}
      fieldClassName={FIELD_CLASS_NAME}
      className="w-full max-w-72"
    />
  );
}
