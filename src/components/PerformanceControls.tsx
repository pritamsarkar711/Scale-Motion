import { useState } from 'react';
import { Badge, Button, Card, CardHead, Field, Segmented } from './ui';
import { useSettings } from '../state/settings';
import { activeBackend, gpuAvailable, releaseAll } from '../engine/onnx';
import { parallelLimit, profileFor, type AccelerationMode, type MemoryMode } from '../engine/performance';
import { toast } from '../state/ui';

/**
 * Shared hardware controls for every tool that decodes, upscales, mattes or
 * traces. Keeping them in one small card means the choice is discoverable
 * where the heat is generated, not buried three screens away in Settings.
 */
export function PerformanceControls({ compact = false }: { compact?: boolean }) {
  const acceleration = useSettings((s) => s.acceleration);
  const memoryMode = useSettings((s) => s.memoryMode);
  const batchConcurrency = useSettings((s) => s.batchConcurrency);
  const setPreference = useSettings((s) => s.setPreference);
  const [backend, setBackend] = useState(activeBackend());
  const profile = profileFor(memoryMode);
  const gpu = gpuAvailable();
  const parallel = parallelLimit(memoryMode, batchConcurrency);

  const changeAcceleration = async (value: AccelerationMode) => {
    if (value === acceleration) return;
    setPreference('acceleration', value);
    // Drop existing sessions so the new backend choice actually takes effect
    // and the old execution provider releases its VRAM immediately.
    await releaseAll();
    setBackend(activeBackend());
    toast.info(value === 'cpu' ? 'CPU mode · WebGPU disabled' : value === 'gpu' ? 'GPU mode · WebGPU preferred' : 'Auto mode · WebGPU when available');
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
      <CardHead
        title="Performance"
        icon="cpu"
        actions={
          compact ? undefined : (
            <Badge tone={gpu && acceleration !== 'cpu' ? 'ok' : 'plain'}>
              {acceleration === 'cpu' ? 'CPU forced' : backend === 'webgpu' ? 'WebGPU active' : gpu ? 'WebGPU ready' : 'CPU fallback'}
            </Badge>
          )
        }
      />
      <div className="card-body col" style={{ gap: 12 }}>
        <Field label="Hardware acceleration">
          <Segmented
            value={acceleration}
            onChange={(value) => void changeAcceleration(value)}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'gpu', label: 'GPU', disabled: !gpu, title: gpu ? 'Force WebGPU where the model supports it' : 'WebGPU is not exposed by this browser' },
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
        {!compact && <p className="tiny muted" style={{ margin: 0 }}>{profile.description}</p>}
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
          {!compact && (
            <span className="tiny muted">
              {profile.tileSize}px tiles · up to {profile.traceEdge}px trace
            </span>
          )}
          <Button
            size="sm"
            variant="quiet"
            icon="refresh"
            onClick={async () => {
              await releaseAll();
              setBackend(activeBackend());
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
