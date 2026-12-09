/** Poses of the voice orb. They map onto the voice pipeline states in AGENTS.md §3. */
export const ORB_POSES = ['idle', 'listening', 'thinking', 'speaking'] as const;

export type OrbPose = (typeof ORB_POSES)[number];
