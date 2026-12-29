import type { Content } from '@vitral/shared/protocol';
import type { Layer } from '../render/warpedRenderer';
import { bandLayer } from './band';
import { blackHoleLayer } from './blackhole';
import { fireworksLayer } from './fireworks';
import { flapLayer } from './flap';
import { lightningLayer } from './lightning';
import { namesLayer } from './names';
import { snakeLayer } from './snake';
import { grandPrixLayer } from './grandprix';
import { hopperLayer } from './hopper';
import { riverLayer } from './river';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const FACTORIES: Record<string, (content: SceneContent) => Layer | null> = {
  river: riverLayer,
  hopper: hopperLayer,
  grandprix: grandPrixLayer,
  fireworks: fireworksLayer,
  blackhole: blackHoleLayer,
  lightning: lightningLayer,
  names: namesLayer,
  flap: flapLayer,
  snake: snakeLayer,
  band: bandLayer,
};

export function sceneLayer(content: SceneContent): Layer | null {
  return FACTORIES[content.id]?.(content) ?? null;
}
