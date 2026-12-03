import type { ReactNode } from 'react';
import { Segmented } from './ui';
import type { IconName } from './Icons';

/**
 * The Image/Video choice shared by Media Upscaler and Media Background Remover.
 * Each mode keeps its own route so the shell's background-task chips still know
 * which workflow is on screen, and so a job started in one mode is not disturbed
 * by switching to the other.
 */
export type MediaMode = 'image' | 'video';

export interface MediaChrome {
  title: string;
  icon: IconName;
  switch: ReactNode;
}

const MODE_OPTIONS: { value: MediaMode; label: string; icon: IconName }[] = [
  { value: 'image', label: 'Image', icon: 'image' },
  { value: 'video', label: 'Video', icon: 'video-upscale' },
];

export function MediaModeSwitch({ value, onChange }: { value: MediaMode; onChange: (mode: MediaMode) => void }) {
  return (
    <Segmented
      size="sm"
      value={value}
      onChange={onChange}
      options={MODE_OPTIONS.map((option) => ({
        ...option,
        title: option.value === 'image' ? 'Work with stills' : 'Work with clips',
      }))}
    />
  );
}
