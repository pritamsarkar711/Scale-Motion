import { generatePromptVector } from '../../src/engine/promptVector';
import { toSvg } from '../../src/engine/vector';
import { SUBJECT_SPECS } from '../../src/engine/subjectSpecs';

export { generatePromptVector, toSvg };

export function subjectFamilies(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [key, spec] of Object.entries(SUBJECT_SPECS)) map[key] = spec.family;
  return map;
}
