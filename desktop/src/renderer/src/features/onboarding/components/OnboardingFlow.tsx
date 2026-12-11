import { useState, type SubmitEvent } from 'react';
import {
  revenueBandSchema,
  saveOnboardingInputSchema,
  teamSizeBandSchema,
  type RevenueBand,
  type SaveOnboardingInput,
  type TeamSizeBand,
} from '@pos/shared/onboarding';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Input } from '@/components/base/input/input';
import { Radio, RadioGroup } from '@/components/base/radio/radio';
import { WakeWordEnrollmentPanel } from '@/features/voice';
import { ChevronLeftIcon } from '@/ui/icons';
import { REVENUE_OPTIONS, TEAM_SIZE_OPTIONS, type BandOption } from '../options';
import { StepDots } from './StepDots';

type OnboardingStep = 1 | 2 | 3 | 4;

const TOTAL_STEPS = 4;

/** White field with a hairline border that turns black on focus. */
const FIELD_CLASS_NAME =
  'bg-background-primary-default ring-1 ring-border-button-default hover:ring-border-button-hover focus-within:ring-[1.5px] focus-within:ring-accent-500';

interface StepHeading {
  readonly lead: string;
  readonly title: string;
}

const HEADINGS: Readonly<Record<OnboardingStep, StepHeading>> = {
  1: { lead: 'Welcome!', title: "Let's create your profile." },
  2: { lead: "Let's tailor the experience.", title: "What's your monthly revenue?" },
  3: { lead: 'Almost there.', title: 'How big is your team?' },
  4: { lead: 'Hands-free voice.', title: 'Teach Nami your voice.' },
};

interface OnboardingFlowProps {
  readonly saveError: string | null;
  readonly onSubmit: (input: SaveOnboardingInput) => Promise<void>;
}

interface FieldErrors {
  readonly ownerName?: string;
  readonly businessName?: string;
  readonly age?: string;
}

interface MutableFieldErrors {
  ownerName?: string;
  businessName?: string;
  age?: string;
}

interface OptionListProps<T extends string> {
  readonly label: string;
  readonly options: readonly BandOption<T>[];
  readonly value: T | null;
  readonly onSelect: (raw: string) => void;
}

/** "Select one" list of plain radios. Picking an option moves to the next step. */
function OptionList<T extends string>({ label, options, value, onSelect }: OptionListProps<T>) {
  return (
    <div className="flex flex-col gap-3">
      <span className="text-caption-1-regular text-text-tertiary">Select one</span>
      <RadioGroup
        aria-label={label}
        value={value ?? ''}
        onChange={onSelect}
        className="flex flex-col gap-3.5"
      >
        {options.map((option) => (
          <Radio key={option.value} value={option.value}>
            {option.title}
          </Radio>
        ))}
      </RadioGroup>
    </div>
  );
}

export function OnboardingFlow({ saveError, onSubmit }: OnboardingFlowProps) {
  const [step, setStep] = useState<OnboardingStep>(1);
  const [ownerName, setOwnerName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [revenueBand, setRevenueBand] = useState<RevenueBand | null>(null);
  const [teamSizeBand, setTeamSizeBand] = useState<TeamSizeBand | null>(null);
  const [wakeWordReady, setWakeWordReady] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  const clearFieldError = (field: keyof FieldErrors): void => {
    if (errors[field] === undefined) return;
    setErrors((prev) => {
      const next: MutableFieldErrors = {};

      if (field !== 'ownerName' && prev.ownerName !== undefined) next.ownerName = prev.ownerName;

      if (field !== 'businessName' && prev.businessName !== undefined) {
        next.businessName = prev.businessName;
      }

      if (field !== 'age' && prev.age !== undefined) next.age = prev.age;

      return next;
    });
  };

  const handleProfileSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const nextErrors: MutableFieldErrors = {};

    if (ownerName.trim().length < 2) nextErrors.ownerName = 'Enter your name';

    if (businessName.trim().length < 2) nextErrors.businessName = 'Enter your business name';

    if (!ageConfirmed) nextErrors.age = 'Please confirm to continue';

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);

      return;
    }

    setErrors({});
    setStep(2);
  };

  const handleRevenueSelect = (raw: string): void => {
    const parsed = revenueBandSchema.safeParse(raw);

    if (!parsed.success) return;
    setRevenueBand(parsed.data);
    setStep(3);
  };

  const handleTeamSizeSelect = (raw: string): void => {
    const parsedTeam = teamSizeBandSchema.safeParse(raw);

    if (!parsedTeam.success) return;
    setTeamSizeBand(parsedTeam.data);
    setStep(4);
  };

  const finishOnboarding = (): void => {
    const profile = saveOnboardingInputSchema.safeParse({
      businessName,
      ownerName,
      revenueBand,
      teamSizeBand,
    });

    if (!profile.success) {
      setStep(1);

      return;
    }

    void onSubmit(profile.data);
  };

  const goBack = (): void => {
    setStep((current) => (current === 4 ? 3 : current === 3 ? 2 : 1));
  };

  const heading = HEADINGS[step];

  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-background-full px-6 pb-16">
      <div className="grid w-full max-w-[730px] grid-cols-1 gap-8 sm:grid-cols-[1fr_348px] sm:gap-0">
        {/* Left: heading + back */}
        <div className="flex flex-col justify-between gap-8">
          <h1 key={step} className="onboarding-stagger max-w-[260px] text-title-2-medium tracking-tight">
            <span className="text-text-tertiary">{heading.lead}</span>{' '}
            <span className="text-text-primary">{heading.title}</span>
          </h1>

          {step > 1 ? (
            <button
              type="button"
              aria-label="Back"
              onClick={goBack}
              className="-ms-2 hidden size-8 cursor-pointer items-center justify-center rounded-lg text-text-primary outline-none transition-colors duration-150 hover:bg-background-secondary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring sm:flex"
            >
              <ChevronLeftIcon className="size-5" />
            </button>
          ) : (
            <span aria-hidden="true" className="hidden size-8 sm:block" />
          )}
        </div>

        {/* Right: step content */}
        <div key={step} className="onboarding-stagger flex flex-col gap-5">
          {step === 1 && (
            <form onSubmit={handleProfileSubmit} noValidate className="flex flex-col gap-5">
              <Input
                label="What's your name?"
                placeholder="James"
                value={ownerName}
                onChange={(value) => {
                  setOwnerName(value);
                  clearFieldError('ownerName');
                }}
                isInvalid={errors.ownerName !== undefined}
                errorMessage={errors.ownerName}
                fieldClassName={FIELD_CLASS_NAME}
                autoFocus
              />

              <Input
                label="What's your business name?"
                placeholder="Harbor Bistro"
                value={businessName}
                onChange={(value) => {
                  setBusinessName(value);
                  clearFieldError('businessName');
                }}
                isInvalid={errors.businessName !== undefined}
                errorMessage={errors.businessName}
                fieldClassName={FIELD_CLASS_NAME}
              />

              <div className="flex flex-col gap-1.5">
                <Checkbox
                  isSelected={ageConfirmed}
                  onChange={(value) => {
                    setAgeConfirmed(value);
                    clearFieldError('age');
                  }}
                  className="items-start"
                >
                  <span className="text-caption-1-regular">
                    By checking this box, you confirm you have reached the age of 18 years old (or
                    the age of legal majority where you live).
                  </span>
                </Checkbox>
                {errors.age !== undefined && (
                  <p className="text-caption-1-medium text-text-error-primary" role="alert">
                    {errors.age}
                  </p>
                )}
              </div>

              <div>
                <Button type="submit" size="small" className="rounded-xl px-3 text-caption-1-semibold">
                  Continue
                </Button>
              </div>
            </form>
          )}

          {step === 2 && (
            <OptionList
              label="Monthly revenue"
              options={REVENUE_OPTIONS}
              value={revenueBand}
              onSelect={handleRevenueSelect}
            />
          )}

          {step === 3 && (
            <OptionList
              label="Team size"
              options={TEAM_SIZE_OPTIONS}
              value={teamSizeBand}
              onSelect={handleTeamSizeSelect}
            />
          )}

          {step === 4 && (
            <div className="flex flex-col gap-5">
              <WakeWordEnrollmentPanel
                variant="onboarding"
                defaultSpeakerName={ownerName.trim() !== '' ? ownerName.trim() : 'Owner'}
                onStatusChange={(next) => {
                  setWakeWordReady(next.isReady);
                }}
              />

              <div className="flex items-center justify-between border-t border-separator-border pt-3.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  onClick={finishOnboarding}
                  className="rounded-lg px-2.5 text-caption-1-medium text-text-secondary"
                >
                  Skip for now
                </Button>

                {wakeWordReady && (
                  <Button
                    type="button"
                    variant="primary"
                    size="small"
                    onClick={finishOnboarding}
                    className="rounded-xl px-4 text-caption-1-semibold"
                  >
                    Continue
                  </Button>
                )}
              </div>
            </div>
          )}

          {saveError !== null && (
            <p role="alert" className="text-caption-1-medium text-text-error-primary">
              {saveError}
            </p>
          )}
        </div>
      </div>

      <StepDots total={TOTAL_STEPS} current={step} />
    </main>
  );
}
