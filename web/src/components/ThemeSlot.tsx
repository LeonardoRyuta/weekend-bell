import type { ComponentType } from 'react';

// The design lead's ThemeToggle (components/ui/ThemeToggle.tsx), if it is in the build.
const mods = import.meta.glob<{ ThemeToggle?: ComponentType }>('./ui/ThemeToggle.tsx', { eager: true });
const Toggle = Object.values(mods)[0]?.ThemeToggle;

export function ThemeSlot() {
  return Toggle ? <Toggle /> : null;
}
