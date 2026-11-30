export type Kernel = 'lanczos3' | 'mitchell' | 'catmull' | 'bicubic' | 'area';

export const KERNEL_LABEL: Record<Kernel, string> = {
  lanczos3: 'Lanczos 3',
  mitchell: 'Mitchell',
  catmull: 'Catmull-Rom',
  bicubic: 'Bicubic',
  area: 'Area average',
};
