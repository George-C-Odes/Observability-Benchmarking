/**
 * Put movement (transforms and the animations that use them) inside this query, so that it is
 * off for users who ask their system for less motion. Colour and shadow changes can stay outside.
 */
export const MOTION_OK = '@media (prefers-reduced-motion: no-preference)';

/** For dense controls: gives them the full 44px on devices that are used with a finger. */
export const TOUCH = '@media (pointer: coarse)';
