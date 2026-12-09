import { z } from 'zod';

export const revenueBandSchema = z.enum([
  'UNDER_15K',
  '15K_TO_50K',
  '50K_TO_150K',
  'OVER_150K',
]);

export type RevenueBand = z.infer<typeof revenueBandSchema>;

export const teamSizeBandSchema = z.enum([
  'SOLO',
  'SMALL_2_5',
  'GROWING_6_15',
  'LARGE_16_PLUS',
]);

export type TeamSizeBand = z.infer<typeof teamSizeBandSchema>;

export const saveOnboardingInputSchema = z.object({
  businessName: z
    .string()
    .trim()
    .min(2, 'Enter your restaurant or business name')
    .max(80, 'Business name must be 80 characters or fewer'),
  ownerName: z
    .string()
    .trim()
    .min(2, 'Enter your full name')
    .max(80, 'Name must be 80 characters or fewer'),
  revenueBand: revenueBandSchema,
  teamSizeBand: teamSizeBandSchema,
});

export type SaveOnboardingInput = z.infer<typeof saveOnboardingInputSchema>;

export const onboardingProfileSchema = saveOnboardingInputSchema.extend({
  completedAt: z.string().datetime(),
});

export type OnboardingProfile = z.infer<typeof onboardingProfileSchema>;
