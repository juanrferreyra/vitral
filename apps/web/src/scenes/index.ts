import type { Content } from '@vitral/shared/protocol';
import type { Layer } from '../render/warpedRenderer';
import { fireworksLayer } from './fireworks';
import { grandPrixLayer } from './grandprix';
import { hopperLayer } from './hopper';
import { riverLayer } from './river';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const FACTORIES: Record<string, (content: SceneContent) => Layer | null> = {
  river: riverLayer,
  hopper: hopperLayer,
  grandprix: grandPrixLayer,
  fireworks: fireworksLayer,
};

export function sceneLayer(content: SceneContent): Layer | null {
  return FACTORIES[content.id]?.(content) ?? null;
}
