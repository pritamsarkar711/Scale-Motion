import { Button, Card, CardHead, Field, Segmented } from './ui';
import { useSettings } from '../state/settings';
import { gpuAvailable, releaseAll } from '../engine/onnx';
import { parallelLimit, profileFor, type AccelerationMode, type MemoryMode } from '../engine/performance';
import { toast } from '../state/ui';

/**
 * The one hardware card. It renders in Settings only, and every engine that
 * decodes, upscales, mattes or traces reads the same three preferences from the
 * settings store, so a slow machine is tuned once rather than per tool.
 */
export function PerformanceControls() {
  const acceleration = useSettings((s) => s.acceleration);
  const memoryMode = useSettings((s) => s.memoryMode);
  const batchConcurrency = useSettings((s) => s.batchConcurrency);
  const setPreference = useSettings((s) => s.setPreference);
  const profile = profileFor(memoryMode);
  const gpu = gpuAvailable();
  const parallel = parallelLimit(memoryMode, batchConcurrency);

  const changeAcceleration = async (value: AccelerationMode) => {
    if (value === acceleration) return;
    setPreference('acceleration', value);
    // Drop existing sessions so the new backend choice actually takes effect
    // and the old execution provider releases its VRAM immediately.
    await releaseAll();
    toast.info(value === 'cpu' ? 'CPU mode' : value === 'gpu' ? 'GPU mode' : 'Auto mode');
  };

  const changeMemory = (value: MemoryMode) => {
    setPreference('memoryMode', value);
    const nextProfile = profileFor(value);
    if (batchConcurrency > nextProfile.maxParallel) {
      setPreference('batchConcurrency', nextProfile.maxParallel);
    }
  };

  return (
    <Card flush>
      <CardHead title="Performance" icon="cpu" />
      <div className="card-body col" style={{ gap: 12 }}>
        <Field label="Hardware acceleration">
          <Segmented
            value={acceleration}
            onChange={(value) => void changeAcceleration(value)}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'gpu', label: 'GPU', disabled: !gpu, title: gpu ? undefined : 'Not available' },
              { value: 'cpu', label: 'CPU' },
            ]}
            block
          />
        </Field>
        <Field label="Memory profile">
          <Segmented
            value={memoryMode}
            onChange={changeMemory}
            options={[
              { value: 'eco', label: 'Eco' },
              { value: 'balanced', label: 'Balanced' },
              { value: 'quality', label: 'Quality' },
            ]}
            block
          />
        </Field>
        <Field label="Parallel jobs">
          <Segmented
            value={String(parallel) as '1' | '2' | '3'}
            onChange={(value) => setPreference('batchConcurrency', Number(value))}
            options={(['1', '2', '3'] as const).map((value) => ({
              value,
              label: value,
              disabled: Number(value) > profile.maxParallel,
              title: Number(value) > profile.maxParallel ? `${profile.label} keeps this at ${profile.maxParallel}` : undefined,
            }))}
            block
          />
        </Field>
        <div className="row-between wrap" style={{ gap: 8 }}>
          <Button
            size="sm"
            variant="quiet"
            icon="refresh"
            onClick={async () => {
              await releaseAll();
              toast.info('Model memory released');
            }}
          >
            Free memory
          </Button>
        </div>
      </div>
    </Card>
  );
}
