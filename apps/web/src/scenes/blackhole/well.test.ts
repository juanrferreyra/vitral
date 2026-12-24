import { describe, expect, it } from 'vitest';
import { insideQuad, polygonArea, type Vec2 } from '@vitral/shared/geometry';
import { TAP_WINDOWS } from '@vitral/shared/protocol';
import {
  axesAt,
  cameraFor,
  deepestOf,
  dentOf,
  depthAt,
  depthOf,
  DISC_EDGE,
  DISC_LEAN,
  discFrame,
  FALL_TIME,
  GROW,
  HOLD_FULL,
  HOLE,
  HORIZON,
  infallAt,
  infallSeen,
  lifetimeOf,
  massAt,
  MAX_LIFE,
  MIN_LIFE,
  placeHole,
  SETTLE_CAP,
  settledDepth,
  STAR,
  STREAMS,
  stretchAt,
  TAP_MASS,
  tapMass,
  tapWell,
  toSheet,
  touchedOn,
  toWall,
  enclosingCircle,
  viewBounds,
  wellsAt,
  type Well,
  NO_ZOOM,
  plainFraming,
  unzoomed,
  zoomed,
  zoomFor,
} from './well';

function screenAt(x: number, y: number, width = 0.2, height = 0.12): Vec2[] {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

const SCALE = 0.15;
const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29, 0.26, 0.16), screenAt(0.9, 0.3), screenAt(1.2, 0.31)];
const camera = cameraFor(row);
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const centerOf = (quad: Vec2[]): Vec2 => ({ x: quad.reduce((s, p) => s + p.x, 0) / 4, y: quad.reduce((s, p) => s + p.y, 0) / 4 });
const star = (mass: number, center: Vec2, born = 0, unit = SCALE): Well => ({ center, mass, unit, born, life: lifetimeOf(mass), profile: STAR });
const length = (v: Vec2) => Math.hypot(v.x, v.y);

describe('agujero negro', () => {
  it('queda en la pantalla más grande y, sin otras masas cerca, su disco cae al fondo del embudo en el medio de esa pantalla', () => {
    const hole = placeHole(row, SCALE, camera);
    const shuffled = placeHole([row[4]!, row[2]!, row[0]!, row[1]!, row[3]!], SCALE, camera);
    const tablet = row[2]!;
    const bottom = depthAt([dentOf(hole.well, 10)!], hole.well.center);
    const restSeen = toWall(camera, hole.well.center, 0);

    expect(hole.screen).toBe(2);
    expect(hole.throat).toEqual(centerOf(tablet));
    expect(distance(toWall(camera, hole.well.center, bottom), hole.throat)).toBeLessThan(1e-9);
    expect(restSeen.y).toBeLessThan(hole.throat.y);
    expect(shuffled.well.center).toEqual(hole.well.center);
  });

  it('no se evapora nunca', () => {
    const hole = placeHole(row, SCALE, camera);

    expect(massAt(hole.well, 0)).toBe(1);
    expect(massAt(hole.well, 7 * 24 * 3600)).toBe(1);
  });

  it('en una pantalla angosta el disco se achica para entrar entero', () => {
    const portrait = [{ x: 0.5, y: 0.2 }, { x: 0.56, y: 0.2 }, { x: 0.56, y: 0.32 }, { x: 0.5, y: 0.32 }];
    const narrow = placeHole([portrait], SCALE, cameraFor([portrait]));
    const roomy = [0, 0.4, 0.8].map((x) => screenAt(x, 0, 0.3, 0.3));

    expect(narrow.horizon * DISC_EDGE).toBeLessThan(0.03);
    expect(placeHole(roomy, SCALE, cameraFor(roomy)).horizon).toBeCloseTo(HORIZON * SCALE, 6);
  });
});

describe('masas que se evaporan', () => {
  it('aparecen de a poco, conservan casi toda la masa la mayor parte de su vida y se van de golpe al final', () => {
    const well = star(1, { x: 0.5, y: 0.5 }, 10);
    const life = well.life;
    const along = (fraction: number) => massAt(well, 10 + life * fraction);

    expect(massAt(well, 9.9)).toBe(0);
    expect(massAt(well, 10 + GROW / 2)).toBeGreaterThan(0);
    expect(massAt(well, 10 + GROW / 2)).toBeLessThan(0.6);
    expect(along(0.5)).toBeGreaterThan(0.85);
    expect(along(0.9)).toBeLessThan(along(0.5));
    expect(along(0.99)).toBeLessThan(0.05);
    expect(along(1)).toBe(0);
    expect(dentOf(well, 10 + life)).toBeNull();
  });

  it('la vida crece con el cubo de la masa, sin bajar de unos segundos ni pasar de unos minutos', () => {
    expect(lifetimeOf(2) / lifetimeOf(1)).toBeCloseTo(8, 9);
    expect(lifetimeOf(0.01)).toBe(MIN_LIFE);
    expect(lifetimeOf(50)).toBe(MAX_LIFE);
  });

  it('el pozo es más hondo en el centro, baja sin escalones y se apaga del todo al llegar a su alcance', () => {
    const dent = dentOf(star(1, { x: 0, y: 0 }, -GROW), 0)!;
    const depths = Array.from({ length: 200 }, (_, k) => depthOf(dent, { x: (dent.reach * k) / 199, y: 0 }));

    expect(depths[0]).toBeCloseTo(dent.depth, 12);
    depths.slice(1).forEach((depth, k) => expect(depth).toBeLessThanOrEqual(depths[k]!));
    depths.slice(1).forEach((depth, k) => expect(depths[k]! - depth).toBeLessThan(dent.depth * 0.05));
    expect(depths.at(-1)).toBe(0);
    expect(depthOf(dent, { x: dent.reach * 0.999, y: 0 })).toBeLessThan(dent.depth * 1e-5);
  });

  it('una masa grande hunde también las pantallas vecinas, y una chica no', () => {
    const here = toSheet(camera, centerOf(row[0]!), 0)!;
    const neighbor = toSheet(camera, centerOf(row[1]!), 0)!;
    const unit = SCALE * stretchAt(camera, centerOf(row[0]!));
    const depthOnNeighbor = (mass: number) => depthAt([dentOf(star(mass, here, -GROW, unit), 0)!], neighbor);

    expect(depthOnNeighbor(1)).toBe(0);
    expect(depthOnNeighbor(3)).toBeGreaterThan(0);
  });
});

describe('encuadre de la escena', () => {
  const screens = [screenAt(0, 0.3, 0.2, 0.12), screenAt(0.3, 0.32, 0.2, 0.12)];
  const plain = plainFraming(screens);

  it('el encuadre de arranque no corre ni agranda nada', () => {
    expect(zoomFor(screens, plain)).toEqual({ scale: 1, offset: { x: 0, y: 0 } });
  });

  it('lleva el rectángulo del armado al del encuadre, sin girarlo, y vuelve exacto', () => {
    const shiftedAndHalved = { x: 0.2, y: 0.5, width: plain.width / 2, height: plain.height / 2, rotation: 0.7 };
    const zoom = zoomFor(screens, shiftedAndHalved);
    const corner = zoomed(zoom, { x: plain.x, y: plain.y });
    const insideTheScene = { x: 0.37, y: 0.35 };

    expect(zoom.scale).toBe(0.5);
    expect(corner.x).toBeCloseTo(0.2, 12);
    expect(corner.y).toBeCloseTo(0.5, 12);
    expect(unzoomed(zoom, zoomed(zoom, insideTheScene)).x).toBeCloseTo(insideTheScene.x, 12);
    expect(unzoomed(zoom, zoomed(zoom, insideTheScene)).y).toBeCloseTo(insideTheScene.y, 12);
  });

  it('un encuadre sin ancho deja la escena tal cual', () => {
    expect(zoomFor(screens, { ...plain, width: 0 })).toBe(NO_ZOOM);
    expect(zoomFor(screens, { ...plain, width: Number.NaN })).toBe(NO_ZOOM);
  });
});

describe('cámara', () => {
  const sideScreen = centerOf(row[0]!);
  const topScreen = centerOf(row[2]!);

  it('la malla sin hundir llena el armado y lo hundido se ve más abajo', () => {
    const rest = toSheet(camera, sideScreen, 0)!;

    expect(distance(toWall(camera, rest, 0), sideScreen)).toBeLessThan(1e-12);
    expect(toWall(camera, rest, 0.03).y).toBeGreaterThan(sideScreen.y);
    expect(toWall(camera, rest, 0.06).y).toBeGreaterThan(toWall(camera, rest, 0.03).y);
    expect(distance(toWall(camera, toSheet(camera, topScreen, 0.05)!, 0.05), topScreen)).toBeLessThan(1e-12);
  });

  it('la malla se pierde en un horizonte por encima del armado, y lo lejano se ve más chico', () => {
    const top = Math.min(...row.flat().map((p) => p.y));
    const bottom = Math.max(...row.flat().map((p) => p.y));
    const middle = { x: 0.7, y: 0 };

    expect(camera.horizon).toBeLessThan(top);
    expect(toSheet(camera, { x: middle.x, y: camera.horizon - 0.01 }, 0)).toBeNull();
    expect(stretchAt(camera, { x: middle.x, y: top })).toBeGreaterThan(stretchAt(camera, { x: middle.x, y: bottom }) * 1.2);
  });

  it('un disco acostado sobre la malla se ve achatado, y más a lo lejos', () => {
    const flatness = (seen: Vec2) => {
      const [across, away] = axesAt(camera, toSheet(camera, seen, 0)!, 0);
      return length(away) / length(across);
    };
    const near = flatness({ x: 0.7, y: 0.45 });
    const far = flatness({ x: 0.7, y: 0.25 });

    expect(near).toBeLessThan(1);
    expect(far).toBeLessThan(near);
  });
});

describe('masas que aparecen solas', () => {
  const hole = placeHole(row, SCALE, camera);
  const at = (time: number, seed = 7) => wellsAt(row, SCALE, seed, hole.screen, camera, time);

  it('cada pantalla salvo la del agujero tiene la suya, con el fondo del pozo dentro de la pantalla', () => {
    for (const time of [0, 13.7, 95, 600]) {
      const wells = at(time);
      const screens = row.filter((_, i) => i !== hole.screen);

      expect(wells).toHaveLength(screens.length);
      wells.forEach((well, i) => expect(insideQuad(screens[i]!, toWall(camera, well.center, STAR.depth * well.mass * well.unit))).toBe(true));
    }
  });

  it('de lejos, un pozo ocupa más lugar en la malla, así en su pantalla se ve del mismo tamaño que uno de cerca', () => {
    const [near, far] = [screenAt(0.2, 0.5), screenAt(0.2, 0.1)];
    const pair = [near, far, screenAt(0.9, 0.3, 0.4, 0.3)];
    const pairCamera = cameraFor(pair);
    const wells = wellsAt(pair, SCALE, 3, 2, pairCamera, 0);
    const bottomOf = (well: Well) => toWall(pairCamera, well.center, STAR.depth * well.mass * well.unit);

    wells.forEach((well) => expect(well.unit / SCALE).toBeCloseTo(stretchAt(pairCamera, bottomOf(well)), 9));
    expect(wells[1]!.unit).toBeGreaterThan(wells[0]!.unit * 1.2);
  });

  it('una pantalla más grande tiene masas más grandes', () => {
    const big = [screenAt(0, 0, 0.4, 0.3), screenAt(0.5, 0, 0.1, 0.06), screenAt(1, 0, 0.6, 0.5)];
    const bigCamera = cameraFor(big);
    const masses = (time: number) => wellsAt(big, SCALE, 3, 2, bigCamera, time).map((well) => well.mass);

    for (const time of [0, 50, 400]) {
      const [tablet, phone] = masses(time);
      expect(tablet!).toBeGreaterThan(phone! * 2);
    }
  });

  it('se evaporan y al rato aparecen otras en otro lugar', () => {
    const seconds = Array.from({ length: 600 }, (_, k) => k);
    const firstScreen = seconds.map((time) => ({ time, well: at(time)[0]! }));
    const alive = firstScreen.filter(({ time, well }) => massAt(well, time) > 0);
    const places = new Set(firstScreen.map(({ well }) => `${well.center.x.toFixed(6)},${well.center.y.toFixed(6)}`));

    expect(alive.length).toBeGreaterThan(300);
    expect(alive.length).toBeLessThan(600);
    expect(places.size).toBeGreaterThan(3);
  });

  it('cada pantalla, con su propia copia del armado y mirando en otro orden, ve las mismas masas; otra semilla da otras', () => {
    const otherDevice = structuredClone(row);
    const otherCamera = cameraFor(otherDevice);
    const otherHole = placeHole(otherDevice, SCALE, otherCamera);
    const times = [600, 0.5, 42.5, 13];
    const seenHere = times.map((time) => at(time));
    const seenThere = [...times].reverse().map((time) => wellsAt(otherDevice, SCALE, 7, otherHole.screen, otherCamera, time)).reverse();

    expect(otherHole).toEqual(hole);
    expect(seenThere).toEqual(seenHere);
    expect(at(42.5, 8)).not.toEqual(at(42.5));
  });

  it('otra semilla da otros lugares, no los mismos corridos en el tiempo', () => {
    const placesWith = (seed: number) => new Set(Array.from({ length: 400 }, (_, k) => at(k * 5, seed)[0]!.center).map((p) => `${p.x.toFixed(9)},${p.y.toFixed(9)}`));
    const [mine, other] = [placesWith(7), placesWith(8)];

    expect([...mine].filter((place) => other.has(place))).toHaveLength(0);
  });
});

describe('masas que se suman manteniendo apretado', () => {
  const finger = centerOf(row[1]!);
  const tapAt = (hold: number, from = finger) => ({ device: 3, at: 42.5, gesture: { from, to: from, hold } });
  const UNIT = SCALE * 1.4;

  it('cuanto más se mantiene, más masa, desde un mínimo y hasta un tope', () => {
    expect(tapMass(0)).toBe(TAP_MASS.least);
    expect(tapMass(-1)).toBe(TAP_MASS.least);
    expect(tapMass(HOLD_FULL / 2)).toBeCloseTo((TAP_MASS.least + TAP_MASS.most) / 2, 12);
    expect(tapMass(HOLD_FULL)).toBe(TAP_MASS.most);
    expect(tapMass(HOLD_FULL * 4)).toBe(TAP_MASS.most);
  });

  it('sobre malla ya hundida, el centro es el punto que se ve bajo el dedo y no el de la malla lisa', () => {
    const hole = placeHole(row, SCALE, camera);
    const holeDent = dentOf(hole.well, 0)!;
    const sunkByHole = { depthAt: (p: Vec2) => depthAt([holeDent], p), most: holeDent.depth };
    const nearHole = { x: hole.throat.x + 0.03, y: hole.throat.y - 0.02 };
    const onSunkMesh = tapWell({ device: 9, at: 42.5, gesture: { from: nearHole, to: nearHole, hold: 1 } }, SCALE, camera, UNIT, sunkByHole)!;
    const onFlatMesh = tapWell({ device: 9, at: 42.5, gesture: { from: nearHole, to: nearHole, hold: 1 } }, SCALE, camera, UNIT)!;

    expect(distance(toWall(camera, onSunkMesh.center, sunkByHole.depthAt(onSunkMesh.center)), nearHole)).toBeLessThan(1e-9);
    expect(distance(toWall(camera, onFlatMesh.center, sunkByHole.depthAt(onFlatMesh.center)), nearHole)).toBeGreaterThan(0.005);
    expect(touchedOn(camera, { x: nearHole.x, y: camera.horizon - 0.01 }, sunkByHole)).toBeNull();
  });

  it('en todo el embudo da con el punto que se ve, también donde el borde de adelante tapa la pared del fondo', () => {
    const hole = placeHole(row, SCALE, camera);
    const holeDent = dentOf(hole.well, 0)!;
    const sunkByHole = { depthAt: (p: Vec2) => depthAt([holeDent], p), most: holeDent.depth };
    const fingers = Array.from({ length: 31 * 31 }, (_, index) => ({ x: hole.throat.x - 0.3 + (index % 31) * 0.02, y: hole.throat.y - 0.3 + Math.floor(index / 31) * 0.02 }));
    const offBy = fingers.map((seen) => {
      const touched = touchedOn(camera, seen, sunkByHole)!;
      return distance(toWall(camera, touched, sunkByHole.depthAt(touched)), seen);
    });
    const firstCrossing = (seen: Vec2) => {
      const fineSteps = 4000;
      for (let step = 1; step <= fineSteps; step++) {
        const depth = (sunkByHole.most * step) / fineSteps;
        if (sunkByHole.depthAt(toSheet(camera, seen, depth)!) <= depth) return depth;
      }
      return sunkByHole.most;
    };
    const pastTheVisibleWall = fingers.map((seen) => sunkByHole.depthAt(touchedOn(camera, seen, sunkByHole)!) - firstCrossing(seen));

    expect(Math.max(...offBy)).toBeLessThan(1e-9);
    expect(Math.max(...pastTheVisibleWall)).toBeLessThan(1e-9);
  });

  it('el centro del pozo es el punto de la malla que se tocó, empieza cuando el toque hace efecto y dura según su masa', () => {
    const quick = tapWell(tapAt(0.2), SCALE, camera, UNIT)!;
    const long = tapWell(tapAt(HOLD_FULL), SCALE, camera, UNIT)!;

    expect(distance(toWall(camera, long.center, 0), finger)).toBeLessThan(1e-12);
    expect(long.center).toEqual(quick.center);
    expect(long.born).toBe(42.5);
    expect(long.life).toBe(lifetimeOf(TAP_MASS.most));
    expect(long.mass).toBeGreaterThan(quick.mass);
    expect(long.life).toBeGreaterThan(quick.life);
    expect(long.unit).toBe(UNIT);
  });

  it('una masa mide lo mismo en toda la malla, se toque cerca o cerca del horizonte', () => {
    const nearTheHorizon = { x: finger.x, y: camera.horizon + 0.01 };
    const far = tapWell(tapAt(1, nearTheHorizon), SCALE, camera, UNIT)!;
    const near = tapWell(tapAt(1), SCALE, camera, UNIT)!;

    expect(stretchAt(camera, nearTheHorizon)).toBeGreaterThan(5 * stretchAt(camera, finger));
    expect(dentOf(far, 50)!.reach).toBe(dentOf(near, 50)!.reach);
    expect(dentOf(far, 50)!.core).toBe(dentOf(near, 50)!.core);
    expect(dentOf(far, 50)!.depth).toBe(dentOf(near, 50)!.depth);
  });

  it('un toque sin gesto o del otro lado del horizonte no deja masa', () => {
    const plainTap = { device: 3, at: 42.5 };
    const beyondHorizon = { x: finger.x, y: camera.horizon - 0.05 };

    expect(tapWell(plainTap, SCALE, camera, UNIT)).toBeNull();
    expect(tapWell(tapAt(1, beyondHorizon), SCALE, camera, UNIT)).toBeNull();
  });

  it('la sala guarda cada toque al menos lo que vive la masa más grande', () => {
    expect(TAP_WINDOWS.get('blackhole')).toBeGreaterThanOrEqual(lifetimeOf(TAP_MASS.most) + GROW);
  });

  it('el mismo toque deja el mismo pozo en cualquier pantalla', () => {
    const tap = tapAt(1.37, { x: 0.4123456789, y: 0.3567891234 });

    expect(tapWell(structuredClone(tap), SCALE, cameraFor(structuredClone(row)), UNIT)).toEqual(tapWell(tap, SCALE, camera, UNIT));
  });

  it('muchas masas apiladas hunden la malla cada vez más, sin pasar nunca de lo que ella alcanza', () => {
    const deepest = 0.5;
    const sums = Array.from({ length: 400 }, (_, k) => k * 0.01);
    const settled = sums.map((sum) => settledDepth(sum, deepest));

    expect(settledDepth(0.2, deepest)).toBe(0.2);
    settled.slice(1).forEach((depth, k) => expect(depth).toBeGreaterThan(settled[k]!));
    expect(Math.max(...settled)).toBeLessThan(SETTLE_CAP * deepest);
    expect(settledDepth(1e9, deepest)).toBeLessThan(SETTLE_CAP * deepest);
    expect(Math.abs(settledDepth(0.3 + 1e-9, deepest) - settledDepth(0.3, deepest))).toBeLessThan(1e-8);
  });
});

describe('malla de cada pantalla', () => {
  const tower = [screenAt(0.4, 0, 0.07, 0.14), screenAt(0.4, 0.16, 0.07, 0.14), screenAt(0.4, 0.32, 0.07, 0.14), screenAt(0.38, 0.48, 0.12, 0.2)];
  const tabletsOnTop = [screenAt(0, 0, 0.45, 0.32), screenAt(0.5, 0, 0.45, 0.32), screenAt(0.4, 0.45, 0.07, 0.14)];
  const layouts = { fila: row, sola: [screenAt(0.3, 0.3)], torre: tower, 'tablets arriba': tabletsOnTop };
  const setupOf = (screens: Vec2[][]) => {
    const layoutCamera = cameraFor(screens);
    const hole = placeHole(screens, SCALE, layoutCamera);
    return { layoutCamera, hole, deepest: deepestOf(screens, SCALE, layoutCamera, hole) };
  };

  it.each(Object.entries(layouts))('ninguna masa hunde la malla más de lo previsto, ni la más grande encima del agujero con su onda (%s)', (_, screens) => {
    const { layoutCamera, hole, deepest } = setupOf(screens);

    for (let k = 0; k < 200; k++) {
      const dents = [hole.well, ...wellsAt(screens, SCALE, k, hole.screen, layoutCamera, k * 7.3)].map((well) => dentOf(well, k * 7.3)).filter((dent) => dent !== null);
      dents.forEach((dent) => expect(depthAt(dents, dent.center)).toBeLessThan(deepest));
    }
    const farthestUnit = SCALE * Math.max(...screens.flat().map((p) => stretchAt(layoutCamera, p)));
    const biggest = Math.max(...screens.map((quad) => Math.sqrt(Math.abs(polygonArea(quad))) / SCALE));
    const onTop = star(biggest, hole.well.center, -GROW, farthestUnit);
    const worst = depthAt([dentOf(hole.well, 0)!, dentOf(onTop, 0)!], hole.well.center);
    expect(worst * 1.12).toBeLessThan(deepest);
  });

  it.each(Object.entries(layouts))('el borde de la malla, hundido por las masas de verdad, nunca entra en la pantalla aunque gire o se corra un poco (%s)', (_, screens) => {
    const { layoutCamera, hole, deepest } = setupOf(screens);

    screens.forEach((quad) => {
      const circle = enclosingCircle(quad);
      const room = { center: circle.center, radius: circle.radius * 1.2 };
      const bounds = viewBounds(layoutCamera, room, deepest)!;
      const shift = { x: circle.radius * 0.19, y: -circle.radius * 0.19 / 2 };
      const turnedAndShifted = quad.map((p) => {
        const [dx, dy] = [p.x - circle.center.x, p.y - circle.center.y];
        return { x: circle.center.x + shift.x + dx * Math.cos(0.7) - dy * Math.sin(0.7), y: circle.center.y + shift.y + dx * Math.sin(0.7) + dy * Math.cos(0.7) };
      });
      const border = Array.from({ length: 60 }, (_, k) => k / 60).flatMap((along) => [
        { x: bounds.left + (bounds.right - bounds.left) * along, y: bounds.far },
        { x: bounds.left + (bounds.right - bounds.left) * along, y: bounds.near },
        { x: bounds.left, y: bounds.far + (bounds.near - bounds.far) * along },
        { x: bounds.right, y: bounds.far + (bounds.near - bounds.far) * along },
      ]).map((seen) => toSheet(layoutCamera, seen, 0)!);

      expect(bounds.far).toBeGreaterThan(layoutCamera.horizon);
      for (let k = 0; k < 40; k++) {
        const time = k * 11.3;
        const dents = [hole.well, ...wellsAt(screens, SCALE, k, hole.screen, layoutCamera, time)].map((well) => dentOf(well, time)).filter((dent) => dent !== null);
        border.forEach((rest) => {
          const sunk = toWall(layoutCamera, rest, depthAt(dents, rest));
          expect(insideQuad(quad, sunk)).toBe(false);
          expect(insideQuad(turnedAndShifted, sunk)).toBe(false);
        });
      }
    });
  });

  it('con el encuadre muy achicado, que deja ver hasta al lado del ojo, la malla sigue siendo de este lado y acotada', () => {
    const single = [screenAt(0.3, 0.2, 0.4, 0.22)];
    const { layoutCamera, deepest } = setupOf(single);
    const zoomedOut = { center: { x: 0.5, y: 0.28 }, radius: 1.7 };
    const bounds = viewBounds(layoutCamera, zoomedOut, deepest)!;
    const grid = Array.from({ length: 21 * 21 }, (_, index) => ({ x: bounds.left + ((bounds.right - bounds.left) * (index % 21)) / 20, y: bounds.far + ((bounds.near - bounds.far) * Math.floor(index / 21)) / 20 }));

    expect(grid.every((vertex) => toSheet(layoutCamera, vertex, 0) !== null)).toBe(true);
    expect(bounds.far).toBeGreaterThan(layoutCamera.horizon);
    expect(bounds.near).toBeGreaterThanOrEqual(zoomedOut.center.y + zoomedOut.radius);
    expect(bounds.left).toBeLessThanOrEqual(zoomedOut.center.x - zoomedOut.radius);
    expect(bounds.right - bounds.left).toBeLessThan(10 * zoomedOut.radius);
    expect(bounds.near - bounds.far).toBeLessThan(10 * zoomedOut.radius);
  });

  it('una pantalla del otro lado del horizonte no arma malla', () => {
    const beyond = { center: { x: 0.5, y: camera.horizon - 0.2 }, radius: 0.1 };

    expect(viewBounds(camera, beyond, 0.1)).toBeNull();
  });
});

describe('disco del agujero', () => {
  const hole = placeHole(row, SCALE, camera);
  const frame = discFrame(camera, hole.well.center, HOLE.depth * hole.well.unit, hole.horizon);
  const piece = (radius: number, angle: number) => ({ radius, angle, glow: 1 });

  it('a lo ancho mide un radio de horizonte y hacia el fondo se ve achatado', () => {
    expect(length(frame.across)).toBeCloseTo(hole.horizon, 12);
    expect(length(frame.away)).toBeLessThan(hole.horizon);
    expect(frame.away.y).toBeLessThan(0);
    expect(distance(frame.seen, hole.throat)).toBeLessThan(1e-9);
  });

  it('se ve igual de acostado por más que se hunda: más de costado que la malla lisa que lo rodea', () => {
    const [meshAcross, meshAway] = axesAt(camera, hole.well.center, 0);
    const meshFlatness = length(meshAway) / length(meshAcross);
    const deeper = discFrame(camera, hole.well.center, 3 * HOLE.depth * hole.well.unit, hole.horizon);

    expect(length(frame.away) / length(frame.across)).toBeCloseTo(DISC_LEAN * meshFlatness, 9);
    expect(length(deeper.away)).toBeCloseTo(length(frame.away), 12);
    expect(deeper.seen.y).toBeGreaterThan(frame.seen.y);
  });

  it('la materia que pasa por detrás de la esfera queda tapada, y la de adelante o la de los costados no', () => {
    expect(infallSeen(frame, piece(1.5, Math.PI / 2), hole.horizon).hidden).toBe(true);
    expect(infallSeen(frame, piece(1.5, -Math.PI / 2), hole.horizon).hidden).toBe(false);
    expect(infallSeen(frame, piece(1.5, 0), hole.horizon).hidden).toBe(false);
    expect(infallSeen(frame, piece(6, Math.PI / 2), hole.horizon).hidden).toBe(false);
    expect(distance(infallSeen(frame, piece(2, 0), hole.horizon).at, frame.seen)).toBeCloseTo(2 * hole.horizon, 12);
  });
});

describe('materia que cae', () => {
  it('cae en espiral cada vez más cerca y se apaga al llegar al horizonte', () => {
    for (let stream = 0; stream < STREAMS; stream++) {
      const start = Array.from({ length: 200 }, (_, k) => k * 0.05).find((t) => infallAt(stream, t + 0.05).radius > infallAt(stream, t).radius)! + 0.05;
      const path = Array.from({ length: 40 }, (_, k) => infallAt(stream, start + (k * FALL_TIME * 0.99) / 40));

      path.slice(1).forEach((piece, k) => expect(piece.radius).toBeLessThan(path[k]!.radius));
      expect(path.at(-1)!.radius).toBeLessThan(1.1);
      expect(path.at(-1)!.glow).toBeLessThan(0.3);
      expect(Math.max(...path.map((piece) => piece.glow))).toBe(1);
    }
  });

  it('cada pedazo cae desde otro lado y en otro momento', () => {
    const now = Array.from({ length: STREAMS }, (_, stream) => infallAt(stream, 3));
    const sides = new Set(now.map((piece) => Math.floor(((piece.angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) / (Math.PI / 2))));
    const radii = now.map((piece) => piece.radius);

    expect(sides.size).toBe(4);
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(4);
  });
});
